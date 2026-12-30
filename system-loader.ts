import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { isValidSecretKey, type SecretEntryMeta } from "./contract.ts";
import { SYSTEM_SECRETS_DIR_ENV, SYSTEM_SECRETS_FILES_ENV } from "./plugin.ts";

export interface SystemSecretMount {
  readonly prefix: string;
  readonly path: string;
  readonly sourceLabel: string;
}

export interface LoadedSystemSecret {
  readonly key: string;
  readonly value: string;
  readonly source: string;
  readonly updatedAt: number | null;
}

export interface SystemSecretsSnapshot {
  readonly mounts: readonly SystemSecretMount[];
  readonly entries: ReadonlyMap<string, LoadedSystemSecret>;
}

function normalizeSegment(raw: string): string {
  return raw.trim().toLowerCase().replace(/_/g, "-");
}

function makeMount(rawPrefix: string, filePath: string): SystemSecretMount {
  const clean = normalizeSegment(rawPrefix.replace(/^\/+|\/+$/g, ""));
  const prefix = clean === "default" || clean === "secrets" ? "" : clean;
  return {
    prefix,
    path: filePath,
    sourceLabel: prefix.length > 0 ? `system:${prefix}` : "system",
  };
}

function parseFileMountEntry(rawEntry: string): SystemSecretMount | null {
  const entry = rawEntry.trim();
  if (entry.length === 0) {
    return null;
  }
  const eq = entry.indexOf("=");
  if (eq < 0) {
    return { prefix: "", path: entry, sourceLabel: "system" };
  }
  const filePath = entry.slice(eq + 1).trim();
  if (filePath.length === 0) {
    return null;
  }
  return makeMount(entry.slice(0, eq), filePath);
}

function resolveDirMounts(dirPath: string): SystemSecretMount[] {
  let names: string[];
  try {
    names = readdirSync(dirPath).sort();
  } catch {
    return [];
  }
  const mounts: SystemSecretMount[] = [];
  for (const name of names) {
    if (name.startsWith(".")) {
      continue;
    }
    const fullPath = join(dirPath, name);
    if (!isRegularFile(fullPath)) {
      continue;
    }
    const ext = extname(name).toLowerCase();
    const stem = ext.length > 0 ? name.slice(0, -ext.length) : name;
    mounts.push(makeMount(stem, fullPath));
  }
  return mounts;
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Parses `PI_ROAM_SYSTEM_SECRETS_FILES` (`=path,webhooks=path2`) and `PI_ROAM_SYSTEM_SECRETS_DIR`. */
export function resolveSystemMounts(env: NodeJS.ProcessEnv = process.env): SystemSecretMount[] {
  const mounts: SystemSecretMount[] = [];
  const filesSpec = env[SYSTEM_SECRETS_FILES_ENV]?.trim() ?? "";
  if (filesSpec.length > 0) {
    for (const rawEntry of filesSpec.split(",")) {
      const parsed = parseFileMountEntry(rawEntry);
      if (parsed !== null) {
        mounts.push(parsed);
      }
    }
  }
  const dirPath = env[SYSTEM_SECRETS_DIR_ENV]?.trim() ?? "";
  if (dirPath.length > 0) {
    mounts.push(...resolveDirMounts(dirPath));
  }
  return mounts;
}

function joinPrefix(prefix: string, segment: string): string {
  const clean = normalizeSegment(segment);
  return prefix.length === 0 ? clean : `${prefix}/${clean}`;
}

function trimTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

function scalarToString(node: unknown): string | null {
  if (typeof node === "string") {
    return trimTrailingNewline(node);
  }
  if (typeof node === "number" || typeof node === "boolean") {
    return String(node);
  }
  return null;
}

function flattenValue(
  node: unknown,
  prefix: string,
  source: string,
  updatedAt: number | null,
  out: Map<string, LoadedSystemSecret>,
): void {
  const scalar = scalarToString(node);
  if (scalar !== null) {
    if (scalar.length > 0 && isValidSecretKey(prefix)) {
      out.set(prefix, { key: prefix, value: scalar, source, updatedAt });
    }
    return;
  }
  if (node === null || typeof node !== "object" || Array.isArray(node)) {
    return;
  }
  for (const [rawKey, child] of Object.entries(node as Record<string, unknown>)) {
    // Ignore metadata keys like `_meta` or `_schema` (useful for empty SOPS bootstrap files).
    if (rawKey.startsWith("_")) {
      continue;
    }
    flattenValue(child, joinPrefix(prefix, rawKey), source, updatedAt, out);
  }
}

type ParsedFile =
  | { readonly kind: "structured"; readonly value: unknown }
  | { readonly kind: "raw"; readonly value: string };

function parseFileContent(filePath: string, rawText: string): ParsedFile {
  const ext = extname(filePath).toLowerCase();
  if (ext === ".json") {
    return { kind: "structured", value: JSON.parse(rawText) as unknown };
  }
  if (ext === ".yaml" || ext === ".yml") {
    return { kind: "structured", value: parseYaml(rawText) as unknown };
  }
  try {
    const parsed = parseYaml(rawText) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { kind: "structured", value: parsed };
    }
  } catch {
    // Not structured YAML; treat as raw secret string.
  }
  return { kind: "raw", value: trimTrailingNewline(rawText) };
}

function readMountFile(path: string): { readonly text: string; readonly updatedAt: number } | null {
  try {
    const st = statSync(path);
    if (!st.isFile()) {
      return null;
    }
    return { text: readFileSync(path, "utf8"), updatedAt: Math.floor(st.mtimeMs) };
  } catch {
    return null;
  }
}

function loadSingleMount(mount: SystemSecretMount, entries: Map<string, LoadedSystemSecret>): void {
  const file = readMountFile(mount.path);
  if (file === null) {
    return;
  }
  try {
    const parsed = parseFileContent(mount.path, file.text);
    if (parsed.kind === "structured") {
      flattenValue(parsed.value, mount.prefix, mount.sourceLabel, file.updatedAt, entries);
      return;
    }
    const key = mount.prefix.length > 0 ? mount.prefix : normalizeSegment(basename(mount.path));
    if (parsed.value.length > 0 && isValidSecretKey(key)) {
      entries.set(key, {
        key,
        value: parsed.value,
        source: mount.sourceLabel,
        updatedAt: file.updatedAt,
      });
    }
  } catch {
    // Malformed file is skipped fail-closed; never leaks contents.
  }
}

/** Loads all configured external system secrets fresh from disk. Never logs secret values. */
export function loadSystemSecrets(env: NodeJS.ProcessEnv = process.env): SystemSecretsSnapshot {
  const mounts = resolveSystemMounts(env);
  const entries = new Map<string, LoadedSystemSecret>();
  for (const mount of mounts) {
    loadSingleMount(mount, entries);
  }
  return { mounts, entries };
}

/** Builds a lightweight fingerprint of mounted files' `(path, mtimeMs, size)` for fast change detection. */
export function computeMountsFingerprint(env: NodeJS.ProcessEnv = process.env): string {
  const mounts = resolveSystemMounts(env);
  return mounts
    .map((mount) => {
      try {
        const st = statSync(mount.path);
        return `${mount.prefix}:${mount.path}:${String(st.mtimeMs)}:${String(st.size)}`;
      } catch {
        return `${mount.prefix}:${mount.path}:missing`;
      }
    })
    .join("|");
}

/** Converts loaded system secrets to non-secret `SecretEntryMeta` rows sorted by key. */
export function systemEntriesMeta(snapshot: SystemSecretsSnapshot): SecretEntryMeta[] {
  return [...snapshot.entries.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((entry) => ({
      namespace: "system" as const,
      key: entry.key,
      readOnly: true,
      source: entry.source,
      description: "",
      updatedAt: entry.updatedAt,
    }));
}
