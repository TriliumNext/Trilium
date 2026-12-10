import type { TriliumNotification } from "@triliumnext/commons";
import { withServerTexts } from "@triliumnext/core/src/test/translations.js";
import { describe, expect, it } from "vitest";

import {
    buildToastXml, escapeXml, getButtons, getButtonsDigest, isProgressFollowed,
    isSamePresentation, parseToastArguments, type Presentation, type PresentedButton,
    presentNotification, presentSummary, presentTest, toNativeOptions
} from "./presentation.js";

/** Text of a notification that no system notification may show, public or private. */
const SECRETS = [ "Title of A", "Description of A", "Private title", "Private description",
    "Script caption", "Progress label", "Note title" ];
const DIGEST = /^[0-9a-f]{16}$/;
const hasEveryHandler = () => true;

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
    it("shows the title of the category and the hint, never the text of a notification", () => {
        const cases = [
            notification(),
            notification({ sensitive: true }),
            notification({ sensitive: true, title: "", description: undefined }),
            notification({ category: "reminder", handler: "trilium:reminders" }),
            reminder({ sensitive: true })
        ];
        for (const shown of cases) {
            for (const platform of [ "win32", "linux" ] as const) {
                const options = toNativeOptions(presentNotification(shown, hasEveryHandler),
                    { nativeId: "aaaaaaaaaaaa0000abcde.1", isSilent: true, platform });
                const text = JSON.stringify(options);
                for (const secret of SECRETS) {
                    expect(text).not.toContain(secret);
                }
            }
        }
        expect(presentNotification(notification({ category: "reminder" }), hasEveryHandler))
            .toEqual({
                title: "Reminder", body: "Open Trilium to see the details.",
                isPersistent: false, buttons: [], progress: 50, revision: "r1"
            });
    });

    it("shows the progress in whole percent, and -1 for one without a known end", () => {
        const progressOf = (progress?: number) =>
            presentNotification(notification({ progress }), hasEveryHandler).progress;
        expect([ 0, 0.29, 0.454, 0.455, 1, -0.5, -1 ].map(progressOf))
            .toEqual([ 0, 29, 45, 46, 100, -1, -1 ]);
        expect(progressOf(undefined)).toBeUndefined();
    });

    it("keeps a high notification and the summary on screen, and counts the reminders", () => {
        expect(presentNotification(notification({ attentionLevel: "high" }), hasEveryHandler)
            .isPersistent).toBe(true);
        expect(presentSummary(1)).toEqual({
            title: "Reminder", body: "1 reminder is waiting", isPersistent: true, buttons: []
        });
        expect(presentSummary(3).body).toBe("3 reminders are waiting");
        expect(presentTest()).toEqual({
            title: "Test notification", body: "Trilium shows its alerts like this.",
            isPersistent: false, buttons: []
        });
    });

    it("gives buttons to a built-in handler that a window runs, never to a script", () => {
        const card = reminder();
        expect(presentNotification(card, (name) => name === "trilium:reminders").buttons)
            .toEqual([
                { index: 0, id: "snooze", caption: "Snooze" },
                { index: 1, id: "dismiss", caption: "Dismiss" }
            ]);
        expect(presentNotification(card, () => false).buttons).toEqual([]);
        expect(presentNotification(notification(), hasEveryHandler).buttons).toEqual([]);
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
        const a = presentation({ buttons: buttons(1), progress: 40, revision: "r1" });
        for (const isProgressCompared of [ true, false ]) {
            const isSame = (b: Presentation) => isSamePresentation(a, b, isProgressCompared);
            expect(isSame({ ...a, revision: "r2" })).toBe(true);
            expect(isSame({ ...a, title: "U" })).toBe(false);
            expect(isSame({ ...a, body: "C" })).toBe(false);
            expect(isSame({ ...a, isPersistent: true })).toBe(false);
            expect(isSame({ ...a, buttons: [] })).toBe(false);
            expect(isSame({ ...a, progress: 40 })).toBe(true);
            // Where the progress is not followed, a notification keeps its first progress.
            for (const progress of [ 41, -1, undefined ]) {
                expect(isSame({ ...a, progress })).toBe(!isProgressCompared);
            }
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
    });

    it("gives Linux the progress as a line of the text, never the label of the producer", () => {
        const context = { nativeId: "n.1", isSilent: true, platform: "linux" } as const;
        const bodyOf = (progress: number) =>
            toNativeOptions(presentation({ progress }), context).body;
        expect(bodyOf(45)).toBe("B\n45% complete");
        expect(bodyOf(0)).toBe("B\n0% complete");
        expect(bodyOf(-1)).toBe("B\nIn progress");
        const shown = presentNotification(notification({ progress: 0.2 }), hasEveryHandler);
        expect(toNativeOptions(shown, context).body)
            .toBe("Open Trilium to see the details.\n20% complete");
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
