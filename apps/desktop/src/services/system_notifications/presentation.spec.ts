import type { TriliumNotification } from "@triliumnext/commons";
import { NEUTRAL_ICON_COLOR } from "@triliumnext/commons/src/lib/notes.js";
import { withServerTexts } from "@triliumnext/core/src/test/translations.js";
import type { NativeImage } from "electron";
import { describe, expect, it } from "vitest";

import type { NotificationPicture } from "./icons.js";
import {
    ATTENTION_ICON_COLOR, buildToastXml, escapeXml, getBaseRendition, getButtons,
    getButtonsDigest, getCategoryIcons, isProgressFollowed, isSameIcon, isSamePresentation,
    isSensitive, parseToastArguments, type Presentation,
    type PresentedButton, type PresentedNote, presentNotification, presentSummary, presentTest,
    toNativeOptions
} from "./presentation.js";

/** The private text of a notification, which no system notification shows. */
const PRIVATE_TEXT = [ "Private title", "Private description" ];
const HINT = "Open Trilium to see the details.";
const DIGEST = /^[0-9a-f]{16}$/;
const hasEveryHandler = () => true;
const NOTE: PresentedNote = {
    icon: "tn-icon bx bx-star", color: "#2f855a", title: "Title of the note", isProtected: false
};
const PICTURE: NotificationPicture = {
    image: { isEmpty: () => false } as unknown as NativeImage,
    fileUrl: "file:///C:/Users/A&B/notification-icons/0123456789abcdef.png"
};

function notification(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    return {
        id: "a", notificationId: "aaaaaaaaaaaa0000abcde", raisedAt: "2026-12-10 10:00:00.000Z",
        revision: "r1", producer: "script:note1", type: "standard", category: "general",
        attentionLevel: "medium", state: "pending", title: "Title of A",
        description: "Description of A", protectedTitle: "Private title",
        protectedDescription: "Private description", progress: 0.5,
        progressLabel: "Progress label", handler: "my-handler",
        actions: [ { id: "go", caption: "Script caption" } ],
        noteId: "note1",
        ...overrides
    } as TriliumNotification;
}

/** A card of a reminder, whose built-in handler runs for it. */
function reminder(overrides: Partial<TriliumNotification> = {}) {
    return notification({
        id: "trilium:reminders:a", producer: "trilium:reminders", category: "reminder",
        handler: "trilium:reminders",
        actions: [ { id: "snooze", caption: "Snooze" }, { id: "dismiss", caption: "Dismiss" } ],
        ...overrides
    });
}

function presentation(overrides: Partial<Presentation> = {}): Presentation {
    return { title: "T", body: "B", isPersistent: false, buttons: [], ...overrides };
}

function buttons(count: number): PresentedButton[] {
    return Array.from({ length: count }, (_, index) =>
        ({ index, id: `a${index}`, caption: `Button ${index}` }));
}

describe("presentation", () => {
    it("shows the public text of a notification, and never its private text", () => {
        const cases = [
            notification(),
            notification({ sensitive: true }),
            notification({ sensitive: true, title: "", description: undefined }),
            reminder({ sensitive: true })
        ];
        for (const shown of cases) {
            for (const note of [ null, NOTE, { ...NOTE, isProtected: true } ]) {
                for (const platform of [ "win32", "linux" ] as const) {
                    const options = toNativeOptions(presentNotification(shown, hasEveryHandler,
                        note), { nativeId: "aaaaaaaaaaaa0000abcde.1", isSilent: true, platform });
                    const text = JSON.stringify(options);
                    for (const privateText of PRIVATE_TEXT) {
                        expect(text).not.toContain(privateText);
                    }
                }
            }
        }
        expect(presentNotification(notification({ category: "reminder" }), hasEveryHandler, null))
            .toEqual({
                title: "Title of A", body: "Description of A", isPersistent: false,
                buttons: [ { index: 0, id: "go", caption: "Script caption" } ], progress: 50,
                progressLabel: "Progress label", revision: "r1",
                icon: { iconClass: "bx bx-alarm", color: NEUTRAL_ICON_COLOR }, isSensitive: false
            });
    });

    it("adds the hint to a sensitive notification, and takes the title of a plain note", () => {
        const textOf = (shown: TriliumNotification, note: PresentedNote | null = null) => {
            const { title, body } = presentNotification(shown, hasEveryHandler, note);
            return { title, body };
        };
        expect(textOf(notification({ sensitive: true })))
            .toEqual({ title: "Title of A", body: `Description of A\n${HINT}` });
        expect(textOf(notification({ sensitive: true, title: "", description: undefined }), NOTE))
            .toEqual({ title: "Notification", body: HINT });
        expect(textOf(notification({ title: undefined, description: undefined }), NOTE))
            .toEqual({ title: "Title of the note", body: "" });
        expect(textOf(notification({ title: undefined }), { ...NOTE, isProtected: true }))
            .toEqual({ title: "Notification", body: "Description of A" });
        expect(textOf(notification({ title: undefined }), null).title).toBe("Notification");
    });

    it("gives the render hooks the public text, the glyph and the progress that show", () => {
        expect(getBaseRendition(notification({ progress: 0.504 }), NOTE)).toEqual({
            title: "Title of A", description: "Description of A", icon: "tn-icon bx bx-star",
            progress: 0.5, progressLabel: "Progress label"
        });
        const untitled = { title: undefined, description: undefined, progress: undefined };
        expect(getBaseRendition(notification(untitled), NOTE))
            .toEqual({ title: "Title of the note", icon: "tn-icon bx bx-star" });
        expect(getBaseRendition(notification({ ...untitled, icon: "bx bx-cog" }), null))
            .toEqual({ title: "Notification", icon: "bx bx-cog" });

        // The text and the icon of a protected note, and private text, stay out of it.
        const protectedNote = { ...NOTE, isProtected: true };
        expect(getBaseRendition(notification(untitled), protectedNote))
            .toEqual({ title: "Notification", icon: "bx bx-bell" });
        const sensitive = notification({ ...untitled, sensitive: true, icon: "bx bx-cog" });
        expect(getBaseRendition(sensitive, NOTE))
            .toEqual({ title: "Notification", icon: "bx bx-bell" });
        expect([ sensitive, notification() ].map((shown) => isSensitive(shown, NOTE)))
            .toEqual([ true, false ]);
        expect(isSensitive(notification(), protectedNote)).toBe(true);
        expect(isSensitive(notification(), null)).toBe(false);

        const progressOf = (progress: number) =>
            getBaseRendition(notification({ progress }), null).progress;
        expect([ 0, 0.201, 0.204, 0.29, 0.996, 1, -0.5 ].map(progressOf))
            .toEqual([ 0, 0.2, 0.2, 0.29, 1, 1, -1 ]);
    });

    it("shows a rendition in place of the base, with the stored buttons, disc and hint", () => {
        const card = reminder({ attentionLevel: "high" });
        const base = presentNotification(card, hasEveryHandler, NOTE);
        const rendered = presentNotification(card, hasEveryHandler, NOTE, {
            title: "T", description: "D", icon: "bx bx-cog", progress: 0.29, progressLabel: "L",
            titleClass: "is-late"
        });
        expect(rendered).toEqual({
            ...base, title: "T", body: "D", progress: 29, progressLabel: "L",
            icon: { iconClass: "bx bx-cog", color: "#2f855a", isNoteColor: true }
        });
        expect(rendered.buttons).toHaveLength(2);
        expect(getButtonsDigest(rendered.buttons)).toBe(getButtonsDigest(base.buttons));

        const cleared = presentNotification(card, hasEveryHandler, null,
            { title: "T", icon: "bx bx-cog", progressLabel: "L" });
        expect(cleared).toMatchObject({
            title: "T", body: "", icon: { iconClass: "bx bx-cog", color: ATTENTION_ICON_COLOR }
        });
        expect(cleared.progress).toBeUndefined();
        expect(cleared).not.toHaveProperty("progressLabel");
        expect(presentNotification(reminder({ sensitive: true }), hasEveryHandler, null,
            { title: "T", icon: "bx" }).body).toBe(HINT);
    });

    it("shows the progress in whole percent, and -1 for one without a known end", () => {
        const progressOf = (progress?: number) =>
            presentNotification(notification({ progress }), hasEveryHandler, null).progress;
        expect([ 0, 0.29, 0.454, 0.455, 1, -0.5, -1 ].map(progressOf))
            .toEqual([ 0, 29, 45, 46, 100, -1, -1 ]);
        expect(progressOf(undefined)).toBeUndefined();
        // The label of the progress shows only with a progress.
        for (const shown of [ notification({ progress: undefined }),
            notification({ progressLabel: "" }) ]) {
            expect(presentNotification(shown, hasEveryHandler, null))
                .not.toHaveProperty("progressLabel");
        }
    });

    it("keeps a high notification and the summary on screen, and counts the reminders", () => {
        expect(presentNotification(notification({ attentionLevel: "high" }), hasEveryHandler, null)
            .isPersistent).toBe(true);
        expect(presentSummary(1)).toEqual({
            title: "Reminder", body: "1 reminder is waiting", isPersistent: true, buttons: [],
            icon: { iconClass: "bx bx-alarm", color: NEUTRAL_ICON_COLOR }
        });
        expect(presentSummary(3).body).toBe("3 reminders are waiting");
        expect(presentTest()).toEqual({
            title: "Test notification", body: "Trilium shows its alerts like this.",
            isPersistent: false, buttons: []
        });
    });

    it("takes its own icon, its note's or its category's, on a disc in its note's color", () => {
        const iconOf = (shown: TriliumNotification, of: PresentedNote | null) =>
            presentNotification(shown, hasEveryHandler, of).icon;
        expect(iconOf(notification({ icon: "bx bx-cog" }), NOTE))
            .toEqual({ iconClass: "bx bx-cog", color: "#2f855a", isNoteColor: true });
        expect(iconOf(notification(), NOTE))
            .toEqual({ iconClass: "tn-icon bx bx-star", color: "#2f855a", isNoteColor: true });
        expect(iconOf(notification(), { ...NOTE, color: undefined }))
            .toEqual({ iconClass: "tn-icon bx bx-star", color: NEUTRAL_ICON_COLOR });
        expect(iconOf(notification({ category: "security" }), null))
            .toEqual({ iconClass: "bx bx-shield-quarter", color: NEUTRAL_ICON_COLOR });
        expect(iconOf(notification({ attentionLevel: "high" }), null))
            .toEqual({ iconClass: "bx bx-bell", color: ATTENTION_ICON_COLOR });
        expect(iconOf(notification({ attentionLevel: "high" }), NOTE)?.color).toBe("#2f855a");
    });

    it("shows the icon of the category for a sensitive notification and a protected note", () => {
        const shown = notification({ icon: "bx bx-cog", category: "reminder" });
        const cases: [ TriliumNotification, PresentedNote ][] = [
            [ { ...shown, sensitive: true }, NOTE ],
            [ shown, { ...NOTE, isProtected: true } ]
        ];
        for (const [ hidden, note ] of cases) {
            expect(presentNotification(hidden, hasEveryHandler, note)).toMatchObject({
                icon: { iconClass: "bx bx-alarm", color: NEUTRAL_ICON_COLOR }, isSensitive: true
            });
        }
        expect(presentNotification({ ...shown, sensitive: true, attentionLevel: "high" },
            hasEveryHandler, NOTE).icon)
            .toEqual({ iconClass: "bx bx-alarm", color: ATTENTION_ICON_COLOR });
        expect(presentNotification(shown, hasEveryHandler, NOTE).isSensitive).toBe(false);
    });

    it("gives the icons of the categories on the discs without a note's color", () => {
        expect(getCategoryIcons()).toEqual(
            [ "bx bx-bell", "bx bx-alarm", "bx bx-shield-quarter" ]
                .flatMap((iconClass) => [ NEUTRAL_ICON_COLOR, ATTENTION_ICON_COLOR ]
                    .map((color) => ({ iconClass, color }))));
    });

    it("gives buttons to a handler that a window runs, a built-in or a script's", () => {
        const card = reminder();
        expect(presentNotification(card, (name) => name === "trilium:reminders", null).buttons)
            .toEqual([
                { index: 0, id: "snooze", caption: "Snooze" },
                { index: 1, id: "dismiss", caption: "Dismiss" }
            ]);
        expect(presentNotification(card, () => false, null).buttons).toEqual([]);
        expect(presentNotification(notification(), (name) => name === "my-handler", null).buttons)
            .toEqual([ { index: 0, id: "go", caption: "Script caption" } ]);
        expect(presentNotification(notification(), (name) => name === "trilium:reminders", null)
            .buttons).toEqual([]);
        expect(getButtons(reminder({ handler: undefined }))).toEqual([]);
        // A built-in handler runs only for a notification of Trilium itself.
        expect(getButtons(reminder({ producer: "script:note1" }))).toEqual([]);
        expect(getButtons(reminder({ id: "a" }))).toEqual([]);
    });

    it("keeps the index of each action, and skips one without a caption or beyond five", () => {
        const actions = [ { id: "a", caption: "" }, { id: "b", caption: "B" },
            ...Array.from({ length: 5 }, (_, index) => ({ id: `c${index}`, caption: "C" })) ];
        expect(getButtons(reminder({ actions })).map(({ index }) => index))
            .toEqual([ 1, 2, 3, 4 ]);
        expect(getButtons(reminder({ actions: undefined }))).toEqual([]);
    });

    it("compares the parts that show, and not the revision", () => {
        const icon = { iconClass: "bx bx-star", color: "#2f855a" };
        const a = presentation({ buttons: buttons(1), progress: 40, revision: "r1", icon });
        for (const isProgressCompared of [ true, false ]) {
            const isSame = (b: Presentation) => isSamePresentation(a, b, isProgressCompared);
            expect(isSame({ ...a, revision: "r2" })).toBe(true);
            expect(isSame({ ...a, title: "U" })).toBe(false);
            expect(isSame({ ...a, body: "C" })).toBe(false);
            expect(isSame({ ...a, isPersistent: true })).toBe(false);
            expect(isSame({ ...a, buttons: [] })).toBe(false);
            expect(isSame({ ...a, icon: { ...icon } })).toBe(true);
            expect(isSame({ ...a, icon: { ...icon, iconClass: "bx bx-cog" } })).toBe(false);
            expect(isSame({ ...a, icon: { ...icon, color: "red" } })).toBe(false);
            expect(isSame({ ...a, icon: { ...icon, isNoteColor: true } })).toBe(false);
            expect(isSame({ ...a, icon: undefined })).toBe(false);
            expect(isSame({ ...a, isSensitive: true })).toBe(true);
            expect(isSameIcon(undefined, undefined)).toBe(true);
            expect(isSame({ ...a, progress: 40 })).toBe(true);
            // Where the progress is not followed, a notification keeps its first progress.
            for (const progress of [ 41, -1, undefined ]) {
                expect(isSame({ ...a, progress })).toBe(!isProgressCompared);
            }
            expect(isSame({ ...a, progressLabel: "L" })).toBe(!isProgressCompared);
        }
    });

    it("follows the progress except where a notification that shows again shows its banner", () => {
        expect(isProgressFollowed("win32", { XDG_CURRENT_DESKTOP: "XFCE" })).toBe(false);
        for (const desktop of [ "GNOME", "ubuntu:GNOME", "KDE", "kde" ]) {
            expect(isProgressFollowed("linux", { XDG_CURRENT_DESKTOP: desktop })).toBe(false);
        }
        for (const desktop of [ "XFCE", "X-Cinnamon", "GNOME-Flashback", "", undefined ]) {
            expect(isProgressFollowed("linux", { XDG_CURRENT_DESKTOP: desktop })).toBe(true);
        }
        expect(isProgressFollowed("darwin", { XDG_CURRENT_DESKTOP: "GNOME" })).toBe(true);
    });

    it("digests the index, the ID and the caption of each button", () => {
        const [ button ] = buttons(1);
        const digest = getButtonsDigest([ button ]);
        expect(digest).toMatch(DIGEST);
        expect(getButtonsDigest([ { ...button } ])).toBe(digest);
        for (const changed of [ { index: 1 }, { id: "x" }, { caption: "X" } ]) {
            expect(getButtonsDigest([ { ...button, ...changed } ])).not.toBe(digest);
        }
        expect(getButtonsDigest([])).not.toBe(digest);
    });

    it("gives Linux the text, the ID, the sound and the buttons", () => {
        const context = { nativeId: "n.1", isSilent: false, platform: "linux" } as const;
        expect(toNativeOptions(presentation({ isPersistent: true }), context))
            .toEqual({ id: "n.1", title: "T", body: "B", silent: false });
        expect(toNativeOptions(presentation({ buttons: buttons(2) }), context)).toEqual({
            id: "n.1", title: "T", body: "B", silent: false,
            actions: [ { type: "button", text: "Button 0" }, { type: "button", text: "Button 1" } ]
        });
        expect(toNativeOptions(presentation(), { ...context, picture: PICTURE })).toEqual(
            { id: "n.1", title: "T", body: "B", silent: false, icon: PICTURE.image });
        expect(toNativeOptions(presentation(), { ...context, picture: null }))
            .not.toHaveProperty("icon");
    });

    it("gives Linux the label and the progress as lines of the text", () => {
        const context = { nativeId: "n.1", isSilent: true, platform: "linux" } as const;
        const bodyOf = (progress: number) =>
            toNativeOptions(presentation({ progress }), context).body;
        expect(bodyOf(45)).toBe("B\n45% complete");
        expect(bodyOf(0)).toBe("B\n0% complete");
        expect(bodyOf(-1)).toBe("B\nIn progress");
        expect(toNativeOptions(presentation({ body: "", progress: -1 }), context).body)
            .toBe("In progress");
        const shown = presentNotification(notification({ progress: 0.2 }), hasEveryHandler, null);
        expect(toNativeOptions(shown, context).body)
            .toBe("Description of A\nProgress label\n20% complete");
    });

    it("escapes the markup of the text on Linux, where the server reads it", () => {
        const shown = presentation({ title: "<b>T</b> & co", body: "<a href=\"x\">B</a> & <i>",
            progress: 1, progressLabel: "<u>L</u>" });
        const optionsOn = (platform: NodeJS.Platform) =>
            toNativeOptions(shown, { nativeId: "n.1", isSilent: true, platform });
        expect(optionsOn("linux")).toMatchObject({
            title: "<b>T</b> & co",
            body: "&lt;a href=\"x\"&gt;B&lt;/a&gt; &amp; &lt;i&gt;\n&lt;u&gt;L&lt;/u&gt;\n1% complete"
        });
        expect(optionsOn("darwin").body).toBe("<a href=\"x\">B</a> & <i>\n<u>L</u>\n1% complete");
    });

    it("gives Windows the XML of a toast, with the tag in the launch arguments", () => {
        const medium = presentation({ title: "Reminder", body: "Open it." });
        expect(toNativeOptions(medium, { nativeId: "n.1", isSilent: true, platform: "win32" }))
            .toEqual({
                id: "n.1",
                toastXml: "<toast launch=\"type=click&amp;tag=n.1\">"
                    + "<visual><binding template=\"ToastGeneric\">"
                    + "<text>Reminder</text><text>Open it.</text>"
                    + "</binding></visual><audio silent=\"true\"/></toast>"
            });
        expect(buildToastXml({ ...medium, isPersistent: true }, "n.2", false)).toBe(
            "<toast launch=\"type=click&amp;tag=n.2\" scenario=\"reminder\">"
            + "<visual><binding template=\"ToastGeneric\">"
            + "<text>Reminder</text><text>Open it.</text></binding></visual>"
            + "<actions><action activationType=\"system\" arguments=\"dismiss\" content=\"Close\"/>"
            + "</actions></toast>");
        expect(buildToastXml(presentation({ body: "" }), "n.3", true))
            .toContain("<text>T</text></binding>");
    });

    it("gives a Windows toast the picture of the icon in place of the application's logo", () => {
        const context = { nativeId: "n.1", isSilent: true, platform: "win32" } as const;
        expect(toNativeOptions(presentation(), { ...context, picture: PICTURE }).toastXml)
            .toContain("<binding template=\"ToastGeneric\">"
                + "<image placement=\"appLogoOverride\" hint-crop=\"none\" src=\""
                + "file:///C:/Users/A&amp;B/notification-icons/0123456789abcdef.png\"/>"
                + "<text>T</text>");
        expect(toNativeOptions(presentation(), { ...context, picture: null }).toastXml)
            .not.toContain("<image");
        expect(toNativeOptions(presentation(), {
            ...context, picture: { image: PICTURE.image }
        }).toastXml).not.toContain("<image");
    });

    it("gives a Windows toast a progress bar, whose percentage Windows writes itself", () => {
        const progressOf = (progress: number) =>
            /<progress [^>]*\/>/.exec(buildToastXml(presentation({ progress }), "n.1", true))?.[0];
        expect(buildToastXml(presentation({ progress: 45 }), "n.1", true)).toContain(
            "<text>T</text><text>B</text><progress value=\"0.45\" status=\"In progress\"/>"
            + "</binding>");
        expect(progressOf(0)).toBe("<progress value=\"0\" status=\"In progress\"/>");
        expect(progressOf(100)).toBe("<progress value=\"1\" status=\"In progress\"/>");
        expect(progressOf(-1)).toBe("<progress value=\"indeterminate\" status=\"In progress\"/>");
        expect(buildToastXml(presentation(), "n.1", true)).not.toContain("<progress");
        expect(buildToastXml(presentation({ progress: 45, progressLabel: "3 & 7" }), "n.1", true))
            .toContain("<text>B</text><progress value=\"0.45\" status=\"3 &amp; 7\"/>");
    });

    it("writes each button with its place, the tag and the digest, and Close last", () => {
        const two = buttons(2);
        const digest = getButtonsDigest(two);
        const xml = buildToastXml(presentation({ isPersistent: true, buttons: two }), "n.3", true);
        expect(xml).toContain("<actions>"
            + "<action activationType=\"foreground\" content=\"Button 0\" "
            + `arguments="type=action&amp;action=0&amp;tag=n.3&amp;buttons=${digest}"/>`
            + "<action activationType=\"foreground\" content=\"Button 1\" "
            + `arguments="type=action&amp;action=1&amp;tag=n.3&amp;buttons=${digest}"/>`
            + "<action activationType=\"system\" arguments=\"dismiss\" content=\"Close\"/>"
            + "</actions>");

        const five = buildToastXml(presentation({ isPersistent: true, buttons: buttons(5) }),
            "n.4", true);
        expect(five.match(/<action /g)).toHaveLength(5);
        expect(five.match(/action=(\d)/g)).toEqual(
            [ "action=0", "action=1", "action=2", "action=3", "action=4" ]);
        expect(five).not.toContain("activationType=\"system\"");

        const medium = buildToastXml(presentation({ buttons: buttons(1) }), "n.5", true);
        expect(medium.match(/<action /g)).toHaveLength(1);
    });

    it("reads the arguments of its own toasts, and nothing else", () => {
        const digest = getButtonsDigest(buttons(2));
        expect(parseToastArguments("type=click&tag=aaaaaaaaaaaa0000abcde.2")).toEqual(
            { nativeId: "aaaaaaaaaaaa0000abcde.2", key: "aaaaaaaaaaaa0000abcde", position: null });
        expect(parseToastArguments(`type=action&action=4&tag=k.10&buttons=${digest}`))
            .toEqual({ nativeId: "k.10", key: "k", position: 4, digest });
        for (const args of [ "", "dismiss", "type=click", "type=click&tag=k",
            "type=click&tag=.1", "type=click&tag=a b.1", "type=other&tag=k.1",
            `type=action&action=5&tag=k.1&buttons=${digest}`,
            `type=action&action=-1&tag=k.1&buttons=${digest}`,
            `type=action&tag=k.1&buttons=${digest}`, "type=action&action=0&tag=k.1",
            "type=action&action=0&tag=k.1&buttons=XYZ" ]) {
            expect(parseToastArguments(args)).toBeNull();
        }
    });

    it("escapes text for XML, and drops the characters that XML refuses", () => {
        expect(escapeXml("a & b < c > d \"e\" 'f'\u{1}g\u{D800}h\u{FFFF}\ti😀"))
            .toBe("a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;gh\ti😀");
        expect(buildToastXml(presentation({ title: "<b>&", body: "x\u{0}y" }), "t", false))
            .toContain("<text>&lt;b&gt;&amp;</text><text>xy</text>");
        const translated = buildToastXml(presentation({ buttons: [
            { index: 0, id: "a", caption: "Snooze & \"stop\" <now>\u{1}" } ] }), "t.1", false);
        expect(translated).toContain(
            "content=\"Snooze &amp; &quot;stop&quot; &lt;now&gt;\"");
    });

    it("escapes the translated status of a progress bar", async () => {
        const xml = await withServerTexts(
            { "notifications.system-in-progress": "Busy & \"<now>\"\u{1}" },
            () => buildToastXml(presentation({ progress: -1 }), "t.1", false));
        expect(xml).toContain("status=\"Busy &amp; &quot;&lt;now&gt;&quot;\"");
    });
});
