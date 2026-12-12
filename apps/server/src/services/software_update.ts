import { SOFTWARE_UPDATE_NOTIFICATION } from "@triliumnext/commons";
import { app_info, events, getLog, notifications, options, utils } from "@triliumnext/core";
import { t } from "i18next";

/** GitHub's "latest release" endpoint, which already excludes drafts and pre-releases. */
export const RELEASES_API_URL = "https://api.github.com/repos/TriliumNext/Trilium/releases/latest";

/** How often to check for a newer release, in milliseconds. */
export const UPDATE_CHECK_INTERVAL = 8 * 60 * 60 * 1000;

const PRODUCER = { kind: "built-in", name: SOFTWARE_UPDATE_NOTIFICATION } as const;

let timer: ReturnType<typeof setTimeout> | undefined;
let ownerToken: string | undefined;
let shownVersion: string | undefined;
/** Counts the checks, so that a check that the option overtook drops its result. */
let checkCount = 0;

/**
 * Checks GitHub for a release newer than this instance while `checkForUpdates` is on, and shows
 * it as a transient notification in every window of this backend. The notification is never
 * stored, so each instance reports its own version.
 */
export function startSoftwareUpdateCheck() {
    void checkForUpdate();

    const onOptionChange = (name: unknown) => {
        if (name === "checkForUpdates") {
            void checkForUpdate();
        }
    };
    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName === "options") onOptionChange(entity.name);
    });
    events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName === "options") onOptionChange(entityRow.name);
    });
}

/** Reads the version off a GitHub release payload, stripping the tag prefix (`v0.104.1` → `0.104.1`). */
export function parseLatestVersion(payload: unknown): string | undefined {
    const tagName = (payload as { tag_name?: unknown } | null | undefined)?.tag_name;
    return typeof tagName === "string" ? tagName.replace(/^v/, "") : undefined;
}

async function checkForUpdate() {
    clearTimeout(timer);
    const check = ++checkCount;
    if (!options.getOptionBool("checkForUpdates")) {
        hideNotice();
        return;
    }

    const latestVersion = await fetchLatestVersion();
    if (check !== checkCount) {
        return;
    }

    if (latestVersion !== undefined) {
        if (utils.compareVersions(latestVersion, app_info.appVersion) > 0) {
            showNotice(latestVersion);
        } else {
            hideNotice();
        }
    }
    timer = setTimeout(() => void checkForUpdate(), UPDATE_CHECK_INTERVAL);
}

async function fetchLatestVersion() {
    try {
        const response = await fetch(RELEASES_API_URL);
        return parseLatestVersion(await response.json());
    } catch (e) {
        getLog().info(`Could not check for a newer release: ${e}`);
        return undefined;
    }
}

function showNotice(version: string) {
    if (version === shownVersion) {
        return;
    }

    try {
        ownerToken = notifications.getNotificationService().putTransient(SOFTWARE_UPDATE_NOTIFICATION, {
            title: t("notifications.software-update-title", { version }),
            icon: "bx bx-download",
            handler: SOFTWARE_UPDATE_NOTIFICATION,
            actions: [
                {
                    id: "release-notes",
                    caption: t("notifications.software-update-release-notes"),
                    icon: "bx bx-link-external"
                }
            ]
        }, PRODUCER, ownerToken);
        shownVersion = version;
    } catch (e) {
        getLog().error(`Could not show the notice of a newer release: ${e instanceof Error ? e.message : e}.`);
    }
}

function hideNotice() {
    if (ownerToken === undefined) {
        return;
    }

    try {
        notifications.getNotificationService().dismissTransient(SOFTWARE_UPDATE_NOTIFICATION, ownerToken);
    } catch (e) {
        getLog().error(`Could not end the notice of a newer release: ${e instanceof Error ? e.message : e}.`);
    }
    ownerToken = undefined;
    shownVersion = undefined;
}
