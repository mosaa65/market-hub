/**
 * Clean up deprecated offline ERP keys from localStorage on startup.
 *
 * This safely removes old offline queues, outbox, and cached tables
 * left over from the removed offline-first experiment, while preserving
 * user sessions, themes, language, and table preferences.
 */
export function purgeLegacyOfflineStorage(): void {
  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return;
  }

  const LEGACY_OFFLINE_KEYS = [
    "markethub_outbox",
    "markethub_cursors",
    "markethub_offline_db",
    "markethub_offline_auth_snapshot",
    "markethub_offline_authority_grant",
    "markethub_device_id",
  ];

  try {
    // 1. Remove explicit keys
    for (const key of LEGACY_OFFLINE_KEYS) {
      localStorage.removeItem(key);
    }

    // 2. Remove table cache keys starting with markethub_table_
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith("markethub_table_") || key.startsWith("markethub_offline_"))) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      localStorage.removeItem(key);
    }
  } catch (err) {
    console.warn("[StorageCleanup] Failed to purge legacy offline keys:", err);
  }
}
