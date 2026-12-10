import { describe, expect, it } from "vitest";

import {
    getCategoryIcon, getEtapiTokenIdOfProducer, getNotificationState, getScriptSourceNoteId,
    isBuiltInNotificationProducer, isEtapiNotificationProducer, NOTIFICATION_CATEGORIES,
    NOTIFICATION_MARK_KINDS
} from "./notifications.js";

describe("getCategoryIcon", () => {
    it("gives the icon of each category, and the general one for an unknown category", () => {
        expect(NOTIFICATION_CATEGORIES.map(getCategoryIcon)).toEqual(
            [ "bx bx-bell", "bx bx-alarm", "bx bx-shield-quarter", "bx bx-download" ]);
        expect(getCategoryIcon("future" as never)).toBe("bx bx-bell");
    });
});

describe("getNotificationState", () => {
    it("gives the higher of the seen and read marks, whatever their order", () => {
        expect(getNotificationState([])).toBe("pending");
        expect(getNotificationState([ "sensitive" ])).toBe("pending");
        expect(getNotificationState([ "seen" ])).toBe("seen");
        expect(getNotificationState([ "seen", "sensitive" ])).toBe("seen");
        expect(getNotificationState([ "read" ])).toBe("read");
        expect(getNotificationState([ "seen", "read" ])).toBe("read");
        expect(getNotificationState([ "read", "seen" ])).toBe("read");
        expect(getNotificationState(new Set(NOTIFICATION_MARK_KINDS))).toBe("read");
    });
});

describe("getScriptSourceNoteId", () => {
    it("names the render note that runs the script, and else the start note", () => {
        const noteOf = (type: string, renderNoteIds: string[]) => ({
            noteId: "spec0render",
            type,
            getRelations: (name: string) => (name === "renderNote"
                ? renderNoteIds.map((value) => ({ value }))
                : [])
        });

        const rendering = noteOf("render", [ "spec0other", "spec0script" ]);
        expect(getScriptSourceNoteId("spec0script", null)).toBe("spec0script");
        expect(getScriptSourceNoteId("spec0script", rendering)).toBe("spec0render");
        // A render note that runs another script, and a note of another type with the relation.
        expect(getScriptSourceNoteId("spec0script", noteOf("render", [ "spec0other" ])))
            .toBe("spec0script");
        expect(getScriptSourceNoteId("spec0script", noteOf("text", [ "spec0script" ])))
            .toBe("spec0script");
    });
});

describe("isBuiltInNotificationProducer", () => {
    it("tells the producers of Trilium from the notes of scripts", () => {
        expect(isBuiltInNotificationProducer("trilium:keyring")).toBe(true);
        expect(isBuiltInNotificationProducer("aBcD1234EfGh")).toBe(false);
        expect(isBuiltInNotificationProducer("Trilium:keyring")).toBe(false);
        expect(isBuiltInNotificationProducer("my-trilium:keyring")).toBe(false);
    });
});

describe("the producers of ETAPI", () => {
    it("tell a token or a request without one, and give the ID of the token", () => {
        expect(isEtapiNotificationProducer("etapi")).toBe(true);
        expect(isEtapiNotificationProducer("etapi:aBcD1234EfGh")).toBe(true);
        for (const producer of [ "etapix", "script:x", "client", "trilium:etapi" ]) {
            expect(isEtapiNotificationProducer(producer), producer).toBe(false);
        }

        expect(getEtapiTokenIdOfProducer("etapi:aBcD1234EfGh")).toBe("aBcD1234EfGh");
        for (const producer of [ "etapi", "etapi:", "etapix", "script:x", "client" ]) {
            expect(getEtapiTokenIdOfProducer(producer), producer).toBeNull();
        }
    });
});
