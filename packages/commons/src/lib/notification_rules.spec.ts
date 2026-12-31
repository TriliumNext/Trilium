import { describe, expect, it } from "vitest";

import {
    type CheckedTransientInput, checkTransientInput, compactContent, copyAction, formatTimeKey,
    type HeldTransientNotification, isActionList, isIcon, isLineText, isNoteId, isPathSafeId,
    isProgress, isReservedName, isText, isToken, makeTextPrivate, matchesNotificationFilter,
    MAX_ACTIONS, readTransientScope, splitTransientText, toPrivateText, toTransientView,
    TRANSIENT_NOTIFICATION_CHECKS, TransientNotificationSetters
} from "./notification_rules.js";
import {
    TRANSIENT_NOTIFICATION_MAX_BYTES, type TransientNotificationInput
} from "./notifications.js";

const BELL = String.fromCharCode(7);
/** A control character of the C1 block, which no text takes. */
const NEXT_LINE = String.fromCharCode(0x85);
/** A letter that takes two bytes in UTF-8. */
const E_ACUTE = String.fromCharCode(0xE9);

describe("the checks of fields", () => {
    it("take the charset and the length of each field, and nothing that is no text", () => {
        expect([ "a", "spec:a_b.c-1", "a".repeat(100) ].every(isToken)).toBe(true);
        expect([ "", "a b", "a/b", "a".repeat(101), 5, null ].some(isToken)).toBe(false);

        expect([ "abcd", "_hidden", "abcDEF012345" ].every(isNoteId)).toBe(true);
        expect([ "abc", "ab cd", "ab-cd", 1234, undefined ].some(isNoteId)).toBe(false);

        expect([ "bx", "bx bx-bell", "tn_icon" ].every(isIcon)).toBe(true);
        expect([ "", "bx\"", "bx<b>", "a".repeat(101), 7 ].some(isIcon)).toBe(false);

        expect([ "", "Title", `Caf${E_ACUTE}` ].every(isLineText)).toBe(true);
        expect([ "a\nb", "a\tb", `a${BELL}b`, `a${NEXT_LINE}b`, 5 ].some(isLineText)).toBe(false);

        expect([ "", "One line", "Two\nlines" ].every(isText)).toBe(true);
        expect([ "a\tb", "a\rb", `a${BELL}b`, `a${NEXT_LINE}b`, 5 ].some(isText)).toBe(false);

        expect([ 0, 0.5, 1, -1 ].every(isProgress)).toBe(true);
        expect([ 1.5, NaN, Infinity, "0.5", null ].some(isProgress)).toBe(false);
    });

    it("take at most five actions, each with an ID, a caption and an optional icon", () => {
        const action = { id: "done", caption: "Done" };
        expect(isActionList([])).toBe(true);
        const withIcon = { ...action, icon: "bx bx-check" };
        expect(isActionList([ action, withIcon, { id: "x", caption: "" } ])).toBe(true);
        expect(isActionList(Array(MAX_ACTIONS).fill(action))).toBe(true);
        for (const actions of [
            Array(MAX_ACTIONS + 1).fill(action), action, "done", [ "done" ], [ null ],
            [ { caption: "No ID" } ], [ { id: "a b", caption: "A" } ], [ { id: "a" } ],
            [ { id: "a", caption: "a\nb" } ], [ { ...action, icon: "" } ]
        ]) {
            expect(isActionList(actions), JSON.stringify(actions)).toBe(false);
        }
    });

    it("tell the names that only built-in producers use", () => {
        expect(isReservedName("trilium:keyring")).toBe(true);
        expect([ "spec:trilium:x", "Trilium:x", "", undefined, null ].some(isReservedName))
            .toBe(false);
    });

    it("take an ID that a path carries as it is, which neither . nor .. is", () => {
        for (const id of [ "...", ".a", "a.", "a", "spec:a_b.c-1", "a".repeat(100) ]) {
            expect(isPathSafeId(id), id).toBe(true);
        }
        for (const id of [ ".", "..", "a b", "", "a".repeat(101), 5, null ]) {
            expect(isPathSafeId(id), String(id)).toBe(false);
        }
    });
});

describe("matchesNotificationFilter", () => {
    it("matches each field that the filter gives, and everything for an empty filter", () => {
        const notification = { tag: "spec:tag", category: "reminder", state: "seen" } as const;
        expect(matchesNotificationFilter(notification, {})).toBe(true);
        expect(matchesNotificationFilter(notification, { tag: "spec:tag" })).toBe(true);
        expect(matchesNotificationFilter(notification, { tag: "spec:other" })).toBe(false);
        expect(matchesNotificationFilter(notification, { category: "reminder" })).toBe(true);
        expect(matchesNotificationFilter(notification, { category: "general" })).toBe(false);
        expect(matchesNotificationFilter(notification, { state: "seen" })).toBe(true);
        expect(matchesNotificationFilter(notification, { state: "pending" })).toBe(false);
        expect(matchesNotificationFilter(notification,
            { tag: "spec:tag", category: "reminder", state: "seen" })).toBe(true);
        expect(matchesNotificationFilter(notification,
            { tag: "spec:tag", category: "reminder", state: "read" })).toBe(false);
        expect(matchesNotificationFilter({ category: "general", state: "pending" },
            { tag: "spec:tag" })).toBe(false);
    });
});

describe("the content of a notification", () => {
    it("drops absent and empty fields, and copies an action without other fields", () => {
        expect(compactContent({ v: 1, title: "", description: undefined, icon: "bx bx-bell" }))
            .toEqual({ v: 1, icon: "bx bx-bell" });
        expect(compactContent({ v: 1, progress: 0, actions: [] }))
            .toEqual({ v: 1, progress: 0, actions: [] });

        const withIcon = { id: "a", caption: "A", icon: "bx bx-x", extra: 1 };
        expect(copyAction(withIcon)).toEqual({ id: "a", caption: "A", icon: "bx bx-x" });
        expect(Object.keys(copyAction({ id: "b", caption: "B" }))).toEqual([ "id", "caption" ]);
    });

    it("makes a private text of the fields that have text", () => {
        expect(toPrivateText(undefined, undefined)).toBeNull();
        expect(toPrivateText("", "")).toBeNull();
        expect(toPrivateText("Title", "")).toEqual({ title: "Title" });
        expect(toPrivateText(undefined, "Description")).toEqual({ description: "Description" });
        expect(toPrivateText("Title", "Description"))
            .toEqual({ title: "Title", description: "Description" });
    });

    it("takes out the title, the description, the progress label and the captions", () => {
        expect(makeTextPrivate({
            v: 1, title: "Title", description: "Description", icon: "bx bx-bell",
            link: "#root/abcd1234?searchTerms=private", progress: 0.5, progressLabel: "Half",
            actions: [
                { id: "a", caption: "Caption", icon: "bx bx-x" }, { id: "b", caption: "B" }
            ],
            handler: "spec:handler"
        })).toEqual({
            content: {
                v: 1, icon: "bx bx-bell", progress: 0.5, handler: "spec:handler",
                link: "#root/abcd1234",
                actions: [ { id: "a", caption: "", icon: "bx bx-x" }, { id: "b", caption: "" } ]
            },
            text: { title: "Title", description: "Description" }
        });
        // A link without parameters stays whole.
        expect(makeTextPrivate({ v: 1, title: "Title", link: "#root/abcd1234" })).toEqual({
            content: { v: 1, link: "#root/abcd1234" }, text: { title: "Title" }
        });
        expect(makeTextPrivate({ v: 1 })).toEqual({ content: { v: 1 }, text: {} });
    });
});

describe("checkTransientInput", () => {
    it("gives the content without empty text, the note and the private text", () => {
        expect(checkTransientInput({
            title: "Import", description: "", progress: 0.5, progressLabel: "Half",
            icon: "bx bx-import", handler: "spec:handler", sensitive: false, other: 1,
            actions: [ { id: "stop", caption: "Stop", icon: "bx bx-x", extra: 1 } ]
        }, false)).toEqual({
            noteId: null,
            content: {
                v: 1, title: "Import", progress: 0.5, progressLabel: "Half", icon: "bx bx-import",
                handler: "spec:handler",
                actions: [ { id: "stop", caption: "Stop", icon: "bx bx-x" } ]
            },
            privateText: null,
            isNamedSensitive: false
        });
        // A note, a private text or the sensitive flag stands in for the title.
        expect(checkTransientInput({ noteId: "abcd1234" }, false)).toEqual({
            noteId: "abcd1234", content: { v: 1 }, privateText: null, isNamedSensitive: false
        });
        expect(checkTransientInput({ protectedTitle: "Bank", protectedDescription: "" }, false))
            .toEqual({
                noteId: null, content: { v: 1 }, privateText: { title: "Bank" },
                isNamedSensitive: true
            });
        expect(checkTransientInput({ sensitive: true }, false))
            .toMatchObject({ privateText: null, isNamedSensitive: true });
    });

    it.each([
        [ "no object", null ],
        [ "a text", "Import" ],
        [ "a list", [ { title: "Import" } ] ],
        [ "no title, note, private text or sensitive flag", {} ],
        [ "an empty title alone", { title: "", sensitive: false } ],
        [ "a line feed in a title", { title: "a\nb" } ],
        [ "a bell in a description", { title: "t", description: `a${BELL}b` } ],
        [ "a line feed in a private title", { protectedTitle: "a\nb" } ],
        [ "a tab in a private description", { title: "t", protectedDescription: "a\tb" } ],
        [ "an empty icon", { title: "t", icon: "" } ],
        [ "a note ID with a space", { noteId: "ab cd" } ],
        [ "a progress over 1", { title: "t", progress: 1.5 } ],
        [ "a progress that is no number", { title: "t", progress: NaN } ],
        [ "a line feed in a progress label", { title: "t", progressLabel: "a\nb" } ],
        [ "six actions", { title: "t", actions: Array(6).fill({ id: "a", caption: "A" }) } ],
        [ "a handler with a space", { title: "t", handler: "a b" } ],
        [ "a sensitive flag that is no boolean", { title: "t", sensitive: "yes" } ]
    ])("refuses %s as invalid input", (_label, input) => {
        expect(checkTransientInput(input, false)).toBe("invalid-input");
    });

    it("keeps the handlers of built-in features for built-in producers", () => {
        const input = { title: "Sync", handler: "trilium:sync" };
        expect(checkTransientInput(input, false)).toBe("reserved-name");
        expect(checkTransientInput(input, true)).toMatchObject({
            content: { v: 1, title: "Sync", handler: "trilium:sync" }
        });
    });

    it("takes 2 KiB at most, counted in bytes of UTF-8", () => {
        const overhead = JSON.stringify({
            content: { v: 1, title: "T", description: "" }, privateText: null
        }).length;
        const room = TRANSIENT_NOTIFICATION_MAX_BYTES - overhead;
        const withDescription = (description: string) =>
            checkTransientInput({ title: "T", description }, false);

        expect(withDescription("d".repeat(room))).toMatchObject({ noteId: null });
        expect(withDescription("d".repeat(room + 1))).toBe("too-large");
        const half = Math.floor(room / 2);
        expect(withDescription(E_ACUTE.repeat(half))).toMatchObject({ noteId: null });
        expect(withDescription(E_ACUTE.repeat(half + 1))).toBe("too-large");
    });

    it("checks each field by the table of transient checks", () => {
        /** A value that the check of each field takes, and one that it refuses. */
        const samples: Record<keyof TransientNotificationInput, [ unknown, unknown ]> = {
            title: [ "Title", "a\nb" ],
            description: [ "a\nb", "a\tb" ],
            protectedTitle: [ "Title", "a\nb" ],
            protectedDescription: [ "a\nb", "a\tb" ],
            icon: [ "bx bx-bell", "bx\"" ],
            noteId: [ "abcd1234", "ab cd" ],
            progress: [ 0.5, 1.5 ],
            progressLabel: [ "Half", "a\nb" ],
            actions: [ [ { id: "a", caption: "A" } ], [ { caption: "A" } ] ],
            handler: [ "spec:handler", "a b" ],
            sensitive: [ true, "yes" ]
        };
        for (const [ field, [ good, bad ] ] of Object.entries(samples)) {
            const check = TRANSIENT_NOTIFICATION_CHECKS[field as keyof TransientNotificationInput];
            expect(check(good), field).toBe(true);
            expect(check(bad), field).toBe(false);
            expect(checkTransientInput({ title: "t", [field]: bad }, false), field)
                .toBe("invalid-input");
        }
        expect(Object.keys(TRANSIENT_NOTIFICATION_CHECKS).sort())
            .toEqual(Object.keys(samples).sort());
    });
});

describe("what a holder keeps and shows of a transient notification", () => {
    const checked: CheckedTransientInput = {
        noteId: null,
        content: {
            v: 1, title: "Bank", description: "Statement", progress: 0.5, progressLabel: "Half",
            handler: "spec:handler", actions: [ { id: "stop", caption: "Stop" } ]
        },
        privateText: null,
        isNamedSensitive: false
    };
    const held: HeldTransientNotification = {
        id: "spec-a", producer: "script:spec0script", createdAt: "2026-12-01 10:00:00.000Z",
        noteId: null, content: checked.content, privateText: {}, isSensitive: false
    };

    it("keeps the root text public unless a sensitive one comes without private text", () => {
        expect(splitTransientText(checked, false))
            .toEqual({ content: checked.content, privateText: {} });
        expect(splitTransientText(checked, true)).toEqual({
            content: {
                v: 1, progress: 0.5, handler: "spec:handler",
                actions: [ { id: "stop", caption: "" } ]
            },
            privateText: { title: "Bank", description: "Statement" }
        });

        const withPrivateText = { ...checked, privateText: { title: "Secret" } };
        expect(splitTransientText(withPrivateText, true))
            .toEqual({ content: checked.content, privateText: { title: "Secret" } });
    });

    it("shows a plain one with its content, and its note when it has one", () => {
        const { v: _version, ...fields } = checked.content;
        expect(toTransientView(held, true)).toEqual({
            id: "spec-a", type: "transient", producer: "script:spec0script",
            createdAt: "2026-12-01 10:00:00.000Z", ...fields
        });
        expect(toTransientView({ ...held, noteId: "abcd1234" }, false))
            .toMatchObject({ noteId: "abcd1234", title: "Bank" });
        expect(toTransientView({ ...held, privateText: { title: "Unused" } }, true))
            .not.toHaveProperty("protectedTitle");
    });

    it("shows the private text of a sensitive one only in a protected session", () => {
        const sensitive: HeldTransientNotification = {
            ...held, ...splitTransientText(checked, true), isSensitive: true
        };
        const closed = toTransientView(sensitive, false);
        expect(closed).toEqual({
            id: "spec-a", type: "transient", producer: "script:spec0script",
            createdAt: "2026-12-01 10:00:00.000Z", progress: 0.5, handler: "spec:handler",
            actions: [ { id: "stop", caption: "" } ], sensitive: true
        });
        expect(JSON.stringify(closed)).not.toMatch(/Bank|Statement|Half|Stop/);

        expect(toTransientView(sensitive, true)).toEqual({
            ...closed, protectedTitle: "Bank", protectedDescription: "Statement"
        });
        const titleOnly = toTransientView({ ...sensitive, privateText: { title: "Bank" } }, true);
        expect(titleOnly).toEqual({ ...closed, protectedTitle: "Bank" });
        expect(toTransientView({ ...sensitive, privateText: { description: "Only" } }, true))
            .toEqual({ ...closed, protectedDescription: "Only" });
    });
});

describe("readTransientScope", () => {
    it("gives the scope of the options, shared by default, and null for anything else", () => {
        expect(readTransientScope(undefined)).toBe("shared");
        expect(readTransientScope({})).toBe("shared");
        expect(readTransientScope({ scope: undefined })).toBe("shared");
        expect(readTransientScope({ scope: "shared" })).toBe("shared");
        expect(readTransientScope({ scope: "window", other: 1 })).toBe("window");
        for (const options of [ null, "window", [ "window" ], { scope: "tab" }, { scope: null },
            { scope: 1 } ]) {
            expect(readTransientScope(options), JSON.stringify(options)).toBeNull();
        }
    });
});

describe("the key of a time", () => {
    it("has nine digits of base 36, and sorts as the time does", () => {
        expect(formatTimeKey(35)).toBe("00000000z");
        const time = Date.UTC(2026, 11, 14, 7);
        expect(parseInt(formatTimeKey(time), 36)).toBe(time);
        expect(formatTimeKey(time) < formatTimeKey(time + 1)).toBe(true);
    });
});

describe("TransientNotificationSetters", () => {
    it("passes the field of each setter to change()", () => {
        const patches: TransientNotificationInput[] = [];
        const handle = new class extends TransientNotificationSetters {
            protected change(patch: TransientNotificationInput) {
                patches.push(patch);
            }
        }();
        const actions = [ { id: "stop", caption: "Stop" } ];

        handle.setTitle("Title");
        handle.setDescription("Text");
        handle.setProtectedTitle("Secret title");
        handle.setProtectedDescription("Secret text");
        handle.setIcon("bx bx-bell");
        handle.setProgress(0.5);
        handle.setProgressLabel("Half");
        handle.setActions(actions);
        expect(patches).toEqual([
            { title: "Title" }, { description: "Text" }, { protectedTitle: "Secret title" },
            { protectedDescription: "Secret text" }, { icon: "bx bx-bell" }, { progress: 0.5 },
            { progressLabel: "Half" }, { actions }
        ]);
    });
});
