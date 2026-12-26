/**
 * @module
 *
 * The part of the system notifications of the desktop application that runs in this window, as
 * the core channel `trilium:desktop-companion`. It tells the main process which handlers this
 * window has and which notifications its render hooks select. It runs the presses that the main
 * process passes to this window, as a press on the card in the panel runs, draws the icons that the
 * main process asks for, and applies the render hooks to a notification that it asks about. Loaded
 * at the start of a window of the desktop application.
 */
import type {
    ActionOutcome, ActionRef, ElectronNotificationsApi, NotificationIconRequest, NotificationRef,
    NotificationRenderPatch, NotificationRenderRequest, RelayedPress, TriliumNotification
} from "@triliumnext/commons";
import {
    getRenderPatch
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import Color, { type ColorInstance } from "color";

import { getHue, parseColor } from "./css_class_manager.js";
import { t } from "./i18n.js";
import {
    type FrontendNotificationPort, registerCoreChannel
} from "./notification_core_channels.js";
import toastService from "./toast.js";

export const COMPANION_CHANNEL_ID = "trilium:desktop-companion";
/** A button whose handler is not registered waits this long for it, and then runs once more. */
export const HANDLER_WAIT_MS = 10_000;
/** A revision that has not reached the feed gets this long, less than the main process waits. */
export const GENERATION_WAIT_MS = 300;
/** The main process takes at most this many handler names from a window. */
const MAX_HANDLER_NAMES = 50;
const WHITE = Color("#ffffff");
const BLACK = Color("#000000");
/** `--note-icon-custom-background-color` of `theme-next-light.css`, on the hue of the note. */
const NOTE_DISC = { saturation: 44.5, lightness: 43.1 };
/** `--note-icon-custom-color` of `theme-next-light.css`, on the hue of the note. */
const NOTE_GLYPH = { saturation: 91.3, lightness: 91 };
/** `--note-icon-background-color` and `--note-icon-color` of `theme-next-light.css`. */
const PLAIN_NOTE_ICON = { background: "#4F4F4F", color: "#FFFFFF" };

/** Registers the companion of this window, in the desktop application only. */
export function startDesktopNotifications() {
    const api = window.electronApi?.notifications;
    if (!api) {
        return;
    }

    registerCoreChannel({
        id: COMPANION_CHANNEL_ID,
        actor: "user",
        text: "public",
        connect(port) {
            const removePressListener = api.onPress((press) => void runPress(api, port, press));
            const removeIconListener = api.onIconRequest((request) => void sendIcon(api, request));
            const removeRenderListener = api.onRenderRequest((request) =>
                void sendRenderPatch(api, port, request));
            const unsubscribe = port.subscribe(({ areHandlersChanged, areRenderHooksChanged }) => {
                if (areHandlersChanged || areRenderHooksChanged) {
                    reportState(api, port);
                }
            });
            reportState(api, port);
            return () => {
                removePressListener();
                removeIconListener();
                removeRenderListener();
                unsubscribe();
            };
        }
    });
}

function reportState(api: ElectronNotificationsApi, port: FrontendNotificationPort) {
    api.reportState({
        handlers: port.getHandlerNames().slice(0, MAX_HANDLER_NAMES),
        renderFilters: port.getRenderHookFilters()
    });
}

/**
 * Runs a press that the main process passed to this window, and reports its outcome. A button
 * whose handler is missing, as after a cold start, waits for the handler and runs once more.
 */
async function runPress(
    api: ElectronNotificationsApi,
    port: FrontendNotificationPort,
    { pressId, id, raisedAt, action }: RelayedPress
) {
    const ref = { id, raisedAt };
    api.reportPressStarted(pressId);
    let outcome = await invoke(port, ref, action);
    if (outcome.outcome === "no-handler" && action && await waitForHandler(port, id)) {
        outcome = await invoke(port, ref, action);
    }
    if (outcome.outcome === "failed") {
        toastService.showError(t("notifications.handler-failed"));
    }
    api.reportPressResult(pressId, outcome.outcome);
}

async function invoke(
    port: FrontendNotificationPort,
    ref: NotificationRef,
    action: ActionRef | null
): Promise<ActionOutcome> {
    try {
        return await port.invoke(ref, action);
    } catch (e) {
        console.error("A press of a system notification failed.", e);
        return { outcome: "failed", code: "internal" };
    }
}

/**
 * Draws the picture of an icon that the main process asked for, and answers with it, or with `null`
 * when it cannot draw it.
 */
async function sendIcon(api: ElectronNotificationsApi, request: NotificationIconRequest) {
    let dataUrl: string | null = null;
    try {
        dataUrl = await drawIcon(request);
    } catch (e) {
        console.error("The icon of a system notification was not drawn.", e);
    }
    api.sendIcon(request.requestId, dataUrl);
}

/** The glyph on a disc of the color. It waits for no frame: a hidden window gets none. */
async function drawIcon({ iconClass, color, isNoteColor, size }: NotificationIconRequest) {
    const colors = getIconColors(color, isNoteColor === true);
    if (!colors) {
        return null;
    }

    const { renderIconImage } = await import("./icon_glyphs.js");
    return renderIconImage(iconClass, { size, scale: 1, ...colors });
}

/**
 * The colors of the disc and the glyph. A note's color gives the colors of a note's icon in the
 * light TriliumNext theme. Any other color is the disc, under a white or black glyph.
 */
function getIconColors(color: string, isNoteColor: boolean) {
    const disc = parseColor(color);
    if (!disc) {
        return null;
    }
    if (!isNoteColor) {
        return { background: disc.hex(), color: getGlyphColor(disc) };
    }

    const hue = getHue(disc);
    if (hue === undefined) {
        return PLAIN_NOTE_ICON;
    }
    return {
        background: Color.hsl(hue, NOTE_DISC.saturation, NOTE_DISC.lightness).hex(),
        color: Color.hsl(hue, NOTE_GLYPH.saturation, NOTE_GLYPH.lightness).hex()
    };
}

/** White or black, whichever contrasts more with the disc. */
function getGlyphColor(disc: ColorInstance) {
    return disc.contrast(WHITE) >= disc.contrast(BLACK) ? WHITE.hex() : BLACK.hex();
}

/**
 * Answers a request of the main process with what the render hooks of this window change of the
 * base, or with `null` when they change nothing or the revision is not in the feed in time.
 */
async function sendRenderPatch(
    api: ElectronNotificationsApi,
    port: FrontendNotificationPort,
    { requestId, id, raisedAt, revision, base }: NotificationRenderRequest
) {
    let patch: NotificationRenderPatch | null = null;
    try {
        const notification = await waitForNotification(port, GENERATION_WAIT_MS, (shown) =>
            shown.id === id && shown.raisedAt === raisedAt && shown.revision === revision);
        if (notification) {
            patch = getRenderPatch(base, await port.render(notification, base));
        }
    } catch (e) {
        console.error("The render hooks were not applied to a system notification.", e);
    }
    api.sendRenderPatch(requestId, patch);
}

/** Resolves to whether a handler of this window runs the presses of the notification in time. */
async function waitForHandler(port: FrontendNotificationPort, id: string) {
    return await waitForNotification(port, HANDLER_WAIT_MS, (shown) =>
        shown.id === id && port.hasHandler(shown)) !== null;
}

/**
 * Resolves to the notification of the feed that `isWanted()` accepts, at once or after a wake of
 * the port, and to `null` after `timeoutMs`.
 */
function waitForNotification(
    port: FrontendNotificationPort,
    timeoutMs: number,
    isWanted: (notification: TriliumNotification) => boolean
) {
    return new Promise<TriliumNotification | null>((resolve) => {
        const look = () => {
            const found = port.getFeed().notifications.find(isWanted);
            if (found) {
                end(found);
            }
        };
        const end = (found: TriliumNotification | null) => {
            clearTimeout(timer);
            unsubscribe();
            resolve(found);
        };
        const unsubscribe = port.subscribe(look);
        const timer = setTimeout(() => end(null), timeoutMs);
        look();
    });
}
