# Secret Store

Unified namespaced secret store plugin for Pi Roam with zero infrastructure coupling.

## Namespaces

- **`system` (read-only):** Loaded from host-mounted YAML, JSON, or raw secret files via `PI_ROAM_SYSTEM_SECRETS_FILES` (`=path,prefix=path2`) or `PI_ROAM_SYSTEM_SECRETS_DIR`. Re-read automatically when files change on disk; values are never copied into Pi Roam's database.
- **`pi-roam` (read + write):** Managed directly inside Pi Roam via **Settings → Secret Store** or server plugin calls, encrypted using Pi Roam's built-in `pi.secrets` vault.

## Security Boundary

- Plaintext secret values are strictly server-only (`SecretStore` local contract in `igouss-secrets/contract.server`).
- Browser pages, workers, and agents can only inspect non-secret metadata (namespace, key name, source, updated timestamp).

## Usage in Server Plugins

```ts
import { defineSecret } from "igouss-secrets/contract";
import { readSecret, SecretStore } from "igouss-secrets/contract.server";

export const GitHubTokenSecret = defineSecret({
  namespace: "system",
  key: "github/token",
  label: "GitHub API Token",
});

// Inside a server facet:
const store = self.get(SecretStore, {});
const token = await readSecret(store, GitHubTokenSecret, ctx);
```
