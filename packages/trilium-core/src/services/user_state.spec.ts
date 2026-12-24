import type { EntityChange } from "@triliumnext/commons";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { hasMembers, invalidateNoteVisibility } from "../becca/note_visibility.js";
import { CoreApiTester } from "../test/api_tester.js";
import * as cls from "./context.js";
import { filterEntityChanges } from "./frontend_update_filter.js";
import keyboardActions from "./keyboard_actions.js";
import noteService from "./notes.js";
import optionService from "./options.js";
import { getDefaultOptionValue } from "./options_init.js";
import { getSql } from "./sql/index.js";
import userHomes from "./user_homes.js";
import userService from "./user_service.js";
import ws from "./ws.js";

/** Standalone has no users, so nothing is kept per user there. */
const isBrowserRuntime = typeof self !== "undefined";

let api: CoreApiTester;
let adminId: string;
let otherAdminId: string;
let memberId: string;
let memberHome: string;

describe.skipIf(isBrowserRuntime)("state of each user", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
        cls.initAsSystem(() => {
            const suffix = Date.now();
            adminId = userService.getAdminUserId();
            otherAdminId = userService.createUser(`state-admin-${suffix}`, null, true);
            memberId = userService.createUser(`state-member-${suffix}`, null, false);
            memberHome = userHomes.ensureUserNotes(memberId, "state-member").noteId;
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        invalidateNoteVisibility();
    });

    it("keeps the preferences of a user apart from those of the instance", () => {
        const shared = asUser(adminId, () => optionService.getOption("treeFontSize"));
        expect(asUser(memberId, () => optionService.getOption("treeFontSize"))).toBe(shared);

        for (const [ userId, value ] of [ [ memberId, "141" ], [ otherAdminId, "142" ] ] as const) {
            asUser(userId, () => optionService.setOption("treeFontSize", value));
            expect(asUser(userId, () => optionService.getOption("treeFontSize"))).toBe(value);
            expect(asUser(userId, () => optionService.getOptionMap().treeFontSize)).toBe(value);
        }
        expect(asUser(adminId, () => optionService.getOption("treeFontSize"))).toBe(shared);

        // What was stored for an option that is the server's now does not count.
        getSql().execute("INSERT INTO user_options (userId, name, value, utcDateModified) VALUES (?, 'locale', 'xx', '')", [ memberId ]);
        expect(asUser(memberId, () => optionService.getOptionMap().locale)).not.toBe("xx");
        expect(cls.initAsSystem(() => optionService.getOption("treeFontSize"))).toBe(shared);

        asUser(adminId, () => optionService.setOption("treeFontSize", "143"));
        expect(getSql().getValue("SELECT value FROM options WHERE name = 'treeFontSize'")).toBe("143");
        expect(asUser(memberId, () => optionService.getOption("treeFontSize"))).toBe("141");
    });

    it("does not hand the personal state of the primary admin to others", () => {
        asUser(adminId, () => {
            optionService.setOption("openNoteContexts", JSON.stringify([ { notePath: "root/adminOnly", active: true } ]));
            optionService.setOption("pdfSignatures", "{\"mine\":1}");
            optionService.setOption("hoistedNoteId", "adminOnly");
        });

        for (const userId of [ memberId, otherAdminId ]) {
            expect(asUser(userId, () => optionService.getOption("openNoteContexts"))).not.toContain("adminOnly");
            expect(asUser(userId, () => optionService.getOptionMap().pdfSignatures)).toBe("{}");
            expect(asUser(userId, () => optionService.getOption("hoistedNoteId"))).toBe("root");
        }
        asUser(adminId, () => optionService.setOption("hoistedNoteId", "root"));
        // Worked out from the other options, so there is no fixed one.
        expect(getDefaultOptionValue("aiEnabled")).toBeUndefined();
    });

    it("applies the keyboard shortcuts of a user to that user alone", () => {
        const getShortcuts = (userId: string) => asUser(userId, () => keyboardActions.getKeyboardActions())
            .flatMap((action) => ("actionName" in action && action.actionName === "jumpToNote"
                ? action.effectiveShortcuts ?? [] : []));
        const shared = getShortcuts(adminId);

        asUser(memberId, () => optionService.setOption("keyboardShortcutsJumpToNote", "[\"Ctrl+Alt+9\"]"));
        expect(getShortcuts(memberId)).toEqual([ "Ctrl+Alt+9" ]);
        expect(getShortcuts(adminId)).toEqual(shared);
    });

    it("sends a changed preference only to the clients it applies to", () => {
        const send = vi.spyOn(ws, "sendMessageToUser").mockImplementation(() => {});
        asUser(memberId, () => optionService.setOption("detailFontSize", "151"));
        expect(send.mock.calls.map(([ userId, message ]) => [ userId, message ])).toEqual([
            [ memberId, { type: "user-options", options: { detailFontSize: "151" } } ]
        ]);

        const change = {
            id: 1, entityName: "options", entityId: "detailFontSize", hash: "h", isErased: false, isSynced: true,
            entity: { name: "detailFontSize", value: "152" }
        } as unknown as EntityChange;
        const receive = (userId: string) => asUser(userId, () => filterEntityChanges([ change ])[0]);
        expect(receive(memberId).entity).toMatchObject({ value: "151" });
        expect(receive(otherAdminId).entity).toMatchObject({ value: asUser(otherAdminId, () => optionService.getOption("detailFontSize")) });
        expect(receive(adminId)).toBe(change);
    });

    it("takes only known shortcuts with a valid value from a member", async () => {
        const put = async (name: string, value: string) =>
            (await api.put("/api/options", { body: { [name]: value }, ...as(memberId) })).status;

        expect(await put("keyboardShortcutsJumpToNote", "[\"Ctrl+Alt+8\"]")).toBe(204);
        expect(await put("keyboardShortcutsJumpToNote", "not json")).toBe(400);
        expect(await put("keyboardShortcutsJumpToNote", "[1]")).toBe(400);
        expect(await put("keyboardShortcutsMadeUp", "[]")).toBe(400);
    });

    it("remembers the visited notes of each user apart", async () => {
        const shared = cls.initAsSystem(() => {
            const note = noteService.createNewNote({ parentNoteId: memberHome, ownerId: memberId, title: "visited", content: "", type: "text" }).note;
            return note.noteId;
        });
        const visit = (userId: string) => api.post("/api/recent-notes", { body: { noteId: shared, notePath: `root/${userId}/${shared}` }, ...as(userId) });
        const getRecent = async (userId: string) =>
            (await api.get<{ notePath: string }[]>("/api/autocomplete?query=&activeNoteId=none", as(userId))).body
                .map(({ notePath }) => notePath).filter((path) => path?.endsWith(shared));

        await visit(memberId);
        expect(await getRecent(memberId)).toEqual([ `root/${memberId}/${shared}` ]);
        expect(await getRecent(adminId)).toEqual([]);
        await visit(adminId);
        expect(await getRecent(memberId)).toEqual([ `root/${memberId}/${shared}` ]);
        expect(await getRecent(adminId)).toEqual([ `root/${adminId}/${shared}` ]);
    });

    it("sends the backup folder to admins only", async () => {
        const read = async (userId: string) => (await api.get<Record<string, string>>("/api/options", as(userId))).body;
        expect(await read(adminId)).toHaveProperty("customDbBackupDir");
        expect(await read(memberId)).not.toHaveProperty("customDbBackupDir");
    });

    it("does not take a failing query for an instance without members", () => {
        expect(hasMembers()).toBe(true);
        invalidateNoteVisibility();
        const sql = getSql();
        const getValue = vi.spyOn(sql, "getValue").mockImplementation(() => {
            throw new Error("database is locked");
        });
        expect(() => hasMembers()).toThrow("locked");
        getValue.mockRestore();
        expect(hasMembers()).toBe(true);
    });

    it("forgets the preferences of a deleted user", () => {
        const userId = cls.initAsSystem(() => userService.createUser(`state-gone-${Date.now()}`, null, false));
        const count = () => getSql().getValue<number>("SELECT COUNT(*) FROM user_options WHERE userId = ?", [ userId ]);
        asUser(userId, () => optionService.setOption("treeFontSize", "161"));
        expect(count()).toBe(1);

        cls.initAsSystem(() => userService.deleteUser(userId));
        expect(count()).toBe(0);
    });
});

function asUser<T>(userId: string, callback: () => T): T {
    return cls.initAsUser(userId, callback);
}

function as(userId: string) {
    return { session: { userId } };
}
