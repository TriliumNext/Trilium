import type { TriliumNotification } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import {
    buildToastXml, escapeXml, isSamePresentation, type Presentation, presentNotification,
    presentSummary, presentTest, toNativeOptions
} from "./presentation.js";

/** Text of a notification that no system notification may show, public or private. */
const SECRETS = [ "Title of A", "Description of A", "Private title", "Private description",
    "Script caption", "Progress label", "Note title" ];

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

describe("presentation", () => {
    it("shows the title of the category and the hint, never the text of a notification", () => {
        const cases = [
            notification(),
            notification({ sensitive: true }),
            notification({ sensitive: true, title: "", description: undefined }),
            notification({ category: "reminder", handler: "trilium:reminders" })
        ];
        for (const shown of cases) {
            for (const platform of [ "win32", "linux" ] as const) {
                const options = toNativeOptions(presentNotification(shown),
                    { nativeId: "aaaaaaaaaaaa0000abcde.1", isSilent: true, platform });
                const text = JSON.stringify(options);
                for (const secret of SECRETS) {
                    expect(text).not.toContain(secret);
                }
            }
        }
        expect(presentNotification(notification({ category: "reminder" }))).toEqual({
            title: "Reminder", body: "Open Trilium to see the details.", isPersistent: false
        });
    });

    it("keeps a high notification and the summary on screen, and counts the reminders", () => {
        expect(presentNotification(notification({ attentionLevel: "high" })).isPersistent)
            .toBe(true);
        expect(presentSummary(1)).toEqual({
            title: "Reminder", body: "1 reminder is waiting", isPersistent: true
        });
        expect(presentSummary(3).body).toBe("3 reminders are waiting");
        expect(presentTest()).toEqual({
            title: "Test notification", body: "Trilium shows its alerts like this.",
            isPersistent: false
        });
    });

    it("compares the parts that show", () => {
        const a: Presentation = { title: "T", body: "B", isPersistent: false };
        expect(isSamePresentation(a, { ...a })).toBe(true);
        expect(isSamePresentation(a, { ...a, title: "U" })).toBe(false);
        expect(isSamePresentation(a, { ...a, body: "C" })).toBe(false);
        expect(isSamePresentation(a, { ...a, isPersistent: true })).toBe(false);
    });

    it("gives Linux the text, the ID and the sound, and no urgency for a high one", () => {
        const presentation: Presentation = { title: "T", body: "B", isPersistent: true };
        const context = { nativeId: "n.1", isSilent: false, platform: "linux" } as const;
        expect(toNativeOptions(presentation, context))
            .toEqual({ id: "n.1", title: "T", body: "B", silent: false });
    });

    it("gives Windows the XML of a toast, with the tag in the launch arguments", () => {
        const medium: Presentation = { title: "Reminder", body: "Open it.", isPersistent: false };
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

    it("escapes text for XML, and drops the characters that XML refuses", () => {
        expect(escapeXml("a & b < c > d \"e\" 'f'\u{1}g\u{D800}h\u{FFFF}\ti😀"))
            .toBe("a &amp; b &lt; c &gt; d &quot;e&quot; &apos;f&apos;gh\ti😀");
        expect(buildToastXml({ title: "<b>&", body: "x\u{0}y", isPersistent: false }, "t", false))
            .toContain("<text>&lt;b&gt;&amp;</text><text>xy</text>");
    });
});
