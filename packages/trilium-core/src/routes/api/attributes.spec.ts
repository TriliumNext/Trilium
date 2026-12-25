import { beforeAll, describe, expect, it } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import { getContext } from "../../services/context.js";
import events from "../../services/events.js";
import { getStateAttributeId } from "../../services/reminders/identity.js";
import { parseReminderState, writeState } from "../../services/reminders/state.js";
import { getSql } from "../../services/sql/index.js";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";

let api: CoreApiTester;

interface AttrRow {
    attributeId: string;
    type: string;
    name: string;
    value: string;
    isInheritable: boolean;
}

describe("Attributes API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    describe("reading", () => {
        it("returns the effective attributes of a note", async () => {
            const res = await api.get<AttrRow[]>("/api/notes/_hidden/attributes");
            expect(res.status).toBe(200);
            expect(Array.isArray(res.body)).toBe(true);
            expect(res.body.some((a) => a.name === "docName")).toBe(true);
        });

        it("leaves the cached attributes of the note as they are", async () => {
            const [ note, target ] = [ await createTextNote(api), await createTextNote(api) ];
            getContext().init(() => becca.getNoteOrThrow(note.noteId).setRelation("reviewer", target.noteId));
            const res = await api.get<AttrRow[]>(`/api/notes/${note.noteId}/attributes`);
            expect(res.body).toMatchObject([ { name: "reviewer", value: target.noteId } ]);

            getContext().init(() => {
                const cached = becca.getNoteOrThrow(note.noteId);
                expect(cached.getAttributes()[0]).toBeInstanceOf(BAttribute);
                expect(cached.getRelationTarget("reviewer")?.noteId).toBe(target.noteId);
            });
        });

        it("returns attribute names filtered by type and query", async () => {
            const res = await api.get("/api/attribute-names", {
                query: { type: "label", query: "" }
            });
            expect(res.status).toBe(200);
            expect(Array.isArray(res.body)).toBe(true);
        });

        it("400s when type/query params are missing", async () => {
            const res = await api.get("/api/attribute-names");
            expect(res.status).toBe(400);
        });

        it("returns distinct values for an attribute name", async () => {
            const res = await api.get("/api/attribute-values/docName");
            expect(res.status).toBe(200);
            expect(Array.isArray(res.body)).toBe(true);
        });
    });

    describe("writing", () => {
        it("adds a label, reads it back, then deletes it", async () => {
            const { noteId } = await createTextNote(api);

            const add = await api.post(`/api/notes/${noteId}/attributes`, {
                body: { type: "label", name: "myLabel", value: "myValue" }
            });
            expect(add.status).toBe(204);

            const afterAdd = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            const added = afterAdd.body.find((a) => a.name === "myLabel");
            expect(added).toMatchObject({ type: "label", value: "myValue" });

            const del = await api.delete(`/api/notes/${noteId}/attributes/${added!.attributeId}`);
            expect(del.status).toBe(204);

            const afterDelete = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            const remainingIds = afterDelete.body.map((a) => a.attributeId);
            expect(remainingIds).not.toContain(added!.attributeId);
        });

        it("sets an attribute idempotently via set-attribute", async () => {
            const { noteId } = await createTextNote(api);

            const first = await api.put(`/api/notes/${noteId}/set-attribute`, {
                body: { type: "label", name: "color", value: "red" }
            });
            expect(first.status).toBe(204);

            await api.put(`/api/notes/${noteId}/set-attribute`, {
                body: { type: "label", name: "color", value: "blue" }
            });

            const res = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            const colors = res.body.filter((a) => a.name === "color");
            expect(colors).toHaveLength(1);
            expect(colors[0].value).toBe("blue");
        });

        it("sets and removes several attributes in one request, leaving the others alone", async () => {
            const { noteId } = await createTextNote(api);
            const { noteId: targetNoteId } = await createTextNote(api);
            for (const [ name, value ] of [ [ "kept", "k" ], [ "state", "open" ], [ "tag", "a" ], [ "tag", "b" ] ]) {
                await api.post(`/api/notes/${noteId}/attributes`, { body: { type: "label", name, value } });
            }
            const stateId = labelRows(noteId).find((row) => row.name === "state")?.attributeId;
            expect(stateId).toBeTruthy();

            const res = await api.patch(`/api/notes/${noteId}/attributes`, { body: [
                { type: "label", name: "completed", value: "2026-12-21T09:30" },
                { type: "label", name: "state", value: "done" },
                { type: "label", name: "tag", value: null },
                { type: "label", name: "absent", value: null },
                { type: "relation", name: "about", value: targetNoteId }
            ] });

            expect(res.status).toBe(204);
            const owned = (await api.get<(AttrRow & { noteId: string })[]>(`/api/notes/${noteId}/attributes`)).body
                .filter((attr) => attr.noteId === noteId);
            expect(owned.map(({ type, name, value }) => `${type} ${name}=${value}`).sort()).toEqual([
                "label completed=2026-12-21T09:30", "label kept=k", "label state=done", `relation about=${targetNoteId}`
            ]);
            expect(owned.find((attr) => attr.name === "state")?.attributeId).toBe(stateId);
        });

        it("changes the attribute that a change names by its ID among several of one name", async () => {
            const { noteId } = await createTextNote(api);
            for (const value of [ "a", "b", "c" ]) {
                await api.post(`/api/notes/${noteId}/attributes`, { body: { type: "label", name: "tag", value } });
            }
            const readTags = async () => (await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`)).body
                .filter((attr) => attr.name === "tag");
            const idOf = (tags: AttrRow[], value: string) => tags.find((tag) => tag.value === value)?.attributeId;
            const before = await readTags();
            const [ second, third ] = [ idOf(before, "b"), idOf(before, "c") ];
            expect(second && third).toBeTruthy();

            const res = await api.patch(`/api/notes/${noteId}/attributes`, { body: [
                { type: "label", name: "tag", attributeId: second, value: "moved" },
                { type: "label", name: "tag", attributeId: third, value: null }
            ] });

            expect(res.status).toBe(204);
            const after = await readTags();
            expect(after.map(({ value }) => value).sort()).toEqual([ "a", "moved" ]);
            expect(idOf(after, "moved")).toBe(second);
        });

        it("writes none of the attributes when one of them is refused", async () => {
            const { noteId } = await createTextNote(api);
            const other = await createTextNote(api);
            await api.post(`/api/notes/${other.noteId}/attributes`, { body: { type: "label", name: "a", value: "" } });
            await api.post(`/api/notes/${noteId}/attributes`, { body: { type: "label", name: "b", value: "" } });
            const foreignId = labelRows(other.noteId)[0]?.attributeId;
            const ownId = labelRows(noteId)[0]?.attributeId;
            expect(foreignId && ownId).toBeTruthy();
            const before = labelRows(noteId);
            const valid = { type: "label", name: "color", value: "red" };
            const refused = [
                null,
                { type: "other", name: "a", value: "" },
                { type: "label", name: " ", value: "" },
                { type: "label", name: "a" },
                { type: "label", name: "a", value: 5 },
                { type: "relation", name: "a", value: "noSuchNote" },
                { type: "label", name: "a", value: "x", attributeId: "noSuchAttribute" },
                { type: "label", name: "a", value: "x", attributeId: foreignId },
                { type: "label", name: "a", value: "x", attributeId: ownId },
                { type: "label", name: "a", value: "x", attributeId: 5 },
                { type: "label", name: "b", value: "x", attributeId: [ ownId ] },
                { type: "label", name: "reminder:state", value: "x" },
                { type: "label", name: "reminder:state", value: null }
            ];

            for (const change of refused) {
                const res = await api.patch(`/api/notes/${noteId}/attributes`, { body: [ valid, change ] });
                expect(res.status, JSON.stringify(change)).toBe(400);
            }
            expect((await api.patch(`/api/notes/${noteId}/attributes`, { body: valid })).status).toBe(400);
            expect((await api.patch("/api/notes/noSuchNote/attributes", { body: [ valid ] })).status).toBe(404);
            expect(labelRows(noteId)).toEqual(before);
        });

        it("refuses a change to an attribute that an earlier change of the request removes", async () => {
            const { noteId } = await createTextNote(api);
            await api.post(`/api/notes/${noteId}/attributes`, { body: { type: "label", name: "tag", value: "a" } });
            const attributeId = labelRows(noteId)[0]?.attributeId;
            expect(attributeId).toBeTruthy();
            const before = labelRows(noteId);
            const named = { type: "label", name: "tag", attributeId };

            for (const removal of [ { type: "label", name: "tag", value: null }, { ...named, value: null } ]) {
                for (const value of [ "b", null ]) {
                    const res = await api.patch(`/api/notes/${noteId}/attributes`, { body: [ removal, { ...named, value } ] });
                    expect(res.status).toBe(400);
                    expect(labelRows(noteId)).toEqual(before);
                    const cached = (await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`)).body;
                    expect(cached.filter(({ name }) => name === "tag").map(({ value }) => value)).toEqual([ "a" ]);
                }
            }
        });

        it("leaves out a named attribute that a listener removes while the request is written", async () => {
            const { noteId } = await createTextNote(api);
            for (const [ name, value ] of [ [ "date", "old" ], [ "reminder", "old" ] ]) {
                await api.post(`/api/notes/${noteId}/attributes`, { body: { type: "label", name, value } });
            }
            const attributeId = labelRows(noteId).find(({ name }) => name === "reminder")?.attributeId;
            expect(attributeId).toBeTruthy();
            // Stands in for a `~runOnAttributeChange` script that replaces the reminder.
            let hasReplaced = false;
            events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
                if (hasReplaced || entityName !== "attributes" || entity.noteId !== noteId || entity.name !== "date") return;
                hasReplaced = true;
                const note = becca.getNoteOrThrow(noteId);
                note.removeLabel("reminder");
                note.addLabel("reminder", "script");
            });

            const res = await api.patch(`/api/notes/${noteId}/attributes`, { body: [
                { type: "label", name: "date", value: "new" },
                { type: "label", name: "reminder", attributeId, value: "new" }
            ] });

            expect(hasReplaced).toBe(true);
            expect(res.status).toBe(204);
            const labels = becca.getNoteOrThrow(noteId).getOwnedAttributes("label").map(({ name, value }) => [ name, value ]);
            expect(labels).toEqual([ [ "date", "new" ], [ "reminder", "script" ] ]);
        });

        it("creates a relation between two notes", async () => {
            const { noteId } = await createTextNote(api);

            const res = await api.put<AttrRow>(`/api/notes/${noteId}/relations/myRelation/to/root`);
            expect(res.status).toBe(200);
            expect(res.body).toMatchObject({ type: "relation", name: "myRelation", value: "root" });
        });

        it("reuses the existing relation on repeated create", async () => {
            const { noteId } = await createTextNote(api);

            const first = await api.put<AttrRow>(`/api/notes/${noteId}/relations/dup/to/root`);
            const second = await api.put<AttrRow>(`/api/notes/${noteId}/relations/dup/to/root`);
            expect(second.status).toBe(200);
            expect(second.body.attributeId).toBe(first.body.attributeId);
        });

        it("creates then deletes a relation via the relations endpoint", async () => {
            const { noteId } = await createTextNote(api);

            await api.put(`/api/notes/${noteId}/relations/delMe/to/root`);
            const del = await api.delete(`/api/notes/${noteId}/relations/delMe/to/root`);
            expect(del.status).toBe(204);

            const after = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(after.body.some((a) => a.name === "delMe")).toBe(false);

            // deleting a relation that does not exist is a no-op (no attributeId branch)
            const delAgain = await api.delete(`/api/notes/${noteId}/relations/delMe/to/root`);
            expect(delAgain.status).toBe(204);
        });

        it("404s when deleting an attribute owned by another note", async () => {
            const owner = await createTextNote(api, { title: "Owner" });
            const other = await createTextNote(api, { title: "Other" });

            const add = await api.post(`/api/notes/${owner.noteId}/attributes`, {
                body: { type: "label", name: "owned", value: "x" }
            });
            expect(add.status).toBe(204);
            const attrs = await api.get<AttrRow[]>(`/api/notes/${owner.noteId}/attributes`);
            const attrId = attrs.body.find((a) => a.name === "owned")!.attributeId;

            const del = await api.delete(`/api/notes/${other.noteId}/attributes/${attrId}`);
            expect(del.status).toBe(400);
        });

        it("is a no-op when deleting an attribute that does not exist", async () => {
            const { noteId } = await createTextNote(api);
            const del = await api.delete(`/api/notes/${noteId}/attributes/missingAttr123`);
            expect(del.status).toBe(204);
        });
    });

    describe("updateNoteAttribute", () => {
        async function addLabel(noteId: string, name: string, value: string, isInheritable = false) {
            await api.post(`/api/notes/${noteId}/attributes`, {
                body: { type: "label", name, value, isInheritable }
            });
            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            return attrs.body.find((a) => a.name === name)!.attributeId;
        }

        it("creates a new label when no attributeId is given", async () => {
            const { noteId } = await createTextNote(api);
            const res = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { type: "label", name: "fresh", value: "v" }
            });
            expect(res.status).toBe(200);
            expect(res.body.attributeId).toBeTruthy();

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.find((a) => a.attributeId === res.body.attributeId)?.value).toBe("v");
        });

        it("creates a relation with a target and updates its value in place", async () => {
            const { noteId } = await createTextNote(api);
            const created = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { type: "relation", name: "rel", value: "root", isInheritable: true }
            });
            expect(created.status).toBe(200);
            expect(created.body.attributeId).toBeTruthy();

            // same id, same type/name, only the relation value changes -> clone + delete
            const child = await createTextNote(api, { title: "rel target" });
            const changed = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { attributeId: created.body.attributeId, type: "relation", name: "rel", value: child.noteId }
            });
            expect(changed.status).toBe(200);
            expect(changed.body.attributeId).not.toBe(created.body.attributeId);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.find((a) => a.attributeId === changed.body.attributeId)).toMatchObject({
                value: child.noteId,
                isInheritable: true
            });
        });

        it("returns {} when creating a relation with no target and no id", async () => {
            const { noteId } = await createTextNote(api);
            const res = await api.put<Record<string, never>>(`/api/notes/${noteId}/attribute`, {
                body: { type: "relation", name: "noTarget", value: "  " }
            });
            expect(res.status).toBe(200);
            expect(res.body).toEqual({});
        });

        it("clones the attribute when type or name changes", async () => {
            const { noteId } = await createTextNote(api);
            const attrId = await addLabel(noteId, "rename", "v", true);

            const res = await api.put<{ attributeId: string | null }>(`/api/notes/${noteId}/attribute`, {
                body: { attributeId: attrId, type: "label", name: "renamed", value: "v" }
            });
            expect(res.status).toBe(200);
            expect(res.body.attributeId).toBeTruthy();
            expect(res.body.attributeId).not.toBe(attrId);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.find((a) => a.attributeId === res.body.attributeId)).toMatchObject({
                name: "renamed",
                isInheritable: true
            });
        });

        it("updates the value when only the value changes", async () => {
            const { noteId } = await createTextNote(api);
            const attrId = await addLabel(noteId, "stable", "old");

            const res = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { attributeId: attrId, type: "label", name: "stable", value: "new" }
            });
            expect(res.status).toBe(200);
            expect(res.body.attributeId).toBe(attrId);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.find((a) => a.attributeId === attrId)?.value).toBe("new");
        });

        it("deletes a relation when its value is cleared", async () => {
            const { noteId } = await createTextNote(api);
            const created = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { type: "relation", name: "clearable", value: "root" }
            });

            // same id/type/name, value emptied -> falls through to the markAsDeleted branch
            const res = await api.put<{ attributeId: string }>(`/api/notes/${noteId}/attribute`, {
                body: { attributeId: created.body.attributeId, type: "relation", name: "clearable", value: "   " }
            });
            expect(res.status).toBe(200);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.some((a) => a.name === "clearable")).toBe(false);
        });

        it("400s when the attribute is not owned by the note", async () => {
            const owner = await createTextNote(api, { title: "Attr owner" });
            const other = await createTextNote(api, { title: "Attr other" });
            const attrId = await addLabel(owner.noteId, "foreign", "v");

            const res = await api.put(`/api/notes/${other.noteId}/attribute`, {
                body: { attributeId: attrId, type: "label", name: "foreign", value: "v2" }
            });
            expect(res.status).toBe(400);
        });
    });

    describe("updateNoteAttributes (bulk)", () => {
        it("400s when the note does not exist", async () => {
            const res = await api.put("/api/notes/missingNote123/attributes", { body: [] });
            expect(res.status).toBe(400);
        });

        it("creates, repositions, updates, and deletes attributes to match the payload", async () => {
            const { noteId } = await createTextNote(api);

            // seed two labels
            await api.put(`/api/notes/${noteId}/attributes`, {
                body: [
                    { type: "label", name: "keep", value: "1", isInheritable: false },
                    { type: "label", name: "change", value: "old", isInheritable: false },
                    { type: "label", name: "drop", value: "x", isInheritable: false }
                ]
            });

            // re-send: keep (perfect match, new position), change (value update), add new, drop removed
            const res = await api.put(`/api/notes/${noteId}/attributes`, {
                body: [
                    { type: "label", name: "added", value: "new", isInheritable: false },
                    { type: "label", name: "keep", value: "1", isInheritable: false },
                    { type: "label", name: "change", value: "updated", isInheritable: false }
                ]
            });
            expect(res.status).toBe(204);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            const byName = Object.fromEntries(attrs.body.map((a) => [ a.name, a.value ]));
            expect(byName.keep).toBe("1");
            expect(byName.change).toBe("updated");
            expect(byName.added).toBe("new");
            expect(attrs.body.some((a) => a.name === "drop")).toBe(false);
        });

        it("keeps unchanged attributes in place, defaults a missing value, links relations and keeps auto-links", async () => {
            const { noteId } = await createTextNote(api);
            const target = await createTextNote(api, { title: "Bulk relation target" });
            const internalLink = await api.put(`/api/notes/${noteId}/relations/internalLink/to/${target.noteId}`);
            expect(internalLink.status).toBe(200);
            const payload = [
                { type: "label", name: "flag", isInheritable: false },
                { type: "relation", name: "linked", value: target.noteId, isInheritable: false }
            ];

            await api.put(`/api/notes/${noteId}/attributes`, { body: payload });
            const first = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            await api.put(`/api/notes/${noteId}/attributes`, { body: payload });
            const second = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);

            expect(second.body).toEqual(first.body);
            expect(second.body.map((a) => [ a.name, a.value ])).toEqual(expect.arrayContaining([
                [ "flag", "" ], [ "linked", target.noteId ], [ "internalLink", target.noteId ]
            ]));
        });

        it("skips relations whose target note does not exist", async () => {
            const { noteId } = await createTextNote(api);
            const res = await api.put(`/api/notes/${noteId}/attributes`, {
                body: [ { type: "relation", name: "ghost", value: "missingTarget123", isInheritable: false } ]
            });
            expect(res.status).toBe(204);

            const attrs = await api.get<AttrRow[]>(`/api/notes/${noteId}/attributes`);
            expect(attrs.body.some((a) => a.name === "ghost")).toBe(false);
        });
    });

    describe("the labels of the reminder service", () => {
        it("are refused by each route that writes one attribute, a rename to or from one too",
            async () => {
            const { noteId } = await createTextNote(api);
            const stateId = writeStateOf(noteId);
            await api.post(`/api/notes/${noteId}/attributes`, {
                body: { type: "label", name: "plain", value: "" }
            });
            const plainId = labelRows(noteId).find((row) => row.name === "plain")?.attributeId;
            expect(plainId).toBeTruthy();
            const before = labelRows(noteId);
            const marked = { writer: "reminder write", isReminderWrite: true };

            const responses = [
                await api.post(`/api/notes/${noteId}/attributes`, {
                    body: { type: "label", name: "reminder:state", value: STATE, ...marked }
                }),
                await api.post(`/api/notes/${noteId}/attributes`, {
                    body: { type: "label", name: "child:Reminder:Mark", value: "x" }
                }),
                await api.put(`/api/notes/${noteId}/attribute`, {
                    body: { type: "label", name: "reminder:activated", value: "x", ...marked }
                }),
                await api.put(`/api/notes/${noteId}/attribute`, {
                    body: { attributeId: plainId, type: "label", name: "reminder:mark", value: "x" }
                }),
                await api.put(`/api/notes/${noteId}/attribute`, {
                    body: { attributeId: stateId, type: "label", name: "renamed", value: STATE }
                }),
                await api.put(`/api/notes/${noteId}/attribute`, {
                    body: {
                        attributeId: stateId, type: "label", name: "reminder:state", value: "x"
                    }
                }),
                await api.put(`/api/notes/${noteId}/set-attribute`, {
                    body: { type: "label", name: "reminder:state", value: "x" }
                }),
                await api.delete(`/api/notes/${noteId}/attributes/${stateId}`),
                await api.put(`/api/notes/${noteId}/relations/reminder:state/to/${noteId}`),
                await api.delete(`/api/notes/${noteId}/relations/reminder:state/to/${noteId}`)
            ];

            expect(responses.map((res) => res.status)).toEqual(responses.map(() => 400));
            expect(labelRows(noteId)).toEqual(before);
        });

        it("are dropped by the bulk save, which keeps the stored ones whatever it lists",
            async () => {
            const { noteId } = await createTextNote(api);
            writeStateOf(noteId);
            const before = labelRows(noteId);

            const submitted = await api.put(`/api/notes/${noteId}/attributes`, { body: [
                { type: "label", name: "reminder:state", value: "forged", isInheritable: false },
                { type: "label", name: "reminder:mark", value: "forged", isInheritable: false }
            ] });
            const empty = await api.put(`/api/notes/${noteId}/attributes`, { body: [] });

            expect([ submitted.status, empty.status ]).toEqual([ 204, 204 ]);
            expect(labelRows(noteId)).toEqual(before);
        });

        it("are not offered by the completion of names, which lists no values of them",
            async () => {
            const { noteId } = await createTextNote(api);
            writeStateOf(noteId);

            const names = await api.get<string[]>("/api/attribute-names", {
                query: { type: "label", query: "reminder" }
            });
            const values = await api.get<string[]>("/api/attribute-values/reminder:state");

            expect(names.body).toEqual(expect.arrayContaining([ "reminder", "reminder:snooze" ]));
            expect(names.body.filter((name) => name.includes(":state") || name.includes(":mark")
                || name.includes(":activated"))).toEqual([]);
            expect(values.body).toEqual([]);
        });
    });
});

const STATE = "k3Jd82LmQp0x 2026-12-14 dismissed 2026-12-13T07:00:00.000Z "
    + "2026-12-13T07:20:04.512Z";

/** Saves a state label on the note, as an answer does, and returns its attribute ID. */
function writeStateOf(noteId: string) {
    const state = parseReminderState(STATE);
    if (!state) {
        throw new Error("The state of the spec does not parse.");
    }
    getContext().init(() => writeState(noteId, state));
    return getStateAttributeId(noteId, state.key);
}

function labelRows(noteId: string) {
    return getSql().getRows<{ attributeId: string; name: string; value: string }>(/*sql*/`
        SELECT attributeId, name, value, isDeleted FROM attributes
        WHERE noteId = ? ORDER BY attributeId`, [ noteId ]);
}
