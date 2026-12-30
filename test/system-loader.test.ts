import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { formatSecretRef, isValidSecretKey, parseSecretRef } from "../contract.ts";
import { SYSTEM_SECRETS_DIR_ENV, SYSTEM_SECRETS_FILES_ENV } from "../plugin.ts";
import {
  computeMountsFingerprint,
  loadSystemSecrets,
  systemEntriesMeta,
} from "../system-loader.ts";

describe("system-loader", () => {
  it("loads nested YAML, prefixed mounts, JSON, and raw files while ignoring _meta keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-roam-secrets-loader-"));
    try {
      const defaultFile = join(dir, "sys-default");
      const webhooksFile = join(dir, "sys-webhooks");
      const jsonFile = join(dir, "extra.json");
      const rawFile = join(dir, "plain-token");

      writeFileSync(
        defaultFile,
        [
          "_meta: bootstrap",
          "github:",
          "  token: ghp_nested_123",
          "  api_key: gh_key_456",
          "nested:",
          "  deep:",
          "    value: secret-deep",
        ].join("\n"),
      );
      writeFileSync(webhooksFile, "github-token: hook_tok_789\n");
      writeFileSync(jsonFile, JSON.stringify({ linear: { apiKey: "lin_001" } }));
      writeFileSync(rawFile, "raw-single-value\n");

      const env: NodeJS.ProcessEnv = {
        [SYSTEM_SECRETS_FILES_ENV]: `=${defaultFile},webhooks=${webhooksFile},json=${jsonFile},raw-key=${rawFile}`,
      };
      const snap = loadSystemSecrets(env);
      assert.equal(snap.mounts.length, 4);
      assert.equal(snap.entries.get("github/token")?.value, "ghp_nested_123");
      assert.equal(snap.entries.get("github/api-key")?.value, "gh_key_456");
      assert.equal(snap.entries.get("nested/deep/value")?.value, "secret-deep");
      assert.equal(snap.entries.get("webhooks/github-token")?.value, "hook_tok_789");
      assert.equal(snap.entries.get("webhooks/github-token")?.source, "system:webhooks");
      assert.equal(snap.entries.get("json/linear/apikey")?.value, "lin_001");
      assert.equal(snap.entries.get("raw-key")?.value, "raw-single-value");
      assert.equal(snap.entries.has("_meta"), false);

      const meta = systemEntriesMeta(snap);
      assert.equal(meta.length, 6);
      assert.ok(meta.every((m) => m.namespace === "system" && m.readOnly));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads files from PI_ROAM_SYSTEM_SECRETS_DIR and updates fingerprint on file change", () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-roam-secrets-dir-"));
    try {
      const tokenPath = join(dir, "my_service");
      writeFileSync(tokenPath, "v1\n");
      const env: NodeJS.ProcessEnv = { [SYSTEM_SECRETS_DIR_ENV]: dir };

      const fp1 = computeMountsFingerprint(env);
      assert.equal(loadSystemSecrets(env).entries.get("my_service"), undefined);
      assert.equal(loadSystemSecrets(env).entries.get("my-service")?.value, "v1");

      writeFileSync(tokenPath, "v2-longer\n");
      const fp2 = computeMountsFingerprint(env);
      assert.notEqual(fp1, fp2);
      assert.equal(loadSystemSecrets(env).entries.get("my-service")?.value, "v2-longer");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validates and parses namespace:key secret references", () => {
    assert.equal(isValidSecretKey("github/token"), true);
    assert.equal(isValidSecretKey("webhooks/github-token"), true);
    assert.equal(isValidSecretKey("../escape"), false);
    assert.equal(isValidSecretKey("/leading"), false);
    assert.equal(isValidSecretKey("UPPER"), false);

    assert.deepEqual(parseSecretRef("system:webhooks/github-token"), {
      namespace: "system",
      key: "webhooks/github-token",
    });
    assert.deepEqual(parseSecretRef("pi-roam:custom/key"), {
      namespace: "pi-roam",
      key: "custom/key",
    });
    assert.equal(parseSecretRef("unknown:foo"), null);
    assert.equal(
      formatSecretRef({ namespace: "system", key: "github/token" }),
      "system:github/token",
    );
  });
});
