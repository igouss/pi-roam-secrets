import { arr, int, method, obj, type Static, str, ThingId } from "@earendil-works/pi-roam/v1";
import { SecretKey } from "./contract.ts";
import { secretsStorePlugin } from "./plugin.ts";

/** Persisted index row for one Pi Roam-managed secret (opaque vault token ONLY, never plaintext). */
export const ManagedSecretRecord = obj({
  key: SecretKey,
  token: str({ min: 1, max: 200 }),
  description: str({ max: 500 }),
  updatedAt: int({ min: 0 }),
});
export type ManagedSecretRecord = Static<typeof ManagedSecretRecord>;

export const ManagedSecretsState = obj({
  storeThingId: str({ max: 200 }),
  systemVersion: int({ min: 0 }),
  entries: arr(ManagedSecretRecord),
});
export type ManagedSecretsState = Static<typeof ManagedSecretsState>;

/** Singleton persisted metadata index for `pi-roam/*` managed secrets. */
export const ManagedSecretsStorage = secretsStorePlugin.local("managed-storage", {
  version: 1,
  params: {},
  members: {
    snapshot: ManagedSecretsState,
    bindThing: method(obj({ thing: ThingId })),
    bumpSystemVersion: method(obj({})),
    upsert: method(ManagedSecretRecord),
    remove: method(obj({ key: SecretKey })),
  },
});
