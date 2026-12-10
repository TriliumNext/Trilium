/**
 * @module
 *
 * What a system notification shows, and the options of `electron.Notification` that show it. A
 * system notification shows no text of a notification: the title of its category with a hint, or
 * the number of the reminders that wait. Only a built-in handler adds buttons, with Trilium's own
 * captions.
 */
import type { NotificationCategory, TriliumNotification } from "@triliumnext/commons";
import { canRunHandler } from "@triliumnext/commons";
import { isReservedName, isToken } from "@triliumnext/commons/src/lib/notification_rules.js";
import { createHash } from "crypto";
import type { NotificationConstructorOptions } from "electron";
import { t } from "i18next";

/** A button of a system notification: an action of the notification, at its index. */
export interface PresentedButton {
    /** The index of the action among the actions of the notification. */
    index: number;
    id: string;
    caption: string;
}

/** What one system notification shows. */
export interface Presentation {
    title: string;
    body: string;
    /** Whether it stays on screen where the system allows it. */
    isPersistent: boolean;
    buttons: PresentedButton[];
    /** The revision of the generation, which a press of a button names. */
    revision?: string;
}

/** How a presentation shows on this device. */
export interface NativeContext {
    /** The ID of the system notification: the tag of a toast on Windows. */
    nativeId: string;
    /** Whether the system plays no sound. */
    isSilent: boolean;
    platform: NodeJS.Platform;
}

/** A press that Windows passes for a toast, read from the arguments of the toast. */
export interface ToastActivation {
    /** The native ID of the toast. */
    nativeId: string;
    /** The key of the record: the `notificationId`, or the ID of a summary. */
    key: string;
    /** The place of the pressed button in the toast, or `null` for a click. */
    position: number | null;
    /** The digest of the buttons of the toast, for a button. */
    digest?: string;
}

/** The fields of a notification that its presentation reads. */
export type PresentedNotification = Pick<TriliumNotification, "id" | "producer" | "handler"
    | "actions" | "revision" | "category" | "attentionLevel">;

/** The characters that XML 1.0 does not allow, also when escaped. */
const INVALID_XML = /[\u{0}-\u{8}\u{B}\u{C}\u{E}-\u{1F}\u{D800}-\u{DFFF}\u{FFFE}\u{FFFF}]/gu;
/** A toast takes at most this many `<action>` elements. */
const MAX_TOAST_ACTIONS = 5;
const DIGEST_LENGTH = 16;
const NATIVE_ID = /^(.+)\.(\d{1,9})$/;
const DIGEST = /^[0-9a-f]{16}$/;

/**
 * A stored notification: the title of its category and a hint. A `high` one stays on screen.
 *
 * @param hasHandler whether a window can run the handler of that name, which adds the buttons.
 */
export function presentNotification(
    notification: PresentedNotification,
    hasHandler: (name: string) => boolean
): Presentation {
    const { handler } = notification;
    return {
        title: getCategoryTitle(notification.category),
        body: t("notifications.system-hint"),
        isPersistent: notification.attentionLevel === "high",
        buttons: handler && hasHandler(handler) ? getButtons(notification) : [],
        revision: notification.revision
    };
}

/** The summary of the reminders that wait. It stays on screen, as its toast does. */
export function presentSummary(count: number): Presentation {
    return {
        title: getCategoryTitle("reminder"),
        body: t("notifications.system-summary", { count }),
        isPersistent: true,
        buttons: []
    };
}

/** The test notification of the settings. */
export function presentTest(): Presentation {
    return {
        title: t("notifications.system-test-title"),
        body: t("notifications.system-test-description"),
        isPersistent: false,
        buttons: []
    };
}

/**
 * The buttons of a notification whose built-in handler can run for it: each action that has a
 * caption. The buttons of a script stay in the panel, as their captions are text of the script.
 */
export function getButtons(notification: PresentedNotification): PresentedButton[] {
    if (!isReservedName(notification.handler) || !canRunHandler(notification)) {
        return [];
    }

    const buttons: PresentedButton[] = [];
    for (const [ index, { id, caption } ] of (notification.actions ?? []).entries()) {
        if (caption && index < MAX_TOAST_ACTIONS) {
            buttons.push({ index, id, caption });
        }
    }
    return buttons;
}

/** Whether two presentations show the same. The revision does not show. */
export function isSamePresentation(a: Presentation, b: Presentation) {
    return a.title === b.title && a.body === b.body && a.isPersistent === b.isPersistent
        && getButtonsDigest(a.buttons) === getButtonsDigest(b.buttons);
}

/** A hash of the index, ID and caption of each button, which the arguments of a toast name. */
export function getButtonsDigest(buttons: PresentedButton[]) {
    const fields = buttons.map(({ index, id, caption }) => [ index, id, caption ]);
    return createHash("sha256").update(JSON.stringify(fields)).digest("hex")
        .substring(0, DIGEST_LENGTH);
}

/** The options of `electron.Notification` for a presentation. Windows gets the XML of a toast. */
export function toNativeOptions(
    presentation: Presentation,
    { nativeId, isSilent, platform }: NativeContext
): NotificationConstructorOptions {
    if (platform === "win32") {
        return { id: nativeId, toastXml: buildToastXml(presentation, nativeId, isSilent) };
    }

    const { title, body, buttons } = presentation;
    const actions = buttons.map(({ caption }) => ({ type: "button" as const, text: caption }));
    return {
        id: nativeId, title, body, silent: isSilent,
        ...actions.length > 0 ? { actions } : {}
    };
}

/**
 * The XML of a Windows toast. A button names its place, the tag and the digest of the buttons in
 * its arguments. A persistent toast has the scenario `reminder`, which keeps it on screen, and the
 * system action _Close_ after the buttons while fewer than five show.
 */
export function buildToastXml(
    { title, body, isPersistent, buttons }: Presentation,
    nativeId: string,
    isSilent: boolean
) {
    const digest = getButtonsDigest(buttons);
    const actions = buttons.map(({ caption }, position) => "<action activationType=\"foreground\" "
        + `content="${escapeXml(caption)}" arguments="`
        + `${escapeXml(`type=action&action=${position}&tag=${nativeId}&buttons=${digest}`)}"/>`);
    if (isPersistent && actions.length < MAX_TOAST_ACTIONS) {
        actions.push("<action activationType=\"system\" arguments=\"dismiss\" "
            + `content="${escapeXml(t("notifications.system-close"))}"/>`);
    }
    const scenario = isPersistent ? " scenario=\"reminder\"" : "";
    const actionsXml = actions.length > 0 ? `<actions>${actions.join("")}</actions>` : "";
    const audio = isSilent ? "<audio silent=\"true\"/>" : "";
    return `<toast launch="${escapeXml(`type=click&tag=${nativeId}`)}"${scenario}>`
        + "<visual><binding template=\"ToastGeneric\">"
        + `<text>${escapeXml(title)}</text><text>${escapeXml(body)}</text>`
        + `</binding></visual>${actionsXml}${audio}</toast>`;
}

/**
 * Reads the arguments of a toast that {@link buildToastXml} wrote.
 *
 * @returns `null` for arguments of another form.
 */
export function parseToastArguments(args: string): ToastActivation | null {
    const params = new URLSearchParams(args);
    const nativeId = params.get("tag") ?? "";
    const key = NATIVE_ID.exec(nativeId)?.[1];
    if (!key || !isToken(key)) {
        return null;
    }

    const type = params.get("type");
    if (type === "click") {
        return { nativeId, key, position: null };
    }
    const position = params.get("action") ?? "";
    const digest = params.get("buttons") ?? "";
    if (type !== "action" || !/^[0-4]$/.test(position) || !DIGEST.test(digest)) {
        return null;
    }
    return { nativeId, key, position: Number(position), digest };
}

/** Escapes a value for the text or an attribute of XML, without the characters XML refuses. */
export function escapeXml(value: string) {
    return value
        .replace(INVALID_XML, "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll("\"", "&quot;")
        .replaceAll("'", "&apos;");
}

function getCategoryTitle(category: NotificationCategory) {
    return t(`notifications.payload-title-${category}`);
}
