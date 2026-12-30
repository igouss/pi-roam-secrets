import {
  agentKind,
  agentTool,
  arr,
  bool,
  defineFacet,
  described,
  obj,
  opt,
  Workspace,
} from "@earendil-works/pi-roam/v1";
import { chord } from "@earendil-works/pi-roam/v1/worker";
import {
  answered,
  defineTool,
  getThingWith,
  thingTools,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
  SecretEntryMeta,
  SecretKey,
  SecretNamespace,
  SecretStoreThing,
  SecretStoreThingId,
} from "./contract.ts";

const STORE_FROM = `\`store\` from ${agentTool(Workspace.name, "things")}({ kind: "${agentKind(SecretStoreThing.name)}" })`;

const StoreParam = described(SecretStoreThingId, `The Secret Store thing: ${STORE_FROM}.`);

export default defineFacet((_host, self) => {
  thingTools(self, SecretStoreThing, {
    description:
      "Secret Store: inspect available secret keys and namespaces (system vs pi-roam). Never exposes secret values.",
    tools: () => [listSecretsTool(), hasSecretTool()],
  });
});

function listSecretsTool() {
  return defineTool({
    name: "list-secrets",
    description: `Lists available secret keys and metadata in system and/or pi-roam namespaces (${STORE_FROM}). Never returns secret values.`,
    parameters: obj({
      store: StoreParam,
      namespace: opt(described(SecretNamespace, "Optional namespace filter: system or pi-roam.")),
    }),
    structuredOutputSchema: obj({ entries: arr(SecretEntryMeta) }),
    replay: "safe",
    execute: async ({ store, namespace }, _api, context) =>
      answered({
        entries: await chord(async (ctx) => {
          const access = await getThingWith(SecretStoreThing, store, "agentTools", ctx);
          return access.list(namespace === undefined ? {} : { namespace }, ctx);
        }, context),
      }),
  });
}

function hasSecretTool() {
  return defineTool({
    name: "has-secret",
    description: `Checks whether a specific secret key exists in the system or pi-roam namespace (${STORE_FROM}).`,
    parameters: obj({
      store: StoreParam,
      namespace: described(SecretNamespace, "Namespace: system or pi-roam."),
      key: described(SecretKey, "Normalized slash-separated secret key (e.g. github/token)."),
    }),
    structuredOutputSchema: obj({ present: bool() }),
    replay: "safe",
    execute: async ({ store, namespace, key }, _api, context) =>
      answered({
        present: await chord(async (ctx) => {
          const access = await getThingWith(SecretStoreThing, store, "agentTools", ctx);
          return access.has({ namespace, key }, ctx);
        }, context),
      }),
  });
}
