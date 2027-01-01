import { t } from "./i18n.js";
import {
    isLocalNetworkBlocked, openLocalNetworkSettings, withLocalNetworkAccess
} from "./local_network.js";
import server from "./server.js";
import toastService, { showSyncStopped } from "./toast.js";

// TODO: De-duplicate with server once we have a commons.
interface SyncResult {
    success: boolean;
    message: string;
    errorCode?: string;
    /** With `CONTENT_HASH_MISMATCH`, the data that sync cannot reconcile, as `entityName/sector`. */
    sectors?: string[];
}

/**
 * Syncs and reports the result in a toast.
 *
 * @param ignoreNotConfigured set for a sync that follows another action, such as sharing a note. It
 *        says nothing when sync is not set up, and does not ask for access to the local network.
 */
async function syncNow(ignoreNotConfigured = false) {
    const attempt = () => server.post<SyncResult>("sync/now");
    const result = ignoreNotConfigured
        ? await attempt()
        : await withLocalNetworkAccess(attempt, ({ message }) => message);

    if (result.success) {
        toastService.showMessage(t("sync.finished-successfully"));
    } else if (isLocalNetworkBlocked(result.message)) {
        showLocalNetworkBlocked();
    } else if (result.errorCode === "CONTENT_HASH_MISMATCH") {
        showSyncStopped(result.sectors);
    } else {
        if (result.message.length > 200) {
            result.message = `${result.message.substr(0, 200)}...`;
        }

        if (!ignoreNotConfigured || result.errorCode !== "NOT_CONFIGURED") {
            toastService.showError(t("sync.failed", { message: result.message }));
        }
    }
}

/** Tells the user which permission the sync needs, with a button to the settings that have it. */
export function showLocalNetworkBlocked() {
    toastService.showPersistent({
        id: "local-network-blocked",
        icon: "bx bx-error-circle",
        message: t("setup.local-network-blocked"),
        timeout: 15_000,
        buttons: [ {
            text: t("setup.open-android-settings"),
            onClick: ({ dismissToast }) => {
                dismissToast();
                openLocalNetworkSettings();
            }
        } ]
    });
}

export default {
    syncNow
};
