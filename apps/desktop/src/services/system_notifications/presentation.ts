/**
 * @module
 *
 * What a system notification shows, and the options of `electron.Notification` that show it. A
 * system notification shows the public text of a notification and its progress, or the number of
 * the reminders that wait. It never shows private text: a sensitive notification shows a hint to
 * open Trilium in its place. The render hooks of a window can change the text, the glyph and the
 * progress. A handler that a window runs adds buttons. Its icon is a glyph on a disc in the color
 * of its note.
 */
import type {
    NotificationCategory, NotificationRendition, TriliumNotification
} from "@triliumnext/commons";
import { canRunHandler, readNotificationText } from "@triliumnext/commons";
import { isToken } from "@triliumnext/commons/src/lib/notification_rules.js";
import {
    getCategoryIcon, NOTIFICATION_CATEGORIES
} from "@triliumnext/commons/src/lib/notifications.js";
import { createHash } from "crypto";
import type { NotificationConstructorOptions } from "electron";
import { t } from "i18next";

import type { NotificationPicture } from "./icons.js";

/** The icon of a system notification: a glyph on a disc. */
export interface PresentedIcon {
    /** The classes of the glyph, such as `bx bx-alarm`. */
    iconClass: string;
    /** The color of the disc, as a CSS color. */
    color: string;
    /** Whether `color` is the color of a note, which the window that draws the icon adjusts. */
    isNoteColor?: boolean;
}

/** What the presentation of a notification reads of the note that the notification refers to. */
export interface PresentedNote {
    /** The classes of the note's icon. */
    icon: string;
    /** The value of the note's `#color` label. */
    color?: string;
    /** The title of the note, which shows only for a plain note. */
    title?: string;
    isProtected: boolean;
}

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
    /** The progress in whole percent from 0 to 100, or -1 for a progress without a known end. */
    progress?: number;
    /** The label of the progress, from the producer. */
    progressLabel?: string;
    /** The icon. Without one, the system shows the icon of the application. */
    icon?: PresentedIcon;
    /**
     * Whether the notification is sensitive or about a protected note. Its icon is then the icon
     * of its category.
     */
    isSensitive?: boolean;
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
    /** The picture of the icon. Without one, the system shows the icon of the application. */
    picture?: NotificationPicture | null;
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
    | "actions" | "revision" | "category" | "attentionLevel" | "progress" | "progressLabel"
    | "icon" | "sensitive" | "title" | "description">;

/** The disc of an icon whose note has no color. */
export const NEUTRAL_ICON_COLOR = "#6c757d";
/**
 * The disc of a `high` notification whose note has no color: the default of
 * `--notification-card-high-icon-color`, which colors the icon of a `high` card in the panel.
 */
export const ATTENTION_ICON_COLOR = "#ff2e2e";
/** The characters that XML 1.0 does not allow, also when escaped. */
const INVALID_XML = /[\u{0}-\u{8}\u{B}\u{C}\u{E}-\u{1F}\u{D800}-\u{DFFF}\u{FFFE}\u{FFFF}]/gu;
/** A toast takes at most this many `<action>` elements. */
const MAX_TOAST_ACTIONS = 5;
const DIGEST_LENGTH = 16;
const NATIVE_ID = /^(.+)\.(\d{1,9})$/;
const DIGEST = /^[0-9a-f]{16}$/;

/** Whether a notification is sensitive or about a protected note. */
export function isSensitive(
    { sensitive }: Pick<PresentedNotification, "sensitive">,
    note: PresentedNote | null
) {
    return sensitive === true || note?.isProtected === true;
}

/**
 * What a stored notification shows without a render hook: its public text, the classes of its own
 * icon, its note's or its category's, and its progress as the system shows it, in whole percent. A
 * sensitive notification has the icon of its category.
 */
export function getBaseRendition(
    notification: PresentedNotification,
    note: PresentedNote | null
): NotificationRendition {
    const { category, icon, progress, progressLabel } = notification;
    const { title, description } = readNotificationText(notification, {
        scope: "public",
        noteTitle: note?.title,
        isNoteProtected: note?.isProtected,
        categoryTitle: getCategoryTitle(category)
    });
    const percentage = toPercentage(progress);
    const categoryIcon = getCategoryIcon(category);
    return {
        title,
        description,
        icon: isSensitive(notification, note) ? categoryIcon : icon ?? note?.icon ?? categoryIcon,
        progress: percentage === undefined || percentage < 0 ? percentage : percentage / 100,
        // No surface shows a label without a progress.
        progressLabel: progress === undefined ? undefined : progressLabel
    };
}

/**
 * A stored notification with its rendition. A sensitive notification adds a hint to open Trilium. A
 * `high` one stays on screen.
 *
 * @param hasHandler whether a window can run the handler of that name, which adds the buttons.
 * @param note the note that the notification refers to, or `null` when there is none.
 * @param rendition what the render hooks of a window made of the base. The base by default.
 */
export function presentNotification(
    notification: PresentedNotification,
    hasHandler: (name: string) => boolean,
    note: PresentedNote | null,
    rendition = getBaseRendition(notification, note)
): Presentation {
    const { handler } = notification;
    const { title, description, icon, progress, progressLabel } = rendition;
    const hint = notification.sensitive ? t("notifications.system-hint") : undefined;
    return {
        title,
        body: joinLines([ description, hint ]),
        isPersistent: notification.attentionLevel === "high",
        buttons: handler && hasHandler(handler) ? getButtons(notification) : [],
        progress: toPercentage(progress),
        ...progress !== undefined && progressLabel ? { progressLabel } : {},
        icon: getIcon(notification, note, icon),
        isSensitive: isSensitive(notification, note),
        revision: notification.revision
    };
}

/** The summary of the reminders that wait. It stays on screen, as its toast does. */
export function presentSummary(count: number): Presentation {
    return {
        title: getCategoryTitle("reminder"),
        body: t("notifications.system-summary", { count }),
        isPersistent: true,
        buttons: [],
        icon: { iconClass: getCategoryIcon("reminder"), color: NEUTRAL_ICON_COLOR }
    };
}

/** The icons of the categories on the discs without a note's color, loaded before any alert. */
export function getCategoryIcons(): PresentedIcon[] {
    const colors = [ NEUTRAL_ICON_COLOR, ATTENTION_ICON_COLOR ];
    return NOTIFICATION_CATEGORIES.flatMap((category) =>
        colors.map((color) => ({ iconClass: getCategoryIcon(category), color })));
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
 * The buttons of a notification whose handler can run for it: each action that has a caption. A
 * built-in handler runs only for a notification of Trilium itself.
 */
export function getButtons(notification: PresentedNotification): PresentedButton[] {
    if (!canRunHandler(notification)) {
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

/**
 * Whether two presentations show the same. The revision does not show.
 *
 * @param isProgressCompared whether the progress counts, see {@link isProgressFollowed}.
 */
export function isSamePresentation(
    a: Presentation,
    b: Presentation,
    isProgressCompared: boolean
) {
    return a.title === b.title && a.body === b.body && a.isPersistent === b.isPersistent
        && (!isProgressCompared
            || (a.progress === b.progress && a.progressLabel === b.progressLabel))
        && isSameIcon(a.icon, b.icon)
        && getButtonsDigest(a.buttons) === getButtonsDigest(b.buttons);
}

/** Whether two icons show the same glyph on the same disc. */
export function isSameIcon(a: PresentedIcon | undefined, b: PresentedIcon | undefined) {
    return a?.iconClass === b?.iconClass && a?.color === b?.color
        && a?.isNoteColor === b?.isNoteColor;
}

/**
 * Whether a change of the progress alone shows a system notification again. Windows, GNOME and KDE
 * show the banner of a notification that shows again, so there it keeps its first progress.
 */
export function isProgressFollowed(platform: NodeJS.Platform, env: NodeJS.ProcessEnv) {
    if (platform === "win32") {
        return false;
    }
    const desktops = (env.XDG_CURRENT_DESKTOP ?? "").toUpperCase().split(":");
    return platform !== "linux" || !(desktops.includes("GNOME") || desktops.includes("KDE"));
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
    { nativeId, isSilent, platform, picture }: NativeContext
): NotificationConstructorOptions {
    if (platform === "win32") {
        return {
            id: nativeId,
            toastXml: buildToastXml(presentation, nativeId, isSilent, picture?.fileUrl)
        };
    }

    const { title, body, buttons, progress, progressLabel } = presentation;
    const actions = buttons.map(({ caption }) => ({ type: "button" as const, text: caption }));
    const text = progress === undefined
        ? body
        : joinLines([ body, progressLabel, getProgressLine(progress) ]);
    return {
        id: nativeId, title, silent: isSilent,
        body: platform === "linux" ? escapeMarkup(text) : text,
        ...picture ? { icon: picture.image } : {},
        ...actions.length > 0 ? { actions } : {}
    };
}

/**
 * The XML of a Windows toast. A button names its place, the tag and the digest of the buttons in
 * its arguments. A persistent toast has the scenario `reminder`, which keeps it on screen, and the
 * system action _Close_ after the buttons while fewer than five show.
 *
 * @param iconUrl the `file:///` URL of the picture of the icon, which replaces the logo of the
 *        application.
 */
export function buildToastXml(
    { title, body, isPersistent, buttons, progress, progressLabel }: Presentation,
    nativeId: string,
    isSilent: boolean,
    iconUrl?: string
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
    const progressXml = progress === undefined ? "" : buildProgressXml(progress, progressLabel);
    const image = iconUrl === undefined ? "" : "<image placement=\"appLogoOverride\" "
        + `hint-crop="none" src="${escapeXml(iconUrl)}"/>`;
    const bodyXml = body ? `<text>${escapeXml(body)}</text>` : "";
    return `<toast launch="${escapeXml(`type=click&tag=${nativeId}`)}"${scenario}>`
        + `<visual><binding template="ToastGeneric">${image}`
        + `<text>${escapeXml(title)}</text>${bodyXml}${progressXml}`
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

/** The glyph on a disc in the color of its note. A sensitive notification has no note's color. */
function getIcon(
    notification: PresentedNotification,
    note: PresentedNote | null,
    iconClass: string
): PresentedIcon {
    if (note?.color && !isSensitive(notification, note)) {
        return { iconClass, color: note.color, isNoteColor: true };
    }
    const color = notification.attentionLevel === "high"
        ? ATTENTION_ICON_COLOR
        : NEUTRAL_ICON_COLOR;
    return { iconClass, color };
}

/** A progress from 0 to 1 in whole percent, or -1 for a negative one, which has no known end. */
function toPercentage(progress: number | undefined) {
    if (progress === undefined) {
        return undefined;
    }
    return progress < 0 ? -1 : Math.round(progress * 100);
}

/** The line of the progress in the text of a notification. */
function getProgressLine(progress: number) {
    return progress < 0
        ? t("notifications.system-in-progress")
        : t("notifications.system-progress", { percentage: progress });
}

/** The progress bar of a toast, with the label under it. Windows writes the percentage beside it. */
function buildProgressXml(progress: number, label: string | undefined) {
    const value = progress < 0 ? "indeterminate" : String(progress / 100);
    const status = escapeXml(label ?? t("notifications.system-in-progress"));
    return `<progress value="${value}" status="${status}"/>`;
}

/** The lines that have text, one under the other. */
function joinLines(lines: (string | undefined)[]) {
    return lines.filter(Boolean).join("\n");
}

/**
 * Escapes the body of a Linux notification: a server with the capability `body-markup` reads it as
 * markup, and Electron passes it as it is.
 */
function escapeMarkup(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
