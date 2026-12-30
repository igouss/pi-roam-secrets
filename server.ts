import {
  type Ctx,
  defineFacet,
  invalid,
  type PiRoamPrincipal,
  PluginError,
  type Static,
  type ThingId,
  untilAborted,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
  applySecretUpdate,
  readVaultSecret,
  requireOwner,
} from "@igouss/pi-roam-kit/server/config";
import { SecretStore } from "./contract.server.ts";
import {
  isValidSecretKey,
  type SecretEntryMeta,
  type SecretNamespace,
  SecretStoreThing,
} from "./contract.ts";
import { messages } from "./messages.ts";
import {
  type ManagedSecretRecord,
  ManagedSecretsState,
  ManagedSecretsStorage,
} from "./own.server.ts";
import { secretsStorePlugin } from "./plugin.ts";
import {
  computeMountsFingerprint,
  loadSystemSecrets,
  type SystemSecretsSnapshot,
  systemEntriesMeta,
} from "./system-loader.ts";

type State = Static<typeof ManagedSecretsState>;

const ManagedSecretsDoc = secretsStorePlugin.document("managed-state", {
  schema: ManagedSecretsState,
  version: 1,
  persist: true,
  checkpointWhen: () => true,
  initial: (): State => ({
    storeThingId: "",
    systemVersion: 0,
    entries: [],
  }),
});

function managedEntriesMeta(records: readonly ManagedSecretRecord[]): SecretEntryMeta[] {
  return [...records]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((entry) => ({
      namespace: "pi-roam" as const,
      key: entry.key,
      readOnly: false,
      source: "pi-roam",
      description: entry.description,
      updatedAt: entry.updatedAt,
    }));
}

function combineEntries(
  systemSnap: SystemSecretsSnapshot,
  managed: readonly ManagedSecretRecord[],
  filterNamespace?: SecretNamespace,
): SecretEntryMeta[] {
  const sys = filterNamespace === "pi-roam" ? [] : systemEntriesMeta(systemSnap);
  const loc = filterNamespace === "system" ? [] : managedEntriesMeta(managed);
  return [...sys, ...loc];
}

function assertValidKey(key: string): void {
  if (!isValidSecretKey(key)) {
    throw invalid(
      "args",
      `igouss.secrets: invalid secret key "${key}" (expected lowercase slash-separated path like "github/token")`,
    );
  }
}

export default defineFacet((host) => {
  let cachedFingerprint = computeMountsFingerprint();
  let cachedSystem: SystemSecretsSnapshot = loadSystemSecrets();

  const getSystemSnapshot = (force = false): SystemSecretsSnapshot => {
    const fp = computeMountsFingerprint();
    if (force || fp !== cachedFingerprint) {
      cachedFingerprint = fp;
      cachedSystem = loadSystemSecrets();
    }
    return cachedSystem;
  };

  host.serve(ManagedSecretsStorage, (_params, self) => {
    const doc = self.document(ManagedSecretsDoc);
    const snapshot = self.derive([doc], ([value]) => value);

    return {
      snapshot,
      bindThing: async ({ thing }, ctx) => {
        if (doc.value.storeThingId === thing) {
          return null;
        }
        await doc.change((draft) => {
          draft.storeThingId = thing;
        }, ctx);
        return null;
      },
      bumpSystemVersion: async (_input, ctx) => {
        await doc.change((draft) => {
          draft.systemVersion += 1;
        }, ctx);
        return null;
      },
      upsert: async (record, ctx) => {
        await doc.change((draft) => {
          const idx = draft.entries.findIndex((e) => e.key === record.key);
          if (idx >= 0) {
            draft.entries[idx] = { ...record };
          } else {
            draft.entries.push({ ...record });
          }
        }, ctx);
        return null;
      },
      remove: async ({ key }, ctx) => {
        await doc.change((draft) => {
          draft.entries = draft.entries.filter((e) => e.key !== key);
        }, ctx);
        return null;
      },
    };
  });

  host.serve(SecretStore, (_params, self) => {
    const storage = self.get(ManagedSecretsStorage, {});

    const requireBoundThingId = (): ThingId => {
      const id = storage.snapshot.value.storeThingId;
      if (id.length === 0) {
        throw new PluginError(
          secretsStorePlugin.id("store-uninitialized"),
          "Secret Store thing is not initialized yet",
        );
      }
      return id as ThingId;
    };

    const getManagedValue = async (
      key: string,
      ctx: Ctx<PiRoamPrincipal>,
    ): Promise<string | null> => {
      const record = storage.snapshot.value.entries.find((e) => e.key === key);
      if (record === undefined) {
        return null;
      }
      const thing = requireBoundThingId();
      const value = await readVaultSecret({ thing, token: record.token }, ctx);
      return value ?? null;
    };

    const setManaged = async (
      input: { readonly key: string; readonly value: string; readonly description?: string },
      ctx: Ctx<PiRoamPrincipal>,
    ): Promise<null> => {
      assertValidKey(input.key);
      if (input.value.length === 0) {
        throw invalid("args", "igouss.secrets: secret value must not be empty");
      }
      const thing = requireBoundThingId();
      const existing = storage.snapshot.value.entries.find((e) => e.key === input.key);
      const nextRef = await applySecretUpdate(
        thing,
        existing === undefined ? null : { thing, token: existing.token },
        { kind: "set", value: input.value },
        ctx,
      );
      if (nextRef === undefined || nextRef === null) {
        throw new PluginError(
          secretsStorePlugin.id("vault-store-failed"),
          `Failed to store secret pi-roam:${input.key} in Pi Secrets vault`,
        );
      }
      await storage.upsert(
        {
          key: input.key,
          token: nextRef.token,
          description: input.description ?? existing?.description ?? "",
          updatedAt: Date.now(),
        },
        ctx,
      );
      return null;
    };

    const deleteManaged = async (
      { key }: { readonly key: string },
      ctx: Ctx<PiRoamPrincipal>,
    ): Promise<null> => {
      assertValidKey(key);
      const existing = storage.snapshot.value.entries.find((e) => e.key === key);
      if (existing === undefined) {
        return null;
      }
      const thing = requireBoundThingId();
      await applySecretUpdate(thing, { thing, token: existing.token }, { kind: "clear" }, ctx);
      await storage.remove({ key }, ctx);
      return null;
    };

    const entries = self.derive([storage.snapshot], ([snap]) =>
      combineEntries(getSystemSnapshot(), snap.entries),
    );

    return {
      entries,
      get: ({ namespace, key }, ctx) => {
        assertValidKey(key);
        if (namespace === "system") {
          return Promise.resolve(getSystemSnapshot().entries.get(key)?.value ?? null);
        }
        return getManagedValue(key, ctx);
      },
      has: ({ namespace, key }) => {
        assertValidKey(key);
        if (namespace === "system") {
          return Promise.resolve(getSystemSnapshot().entries.has(key));
        }
        return Promise.resolve(storage.snapshot.value.entries.some((e) => e.key === key));
      },
      list: ({ namespace }) => {
        const snap = getSystemSnapshot();
        return Promise.resolve(combineEntries(snap, storage.snapshot.value.entries, namespace));
      },
      setManaged,
      deleteManaged,
      refreshSystem: async (_input, ctx) => {
        getSystemSnapshot(true);
        await storage.bumpSystemVersion({}, ctx);
        return null;
      },
    };
  });

  thingServer(host, SecretStoreThing, {
    implement: ({ thing, caller, self }) => {
      const storage = self.get(ManagedSecretsStorage, {});
      const store = self.get(SecretStore, {});
      const person = caller.kind === "person" ? caller.person : undefined;

      self.onLive(async (liveCtx) => {
        await storage.bindThing({ thing }, liveCtx);
        await untilAborted(liveCtx);
      });

      const entries = self.derive([storage.snapshot], ([snap]) =>
        combineEntries(getSystemSnapshot(), snap.entries),
      );
      const systemMountCount = self.derive(
        [storage.snapshot],
        () => getSystemSnapshot().mounts.length,
      );

      return {
        entries: () => entries,
        systemMountCount: () => systemMountCount,
        list: ({ namespace }, ctx) => store.list(namespace === undefined ? {} : { namespace }, ctx),
        has: (input, ctx) => store.has(input, ctx),
        setManaged: async (input, ctx) => {
          await requireOwner(person, "igouss.secrets", messages.message("ownerOnly"), ctx);
          await storage.bindThing({ thing }, ctx);
          return store.setManaged(input, ctx);
        },
        deleteManaged: async (input, ctx) => {
          await requireOwner(person, "igouss.secrets", messages.message("ownerOnly"), ctx);
          await storage.bindThing({ thing }, ctx);
          return store.deleteManaged(input, ctx);
        },
        refreshSystem: async (_input, ctx) => {
          await requireOwner(person, "igouss.secrets", messages.message("ownerOnly"), ctx);
          await store.refreshSystem({}, ctx);
          return null;
        },
      };
    },
  });
});
