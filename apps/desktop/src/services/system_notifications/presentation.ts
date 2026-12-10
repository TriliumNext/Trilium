/**
 * @module
 *
 * What a system notification shows, and the options of `electron.Notification` that show it. A
 * system notification shows no text of a notification: the title of its category with a hint, or
 * the number of the reminders that wait.
 */
import type { NotificationCategory, TriliumNotification } from "@triliumnext/commons";
import type { NotificationConstructorOptions } from "electron";
import { t } from "i18next";

/** What one system notification shows. */
export interface Presentation {
    title: string;
    body: string;
    /** Whether it stays on screen where the system allows it. */
    isPersistent: boolean;
}

/** How a presentation shows on this device. */
export interface NativeContext {
    /** The ID of the system notification: the tag of a toast on Windows. */
    nativeId: string;
    /** Whether the system plays no sound. */
    isSilent: boolean;
    platform: NodeJS.Platform;
}

/** The characters that XML 1.0 does not allow, also when escaped. */
const INVALID_XML = /[\u{0}-\u{8}\u{B}\u{C}\u{E}-\u{1F}\u{D800}-\u{DFFF}\u{FFFE}\u{FFFF}]/gu;

/** A stored notification: the title of its category and a hint. A `high` one stays on screen. */
export function presentNotification(
    notification: Pick<TriliumNotification, "category" | "attentionLevel">
): Presentation {
    return {
        title: getCategoryTitle(notification.category),
        body: t("notifications.system-hint"),
        isPersistent: notification.attentionLevel === "high"
    };
}

/** The summary of the reminders that wait. It stays on screen, as its toast does. */
export function presentSummary(count: number): Presentation {
    return {
        title: getCategoryTitle("reminder"),
        body: t("notifications.system-summary", { count }),
        isPersistent: true
    };
}

/** The test notification of the settings. */
export function presentTest(): Presentation {
    return {
        title: t("notifications.system-test-title"),
        body: t("notifications.system-test-description"),
        isPersistent: false
    };
}

export function isSamePresentation(a: Presentation, b: Presentation) {
    return a.title === b.title && a.body === b.body && a.isPersistent === b.isPersistent;
}

/** The options of `electron.Notification` for a presentation. Windows gets the XML of a toast. */
export function toNativeOptions(
    presentation: Presentation,
    { nativeId, isSilent, platform }: NativeContext
): NotificationConstructorOptions {
    if (platform === "win32") {
        return { id: nativeId, toastXml: buildToastXml(presentation, nativeId, isSilent) };
    }
    return { id: nativeId, title: presentation.title, body: presentation.body, silent: isSilent };
}

/**
 * The XML of a Windows toast. A persistent toast has the scenario `reminder`, which keeps it on
 * screen, and the system action _Close_, as Electron writes it for `timeoutType: "never"`.
 */
export function buildToastXml(
    { title, body, isPersistent }: Presentation,
    nativeId: string,
    isSilent: boolean
) {
    const scenario = isPersistent ? " scenario=\"reminder\"" : "";
    const actions = isPersistent
        ? "<actions><action activationType=\"system\" arguments=\"dismiss\" "
            + `content="${escapeXml(t("notifications.system-close"))}"/></actions>`
        : "";
    const audio = isSilent ? "<audio silent=\"true\"/>" : "";
    return `<toast launch="${escapeXml(`type=click&tag=${nativeId}`)}"${scenario}>`
        + "<visual><binding template=\"ToastGeneric\">"
        + `<text>${escapeXml(title)}</text><text>${escapeXml(body)}</text>`
        + `</binding></visual>${actions}${audio}</toast>`;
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
