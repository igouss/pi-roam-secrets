import {
  arr,
  bool,
  type Context,
  method,
  nul,
  obj,
  opt,
  PluginError,
  type Reference,
  str,
  union,
} from "@earendil-works/pi-roam/v1";
import {
  SecretEntryMeta,
  SecretKey,
  SecretNamespace,
  type SecretToken,
  SetManagedSecretInput,
} from "./contract.ts";
import { secretsStorePlugin } from "./plugin.ts";

/**
 * Server-only namespaced Secret Store contract.
 * Workers, agents, and web pages CANNOT hold this contract — only server plugin code can read values.
 *
 * - `namespace: "system"`: read-only host-mounted external secrets.
 * - `namespace: "pi-roam"`: read/write secrets encrypted via Pi Roam's built-in `pi.secrets` vault.
 */
export const SecretStore = secretsStorePlugin.local("secret-store", {
  version: 1,
  params: {},
  members: {
    entries: arr(SecretEntryMeta),
    get: method(obj({ namespace: SecretNamespace, key: SecretKey }), union([str(), nul()])),
    has: method(obj({ namespace: SecretNamespace, key: SecretKey }), bool()),
    list: method(obj({ namespace: opt(SecretNamespace) }), arr(SecretEntryMeta)),
    setManaged: method(SetManagedSecretInput, nul()),
    deleteManaged: method(obj({ key: SecretKey }), nul()),
    refreshSystem: method(obj({}), nul()),
  },
});

/** Reads a strongly-typed secret token, returning `null` if absent. */
export function readSecret(
  store: Reference<typeof SecretStore>,
  token: Pick<SecretToken, "namespace" | "key">,
  ctx: Context,
): Promise<string | null> {
  return store.get({ namespace: token.namespace, key: token.key }, ctx);
}

/** Reads a strongly-typed secret token or throws a clean `PluginError` if absent. */
export async function requireSecret(
  store: Reference<typeof SecretStore>,
  token: Pick<SecretToken, "namespace" | "key" | "label">,
  ctx: Context,
): Promise<string> {
  const value = await store.get({ namespace: token.namespace, key: token.key }, ctx);
  if (value === null || value.length === 0) {
    throw new PluginError(
      secretsStorePlugin.id("missing-secret"),
      `Required secret ${token.namespace}:${token.key} (${token.label}) is not configured`,
    );
  }
  return value;
}

/**
 * Best-effort secret read for plugins where `igouss.secrets` is an optional companion.
 * Returns `null` if the secret is absent OR if `igouss.secrets` is not installed/running.
 */
export async function readOptionalSecret(
  store: Reference<typeof SecretStore>,
  ref: { readonly namespace: SecretNamespace; readonly key: string },
  ctx: Context,
): Promise<string | null> {
  try {
    return await store.get({ namespace: ref.namespace, key: ref.key }, ctx);
  } catch {
    return null;
  }
}
