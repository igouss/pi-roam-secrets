import {
  admin,
  arr,
  bool,
  type IdOf,
  int,
  method,
  nul,
  obj,
  oneOf,
  opt,
  type Static,
  str,
  union,
  viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { secretsStorePlugin } from "./plugin.ts";

/**
 * Secret namespace:
 * - `"system"`: read-only host-mounted external secrets (e.g. systemd credentials, Docker/K8s secrets).
 * - `"pi-roam"`: read/write secrets managed inside Pi Roam and encrypted via the Pi Secrets vault.
 */
export const SecretNamespace = oneOf("system", "pi-roam");
export type SecretNamespace = Static<typeof SecretNamespace>;

/** Valid secret key: slash-separated lowercase segments (e.g. `github/token`, `webhooks/github-token`). */
export const SecretKey = str({
  min: 1,
  max: 200,
  pattern: "^[a-z0-9][a-z0-9._-]*(/[a-z0-9][a-z0-9._-]*)*$",
});
export type SecretKey = Static<typeof SecretKey>;

/**
 * Strongly-typed secret descriptor passed by server plugins to `readSecret(...)` / `requireSecret(...)`.
 * Eliminates raw magic strings across plugins while keeping secret values strictly server-only.
 */
export interface SecretToken {
  readonly namespace: SecretNamespace;
  readonly key: string;
  readonly label: string;
  readonly description?: string;
}

/** Declares a strongly-typed secret reference token for a plugin. */
export function defineSecret(spec: SecretToken): SecretToken {
  return spec;
}

const SECRET_KEY_RE = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/;

/** Validates a normalized secret key path. */
export function isValidSecretKey(key: string): boolean {
  return key.length > 0 && key.length <= 200 && SECRET_KEY_RE.test(key);
}

/** Parses a compact `"namespace:key"` string (e.g. `"system:webhooks/github-token"`). */
export function parseSecretRef(
  ref: string,
): { readonly namespace: SecretNamespace; readonly key: string } | null {
  const idx = ref.indexOf(":");
  if (idx <= 0) {
    return null;
  }
  const ns = ref.slice(0, idx);
  const key = ref.slice(idx + 1).trim();
  if ((ns !== "system" && ns !== "pi-roam") || !isValidSecretKey(key)) {
    return null;
  }
  return { namespace: ns, key };
}

/** Formats a secret reference as `"namespace:key"`. */
export function formatSecretRef(ref: {
  readonly namespace: SecretNamespace;
  readonly key: string;
}): string {
  return `${ref.namespace}:${ref.key}`;
}

/** Non-secret inventory metadata for one stored secret (safe for UI and agent inspection). */
export const SecretEntryMeta = obj({
  namespace: SecretNamespace,
  key: SecretKey,
  readOnly: bool(),
  source: str({ max: 128 }),
  description: str({ max: 500 }),
  updatedAt: union([int({ min: 0 }), nul()]),
});
export type SecretEntryMeta = Static<typeof SecretEntryMeta>;

/** Input to create or rotate a Pi Roam-managed secret. */
export const SetManagedSecretInput = obj({
  key: SecretKey,
  value: str({ min: 1, max: 65536 }),
  description: opt(str({ max: 500 })),
});
export type SetManagedSecretInput = Static<typeof SetManagedSecretInput>;

/**
 * Global seeded Secret Store Thing (`igouss.secrets.store`).
 * Exposes non-secret metadata to UI/agents and owner-only write operations for `pi-roam/*` secrets.
 * Plaintext secret values are NEVER exposed through this Thing; server plugins read values via `SecretStore`.
 */
export const SecretStoreThing = secretsStorePlugin.thing("store", {
  version: 1,
  seed: { name: "Secret Store", input: {} },
  input: obj({}),
  state: {
    entries: arr(SecretEntryMeta),
    systemMountCount: int({ min: 0 }),
  },
  methods: {
    list: method(obj({ namespace: opt(SecretNamespace) }), arr(SecretEntryMeta)),
    has: method(obj({ namespace: SecretNamespace, key: SecretKey }), bool()),
    setManaged: method(SetManagedSecretInput, nul()),
    deleteManaged: method(obj({ key: SecretKey }), nul()),
    refreshSystem: method(obj({}), nul()),
  },
  ticks: {
    read: {
      label: messages.message("tickRead"),
      for: "all",
      gives: ["entries", "systemMountCount", "list", "has"],
      atLeast: viewer,
    },
    manage: {
      label: messages.message("tickManage"),
      for: "people",
      gives: ["setManaged", "deleteManaged", "refreshSystem"],
      atLeast: admin,
    },
    agentTools: {
      label: messages.message("tickAgentTools"),
      for: "agents",
      gives: ["list", "has"],
      atLeast: viewer,
    },
  },
});

export type SecretStoreThingId = IdOf<typeof SecretStoreThing>;
export const SecretStoreThingId = str<SecretStoreThingId>({ min: 1, max: 200 });
