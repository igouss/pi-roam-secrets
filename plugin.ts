import { plugin } from "@earendil-works/pi-roam/v1";

export const secretsStorePlugin = plugin("igouss.secrets");

/** Comma-separated `prefix=path` entries for read-only host-mounted YAML/JSON/raw secret files. */
export const SYSTEM_SECRETS_FILES_ENV = "PI_ROAM_SYSTEM_SECRETS_FILES";

/** Optional directory of read-only host-mounted secret files (e.g. Docker /run/secrets). */
export const SYSTEM_SECRETS_DIR_ENV = "PI_ROAM_SYSTEM_SECRETS_DIR";
