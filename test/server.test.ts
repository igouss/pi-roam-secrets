import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until, withTicks } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner as machineOwner, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { stagePlugin, withEnv } from "@igouss/pi-roam-kit/testing";
import { readSecret, requireSecret, SecretStore } from "../contract.server.ts";
import { defineSecret, SecretStoreThing } from "../contract.ts";
import { SYSTEM_SECRETS_FILES_ENV } from "../plugin.ts";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const GitHubToken = defineSecret({
  namespace: "system",
  key: "github/token",
  label: "GitHub Token",
});

const WebhookToken = defineSecret({
  namespace: "system",
  key: "webhooks/github-token",
  label: "GitHub Webhook Token",
});

const CustomApiKey = defineSecret({
  namespace: "pi-roam",
  key: "linear/api-key",
  label: "Linear API Key",
});

describe("igouss.secrets server (testServer + Pi Secrets vault)", () => {
  it("reads host-mounted system secrets read-only and manages pi-roam secrets via Pi Secrets vault", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-roam-secrets-srv-"));
    try {
      const defaultPath = join(dir, "sys-default");
      const webhooksPath = join(dir, "sys-webhooks");
      writeFileSync(defaultPath, "_meta: ok\ngithub:\n  token: ghp_system_001\n");
      writeFileSync(webhooksPath, "github-token: wh_system_002\n");

      await withEnv(
        { [SYSTEM_SECRETS_FILES_ENV]: `=${defaultPath},webhooks=${webhooksPath}` },
        async () => {
          const staged = await stagePlugin({
            root: PLUGIN_ROOT,
            prefix: "pi-roam-secrets-",
          });
          const realServer = await testServer({ plugins: [staged.dir] }, ctx);
          try {
            const storeInfo = await thingsStore(realServer.host, ctx);
            const vaultOne = await realServer.host.get(OneThing, { kind: FileVaultKind.name }, ctx);
            await until(vaultOne.thing, (id) => id.length > 0, ctx);

            const secretThingOne = await realServer.host.get(
              OneThing,
              { kind: SecretStoreThing.name },
              ctx,
            );
            await until(secretThingOne.thing, (id) => id.length > 0, ctx);
            const secretThingId = secretThingOne.thing.value;

            const ownerPrincipal = await machineOwner(realServer, ctx);
            const storeRef = await realServer.host.get(SecretStore, {}, ctx);

            // 1. Read system secrets via typed SecretToken helpers
            assert.equal(await readSecret(storeRef, GitHubToken, ctx), "ghp_system_001");
            assert.equal(await requireSecret(storeRef, WebhookToken, ctx), "wh_system_002");
            assert.equal(await readSecret(storeRef, CustomApiKey, ctx), null);

            await realServer.host.root(
              async (ownerCtx) => {
                const rawThing = await ownerCtx.get(SecretStoreThing.contract, {
                  workspace: storeInfo.pi,
                  thing: secretThingId,
                });
                const readRef = withTicks(rawThing, "read");
                const manageRef = withTicks(rawThing, "manage");
                assert.ok(readRef !== undefined);
                assert.ok(manageRef !== undefined);

                // 2. Verify metadata inventory hides values and tags system entries read-only
                const initialList = await readRef.list({}, ownerCtx);
                assert.equal(initialList.length, 2);
                assert.deepEqual(
                  initialList.map((e) => `${e.namespace}:${e.key}:${String(e.readOnly)}`),
                  ["system:github/token:true", "system:webhooks/github-token:true"],
                );

                // 3. Create, read, rotate, and delete a pi-roam-managed secret
                await manageRef.setManaged(
                  { key: "linear/api-key", value: "lin_v1", description: "Linear integration" },
                  ownerCtx,
                );
                assert.equal(await readSecret(storeRef, CustomApiKey, ctx), "lin_v1");
                assert.equal(
                  await readRef.has({ namespace: "pi-roam", key: "linear/api-key" }, ownerCtx),
                  true,
                );

                await storeRef.setManaged({ key: "linear/api-key", value: "lin_v2_rotated" }, ctx);
                assert.equal(await requireSecret(storeRef, CustomApiKey, ctx), "lin_v2_rotated");

                const managedList = await storeRef.list({ namespace: "pi-roam" }, ctx);
                assert.equal(managedList.length, 1);
                assert.equal(managedList[0]?.description, "Linear integration");
                assert.equal(managedList[0]?.readOnly, false);

                await manageRef.deleteManaged({ key: "linear/api-key" }, ownerCtx);
                assert.equal(await readSecret(storeRef, CustomApiKey, ctx), null);

                // 4. Live reload when mounted system secret file rotates on disk
                writeFileSync(defaultPath, "_meta: ok\ngithub:\n  token: ghp_system_rotated_999\n");
                await manageRef.refreshSystem({}, ownerCtx);
                assert.equal(
                  await readSecret(storeRef, GitHubToken, ctx),
                  "ghp_system_rotated_999",
                );
              },
              ctx,
              { principal: ownerPrincipal },
            );

            // 5. Missing required secret throws clean PluginError
            await assert.rejects(
              () => requireSecret(storeRef, CustomApiKey, ctx),
              /Required secret pi-roam:linear\/api-key/,
            );
          } finally {
            await realServer.close(ctx);
            await staged.cleanup();
          }
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
