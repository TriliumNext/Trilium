import { LOCAL_NETWORK_BLOCKED_ERROR } from "@triliumnext/commons/src/lib/shared_constants.js";

import { isMobileApp } from "./utils";

interface LocalNetworkPlugin {
    /** Shows the prompt of Android, or returns at once after the user refused it for good. */
    requestPermissions(): Promise<{ localNetwork?: string }>;
    openSettings(): Promise<void>;
}

const PLUGIN_NAME = "LocalNetwork";

/**
 * Runs `attempt`, a request to the sync server that the user started. When Android blocks it, asks
 * for access to the local network and runs it again if the user allows it. Not for a sync that
 * runs in the background, where the prompt would appear without a cause.
 */
export async function withLocalNetworkAccess<T>(
    attempt: () => Promise<T>, getError: (result: T) => string | null | undefined
): Promise<T> {
    const result = await attempt();
    const isAllowed = isLocalNetworkBlocked(getError(result)) && await requestLocalNetworkAccess();
    return isAllowed ? attempt() : result;
}

/** Whether `error` reports a server that Android 17 and later keeps the app from connecting to. */
export function isLocalNetworkBlocked(error: string | null | undefined) {
    return !!error?.includes(LOCAL_NETWORK_BLOCKED_ERROR);
}

/** Asks for access to the local network, and returns whether the app has it. */
export async function requestLocalNetworkAccess() {
    try {
        const permissions = await getPlugin()?.requestPermissions();
        return permissions?.localNetwork === "granted";
    } catch (e) {
        console.warn("Local network: the permission request failed", e);
        return false;
    }
}

/** Opens the Android settings of the app, where the user can allow what they refused before. */
export function openLocalNetworkSettings() {
    getPlugin()?.openSettings().catch((e: unknown) => {
        console.warn("Local network: the settings did not open", e);
    });
}

function getPlugin() {
    const capacitor = window.Capacitor;
    if (!capacitor || !isMobileApp() || !capacitor.isPluginAvailable?.(PLUGIN_NAME)) return undefined;
    return (capacitor.Plugins?.[PLUGIN_NAME] ?? capacitor.registerPlugin?.(PLUGIN_NAME)) as
        LocalNetworkPlugin | undefined;
}
