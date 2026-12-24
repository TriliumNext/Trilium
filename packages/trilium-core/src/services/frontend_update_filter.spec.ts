import { type EntityChange, type OptionNames, PLUGIN_OPTION_PREFIX, type WebSocketMessage } from "@triliumnext/commons";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import becca from "../becca/becca.js";
import BEtapiToken from "../becca/entities/betapi_token.js";
import { CoreApiTester } from "../test/api_tester.js";
import cloningService from "./cloning.js";
import * as cls from "./context.js";
import { filterEntityChanges } from "./frontend_update_filter.js";
import { initMessaging, type MessagingProvider } from "./messaging/index.js";
import noteService from "./notes.js";
import optionService from "./options.js";
import permissionService from "./permission_service.js";
import { getSql } from "./sql/index.js";
import userHomes, { getHomeNoteId } from "./user_homes.js";
import userService from "./user_service.js";
import ws from "./ws.js";

/** Standalone has no users, so its one client gets every change. */
const isBrowserRuntime = typeof self !== "undefined";

const PLUGIN_OPTION = `${PLUGIN_OPTION_PREFIX}update-spec:key`;

type Client = "member" | "admin" | "anonymous";

/** The changes each open connection received since the last `beforeEach()`. */
const received: Record<Client, EntityChange[]> = { member: [], admin: [], anonymous: [] };
const userIds: Record<Client, string | undefined> = { member: undefined, admin: undefined, anonymous: undefined };
const CLIENTS = [ "member", "admin", "anonymous" ] as const;

function forgetReceived() {
    for (const client of CLIENTS) {
        received[client].length = 0;
    }
}

function receive(client: Client, message: WebSocketMessage) {
    if (message.type === "frontend-update") {
        received[client].push(...message.data.entityChanges);
    }
}

const provider: MessagingProvider = {
    sendMessageToAllClients: (message) => {
        for (const client of CLIENTS) {
            receive(client, message);
        }
    },
    sendMessageByUser: (getMessage) => {
        for (const client of CLIENTS) {
            receive(client, getMessage(userIds[client]));
        }
    },
    sendMessageToClient: () => true,
    setClientMessageHandler: () => {}
};

describe.skipIf(isBrowserRuntime)("frontend-update on an instance with members", () => {
    const noteIds = { shared: "", hidden: "", own: "" };

    beforeAll(() => {
        cls.initAsSystem(() => {
            userIds.member = userService.createUser("update-member", null, false);
            userIds.admin = userService.createUser("update-admin", null, true);
            userHomes.ensureUserNotes(userIds.member, "update-member");
            const primaryAdminId = userService.getAdminUserId();
            noteIds.shared = createNote("Shared", "root", primaryAdminId);
            noteIds.hidden = createNote("Hidden", "root", primaryAdminId);
            noteIds.own = createNote("Own", getHomeNoteId(userIds.member), userIds.member);
            permissionService.setUserAccess(noteIds.shared, userIds.member, true);
        });
        initMessaging(provider);
        ws.init();
    });

    beforeEach(forgetReceived);

    afterAll(() => {
        cls.initAsSystem(() => {
            for (const noteId of Object.values(noteIds)) {
                becca.getNote(noteId)?.deleteNote();
            }
            for (const userId of [ userIds.member, userIds.admin ]) {
                userService.deleteUser(userId ?? "");
            }
        });
    });

    function createNote(title: string, parentNoteId: string, ownerId: string) {
        return noteService.createNewNote({ parentNoteId, ownerId, title, type: "text", content: "" }).note.noteId;
    }

    /** Runs `write` and sends what it changed, as a request does once its transaction commits. */
    function update(write: () => void, open: (callback: () => void) => void = cls.initAsSystem) {
        open(() => {
            getSql().transactional(write);
            ws.sendTransactionEntityChangesToAllClients();
        });
    }

    const find = (client: Client, entityName: string, entityId: string) =>
        received[client].find((change) => change.entityName === entityName && change.entityId === entityId);

    it("keeps a hidden note from the member, but tells of each change", () => {
        update(() => {
            const note = becca.getNoteOrThrow(noteIds.hidden);
            note.title = "Hidden title";
            note.save();
            note.setLabel("hiddenLabel", "hidden value");
            note.setContent("hidden content");
            note.saveAttachment({ role: "file", mime: "text/plain", title: "hidden.txt", content: "x" });
            note.saveRevision();
            createNote("Hidden child", noteIds.hidden, userService.getAdminUserId());
        });

        const ids = (client: Client) => received[client].map(({ id }) => id);
        expect(ids("admin").length).toBeGreaterThan(5);
        expect(ids("member")).toEqual(ids("admin"));
        expect(JSON.stringify(received.member)).not.toMatch(/hidden/i);
        expect(received.member.every(({ entity, noteId, hash }) => !entity && !noteId && !hash)).toBe(true);
        // A client that still holds the note drops it.
        expect(find("member", "notes", noteIds.hidden)).toMatchObject({ isErased: true });

        for (const client of [ "admin", "anonymous" ] as const) {
            expect(find(client, "notes", noteIds.hidden)).toMatchObject({ entity: { title: "Hidden title" } });
        }
    });

    it("sends what each user can see, whoever made the change", () => {
        update(() => {
            for (const noteId of [ noteIds.shared, noteIds.own ]) {
                const note = becca.getNoteOrThrow(noteId);
                note.title = `Renamed ${noteId}`;
                note.save();
                note.setLabel("seen", "yes");
            }
        }, (callback) => cls.initAsUser(userIds.member ?? "", callback));

        for (const client of CLIENTS) {
            for (const noteId of [ noteIds.shared, noteIds.own ]) {
                expect(find(client, "notes", noteId), client).toMatchObject({ entity: { title: `Renamed ${noteId}` } });
            }
            expect(received[client].filter(({ entityName }) => entityName === "attributes").map(({ entity }) => entity.name))
                .toEqual([ "seen", "seen" ]);
        }
    });

    it("marks a changed note that the member cannot write, for them alone", () => {
        update(() => {
            for (const noteId of [ "root", noteIds.own ]) {
                const note = becca.getNoteOrThrow(noteId);
                note.title = `${note.title}, renamed`;
                note.save();
            }
        });

        for (const client of CLIENTS) {
            const root = find(client, "notes", "root")?.entity;
            const own = find(client, "notes", noteIds.own)?.entity;
            expect(root, client).toBeTruthy();
            expect(own, client).toBeTruthy();
            expect(root.isContentWritable, client).toBe(client === "member" ? false : undefined);
            expect(own.isContentWritable, client).toBeUndefined();
        }
    });

    it("tells the member of the notes that leave their view, and orders only what they see", () => {
        let childId = "";
        update(() => {
            childId = createNote("Child", noteIds.shared, userService.getAdminUserId());
        });
        expect(find("member", "notes", childId)).toMatchObject({ entity: { title: "Child" } });
        const branchId = becca.allNotes[childId].allParentBranches[0].branchId ?? "";

        forgetReceived();
        update(() => becca.getNoteOrThrow(childId).deleteNote());
        expect(find("member", "notes", childId)).toMatchObject({ isErased: true });
        expect(find("member", "branches", branchId)?.entity)
            .toEqual({ branchId, noteId: childId, parentNoteId: noteIds.shared, isDeleted: true });

        const order = (parentNoteId: string) => getSql().getValue<number>(
            "SELECT id FROM entity_changes WHERE entityName = 'note_reordering' AND entityId = ?", [ parentNoteId ]);
        cls.initAsSystem(() => {
            cls.set("entityChangeIds", [ order("root") ]);
            ws.sendTransactionEntityChangesToAllClients();
        });
        const branchIn = (noteId: string) => becca.allNotes[noteId].allParentBranches[0].branchId ?? "";
        const positions = find("admin", "note_reordering", "root")?.positions ?? {};
        expect(positions).toHaveProperty([ branchIn(noteIds.hidden) ]);
        expect(positions).toHaveProperty([ branchIn(noteIds.shared) ]);
        const memberPositions = find("member", "note_reordering", "root")?.positions ?? {};
        expect(memberPositions).not.toHaveProperty([ branchIn(noteIds.hidden) ]);
    });

    it("keeps server secrets, unreadable options and the tokens of others from the member", () => {
        const providers = JSON.stringify([ { id: "p", name: "P", provider: "openai", apiKey: "sk-hidden" } ]);
        const previous = {
            llmProviders: optionService.getOption("llmProviders"),
            theme: optionService.getOption("theme"),
            passwordVerificationHash: optionService.getOption("passwordVerificationHash")
        };
        let tokenIds: string[] = [];
        try {
            update(() => {
                optionService.setOption("llmProviders", providers);
                optionService.setOption("theme", "update-theme");
                optionService.setOption("passwordVerificationHash", "hash-hidden");
                optionService.createOption(PLUGIN_OPTION as OptionNames, "plugin-hidden", false);
                tokenIds = [ userIds.admin, userIds.member ].map((userId) =>
                    new BEtapiToken({ name: "t", tokenHash: "h", userId }).save().etapiTokenId ?? "");
            });
            expect(JSON.stringify(received.admin)).toContain("sk-hidden");
            expect(JSON.stringify(received.member)).not.toMatch(/sk-hidden|hash-hidden|plugin-hidden|passwordVerificationHash/);
            expect(find("member", "options", "theme")).toMatchObject({ entity: { value: "update-theme" } });
            expect(find("member", "options", "llmProviders")).toMatchObject({ entity: { name: "llmProviders" } });
            // The client asks for the value of a plugin's option itself.
            expect(find("member", "options", PLUGIN_OPTION)?.entity).toEqual({ name: PLUGIN_OPTION });
            // The client reads the name of the entity of each option change it gets.
            expect(received.member.filter(({ entityName, entity }) => entityName === "options" && !entity)).toEqual([]);
            expect(tokenIds.map((id) => !!find("member", "etapi_tokens", id))).toEqual([ false, true ]);
            expect(tokenIds.map((id) => !!find("admin", "etapi_tokens", id))).toEqual([ true, true ]);
        } finally {
            cls.initAsSystem(() => {
                for (const [ name, value ] of Object.entries(previous)) {
                    optionService.setOption(name as keyof typeof previous, value);
                }
                for (const id of tokenIds) {
                    becca.getEtapiToken(id)?.markAsDeletedSimple();
                }
            });
        }
    });

    it("hides a change that it cannot check", () => {
        const canSeeNote = vi.spyOn(becca, "canSeeNote").mockImplementation(() => {
            throw new Error("check failed");
        });
        try {
            update(() => {
                const note = becca.getNoteOrThrow(noteIds.own);
                note.title = "Unchecked";
                note.save();
            });
        } finally {
            canSeeNote.mockRestore();
        }
        expect(JSON.stringify(received.member)).not.toContain("Unchecked");
        expect(received.member.map(({ id }) => id)).toEqual(received.admin.map(({ id }) => id));
    });

    describe("filterEntityChanges()", () => {
        const change = (entityName: EntityChange["entityName"], entityId: string, rest: Partial<EntityChange> = {}): EntityChange =>
            ({ id: 1, entityName, entityId, hash: "hash", isErased: false, isSynced: true, ...rest });
        const filterFor = (client: Client, input: EntityChange) =>
            cls.initAsUser(userIds[client] ?? "", () => filterEntityChanges([ input ])[0]);

        it("tells everyone that a notification is erased, and of the records of channels", () => {
            const erased = change("notifications", "gone", { isErased: true, entity: { title: "secret" } });
            const record = change("notification_channel_records", "channel");
            for (const client of [ "member", "admin" ] as const) {
                const result = filterFor(client, erased);
                expect(result, client).toMatchObject({ entityName: "notifications", entityId: "gone", isErased: true, hash: "" });
                expect(result, client).not.toHaveProperty("entity");
                expect(filterFor(client, record), client).toBe(record);
            }
        });

        it("passes an admin the other changes that come with one of a notification", () => {
            const note = change("notes", noteIds.hidden, { entity: { title: "Hidden" } });
            const erased = change("notifications", "gone", { isErased: true });
            for (const adminId of [ userIds.admin ?? "", userService.getAdminUserId() ]) {
                expect(cls.initAsUser(adminId, () => filterEntityChanges([ erased, note ]))[1], adminId).toBe(note);
            }
        });

        it("tells a member nothing of a change whose entity is gone", () => {
            for (const entityName of [ "notes", "branches", "attributes", "attachments" ] as const) {
                const result = filterFor("member", change(entityName, "gone"));
                expect(result, entityName).toMatchObject({ entityName, entityId: "gone", isErased: true, hash: "" });
            }
            for (const entityName of [ "revisions", "options" ] as const) {
                expect(filterFor("member", change(entityName, "gone")), entityName)
                    .toMatchObject({ entityName: "blobs", entityId: "", isErased: false, hash: "" });
            }
            expect(filterFor("member", change("note_reordering", noteIds.own)).positions).toEqual({});
        });

        it("passes a member the deletion of their own note", () => {
            const deleted = change("notes", "goneOwn", { entity: { ownerId: userIds.member, isDeleted: true } });
            expect(filterFor("member", deleted)).toBe(deleted);
        });

        it("passes a member the attachments, revisions and order of only the notes they see", () => {
            for (const [ noteId, isVisible ] of [ [ noteIds.own, true ], [ noteIds.hidden, false ] ] as const) {
                const attachment = change("attachments", "file", { entity: { ownerId: noteId } });
                const revision = change("revisions", "old", { noteId });
                expect(filterFor("member", attachment) === attachment).toBe(isVisible);
                expect(filterFor("member", revision) === revision).toBe(isVisible);
                expect(filterFor("member", change("note_reordering", noteId, { positions: {} })).entityName)
                    .toBe(isVisible ? "note_reordering" : "blobs");
            }
        });

        it("names the notes of a deleted branch only to a member who can see one of them", () => {
            const branch = (noteId: string, parentNoteId: string) => ({ branchId: "gone", noteId, parentNoteId, isDeleted: true });
            const filter = (entity: ReturnType<typeof branch>) => filterFor("member", change("branches", "gone", { entity }));
            for (const visible of [ branch(noteIds.own, noteIds.hidden), branch(noteIds.hidden, noteIds.own) ]) {
                expect(filter(visible)).toMatchObject({ isErased: false, entity: visible });
            }
            const hidden = filter(branch(noteIds.hidden, noteIds.hidden));
            // The ID of a branch names its parent and its child.
            expect(hidden).toMatchObject({ entityName: "blobs", entityId: "", isErased: false });
            expect(hidden).not.toHaveProperty("entity");
            expect(filterFor("member", change("branches", "hidden_child", {
                entity: { ...branch(noteIds.hidden, noteIds.hidden), isDeleted: false }
            })).entityId).toBe("");
        });
    });
});

describe.skipIf(isBrowserRuntime)("a note published through a parent that a member cannot see", () => {
    it("is marked as shared for the member, whose client loads again when that changes", async () => {
        const api = CoreApiTester.build();
        const { adminId, userId, outerId, innerId, noteId } = cls.initAsSystem(() => {
            const adminId = userService.getAdminUserId();
            const create = (parentNoteId: string) => noteService.createNewNote({
                parentNoteId, ownerId: adminId, title: "hidden share", content: "", type: "text"
            }).note.noteId;
            const userId = userService.createUser("hidden-share-member", null, false);
            // Has access to none of the notes, so their client never loads again.
            userService.createUser("hidden-share-other", null, false);
            const outerId = create("root");
            const innerId = create("root");
            const noteId = create(innerId);
            permissionService.setUserAccess(noteId, userId, false);
            return { adminId, userId, outerId, innerId, noteId };
        });
        interface Row { noteId: string; isSharedByHiddenParent?: boolean }
        const readFlags = async (sessionUserId: string) => {
            const { body } = await api.post<{ notes: Row[] }>("/api/tree/load", {
                body: { noteIds: [ noteId ] }, session: { userId: sessionUserId }
            });
            const change = { id: 1, entityName: "notes", entityId: noteId, entity: { noteId, ownerId: adminId } } as unknown as EntityChange;
            const [ filtered ] = cls.initAsUser(sessionUserId, () => filterEntityChanges([ change ]));
            return [ body.notes.find((row) => row.noteId === noteId), filtered.entity as Row | undefined ]
                .map((row) => row?.isSharedByHiddenParent);
        };
        const reload = vi.spyOn(ws, "reloadFrocaForUser").mockImplementation(() => {});
        onTestFinished(() => reload.mockRestore());
        const takeReloaded = () => reload.mock.calls.splice(0).map(([ reloadedId ]) => reloadedId);
        const place = (childId: string, parentId: string) =>
            cls.initAsUser(adminId, () => cloningService.cloneNoteToParentNote(childId, parentId));
        const remove = (childId: string, parentId: string) =>
            cls.initAsUser(adminId, () => becca.getBranchFromChildAndParent(childId, parentId)?.deleteBranch());

        place(innerId, outerId);
        expect(takeReloaded()).toEqual([]);
        expect(await readFlags(userId)).toEqual([ false, false ]);

        // The member sees `_share`, but not the note placed there.
        place(outerId, "_share");
        expect(takeReloaded()).toEqual([ userId ]);
        expect(await readFlags(userId)).toEqual([ true, true ]);
        expect(await readFlags(adminId)).toEqual([ undefined, undefined ]);

        remove(innerId, outerId);
        expect(takeReloaded()).toEqual([ userId ]);
        expect(await readFlags(userId)).toEqual([ false, false ]);

        // The member sees the note, but not the public note it is placed below.
        place(noteId, outerId);
        expect(takeReloaded()).toEqual([ userId ]);
        expect(await readFlags(userId)).toEqual([ true, true ]);
        remove(noteId, outerId);
        expect(takeReloaded()).toEqual([ userId ]);

        // The branch itself reaches a member who sees both of its notes.
        place(noteId, "_share");
        expect(takeReloaded()).toEqual([]);
    });
});
