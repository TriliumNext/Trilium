import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import { createTextNote } from "../../../test/api_fixtures.js";
import { CoreApiTester } from "../../../test/api_tester.js";
import { getSql } from "../../sql/index.js";
import SearchContext from "../search_context.js";
import searchService from "../services/search.js";
import type { SearchParams } from "../services/types.js";

/** Each note with the dates of its row, then the dates of its revisions. */
const NOTES: Record<string, { created: string; modified: string; revisions?: string[] }> = {
    revised: {
        created: "2001-03-01 10:00:00.000", modified: "2001-03-09 10:00:00.000",
        revisions: [ "2001-03-05 09:00:30.000", "2001-03-07 23:59:59.999" ]
    },
    modified: { created: "2001-03-01 10:00:00.000", modified: "2001-03-05 10:00:00.000" },
    created: { created: "2001-03-05 00:00:00.000", modified: "2001-03-20 08:00:00.000" },
    other: { created: "2001-02-28 23:59:59.999", modified: "2001-03-06 00:00:00.000" },
    child: { created: "2001-03-12 12:00:00.000", modified: "2001-03-12 12:00:00.000" },
    pointer: { created: "2001-03-15 12:00:00.000", modified: "2001-03-15 12:00:00.000" },
    recent: { created: "2026-12-06 08:00:00.000", modified: "2026-12-06 08:00:00.000" }
};
const ZONE = "+0200";

let api: CoreApiTester;
/** The note IDs by the names of `NOTES`. */
const ids: Record<string, string> = {};

beforeAll(async () => {
    api = CoreApiTester.build();
    for (const name of Object.keys(NOTES)) {
        const parentNoteId = name === "child" ? ids.other : "root";
        ids[name] = (await createTextNote(api, { title: `Edited ${name}`, parentNoteId })).noteId;
        await addAttribute(ids[name], "label", "editedSpec", "");
    }
    await addAttribute(ids.pointer, "relation", "editedTarget", ids.revised);

    // The dates are set last, since the writes above set them to now.
    for (const [ name, { created, modified, revisions = [] } ] of Object.entries(NOTES)) {
        for (const date of revisions) {
            const revision = await api.post<{ revisionId: string }>(
                `/api/notes/${ids[name]}/revision`, { body: {} });
            getSql().execute("UPDATE revisions SET dateCreated = ? WHERE revisionId = ?",
                [ date + ZONE, revision.body.revisionId ]);
        }
        setDates(ids[name], created, modified);
    }
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("note.isEditedOn()", () => {
    it("finds the notes that the Edited notes list of a day note shows for the day", async () => {
        const dayNote = await api.get<{ noteId: string }[]>("/api/edited-notes/2001-03-05");
        const listed = names(dayNote.body.map(({ noteId }) => noteId));
        // Created, last modified, or with a revision on that day.
        expect(listed).toEqual([ "created", "modified", "revised" ]);
        expect(find("note.isEditedOn(2001-03-05)")).toEqual({ found: listed, error: null });
        // The date of the last modification alone misses the note that was edited again later.
        expect(find("note.dateModified =* '2001-03-05'").found).toEqual([ "modified" ]);
    });

    it("takes the first and the last minute of a day, a minute, and a range of hours", () => {
        expect(find("note.isEditedOn(2001-03-06)").found).toEqual([ "other" ]);
        expect(find("note.isEditedOn(2001-03-07)").found).toEqual([ "revised" ]);
        expect(find("note.isEditedOn(2001-02-28)").found).toEqual([ "other" ]);
        expect(find("note.isEditedOn(2001-03-08)").found).toEqual([]);
        expect(find("note.isEditedOn(2001-03-05 09:00)").found).toEqual([ "revised" ]);
        expect(find("note.isEditedOn(2001-03-05 09:01)").found).toEqual([]);
        expect(find("note.isEditedOn(2001-03-05 09:01 -> 10:00)").found).toEqual([ "modified" ]);
        expect(find("note.isEditedOn(2001-03-07 23:59)").found).toEqual([ "revised" ]);
    });

    it("takes a range of days, a month and a year, in every form of the range", () => {
        const expected = { found: [ "other", "revised" ], error: null };
        for (const query of [
            "note.isEditedOn(2001-03-06 -> 2001-03-08)", "note.isEditedOn(2001-03-06→2001-03-08)",
            "note.isEditedOn(\"2001-03-06 -> 2001-03-08\")",
            "NOTE.ISEDITEDON(2001-03-06->2001-03-08)",
            "note.isEditedOn( '2001-03-06' -> '2001-03-08' )",
            "=note.isEditedOn(2001-03-06 -> 2001-03-08)",
            "note.isEditedOn\n(2001-03-06\n-> 2001-03-08)"
        ]) {
            expect(find(query), query).toEqual(expected);
        }
        expect(find("note.isEditedOn(2001-03-10 -> 2001-03-11)").found).toEqual([]);
        expect(find("note.isEditedOn(2001-02)").found).toEqual([ "other" ]);
        expect(find("note.isEditedOn(2001-03)").found)
            .toEqual([ "child", "created", "modified", "other", "pointer", "revised" ]);
        expect(find("note.isEditedOn(2001)").found)
            .toEqual([ "child", "created", "modified", "other", "pointer", "revised" ]);
        expect(find("#editedSpec and note.isEditedOn(2001 -> 2026)").found)
            .toEqual(Object.keys(NOTES).sort());
    });

    it("names today, this month and a past year by the process clock", () => {
        vi.useFakeTimers({ now: new Date(2026, 11, 6, 10, 15), toFake: [ "Date" ] });

        expect(find("#editedSpec and note.isEditedOn(TODAY)").found).toEqual([ "recent" ]);
        expect(find("#editedSpec and note.isEditedOn(today - 1 -> today)").found)
            .toEqual([ "recent" ]);
        expect(find("#editedSpec and note.isEditedOn(TODAY-1)").found).toEqual([]);
        expect(find("#editedSpec and note.isEditedOn(MONTH)").found).toEqual([ "recent" ]);
        expect(find("#editedSpec and note.isEditedOn(NOW-8100 -> NOW)").found)
            .toEqual([ "recent" ]);
        expect(find("#editedSpec and note.isEditedOn(NOW-8040 -> NOW)").found).toEqual([]);
        expect(find("note.isEditedOn(YEAR-25)").found)
            .toEqual([ "child", "created", "modified", "other", "pointer", "revised" ]);
    });

    it("combines with the rest of the search, and follows relations and traversals", () => {
        expect(find("#editedSpec and not(note.isEditedOn(2001-03-05))").found)
            .toEqual([ "child", "other", "pointer", "recent" ]);
        expect(find("#editedSpec and (note.isEditedOn(2001-03-05) or note.isEditedOn(2001-03-12))")
            .found).toEqual([ "child", "created", "modified", "revised" ]);
        expect(find("note.isEditedOn(2001-03-05) (#editedSpec and note.title *=* created)").found)
            .toEqual([ "created" ]);
        expect(find("Edited note.isEditedOn(2001-03-06)").found).toEqual([ "other" ]);
        expect(find("note.parents.isEditedOn(2001-03-06)").found).toEqual([ "child" ]);
        expect(find("note.children.isEditedOn(2001-03-12)").found).toEqual([ "other" ]);
        expect(find("~editedTarget.isEditedOn(2001-03-07)").found).toEqual([ "pointer" ]);
        expect(find("~editedTarget.isEditedOn(2001-03-08)").found).toEqual([]);
        expect(find("note.isEditedOn(2001-03-05)", { fastSearch: true }).found)
            .toEqual([ "created", "modified", "revised" ]);

        const ordered = searchService.findResultsWithQuery(
            "#editedSpec and note.isEditedOn(2001) orderBy note.title desc limit 2",
            new SearchContext());
        expect(ordered.map(({ noteId }) => noteId)).toEqual([ ids.revised, ids.pointer ]);
    });

    it("reads only the notes that a filter of the query lets it read", () => {
        const filtered: SearchParams = { noteFilter: ({ noteId }) => noteId !== ids.modified };
        expect(find("note.isEditedOn(2001-03-05)", filtered))
            .toEqual({ found: [ "created", "revised" ], error: null });
    });

    it("reads the revisions once for a query, and not at all for an empty input", () => {
        const reads = vi.spyOn(getSql(), "getColumn");
        const countRevisionReads = () => reads.mock.calls
            .filter(([ query ]) => query.includes("FROM revisions")).length;

        expect(find("#noSuchLabel and note.isEditedOn(2001)").found).toEqual([]);
        expect(countRevisionReads()).toBe(0);
        // Without a leading `#`, a search with few results runs its expression a second time.
        expect(find("note.isEditedOn(2001-03-07)").found).toEqual([ "revised" ]);
        expect(countRevisionReads()).toBe(1);
    });

    it("finds more notes than the 50 that the Edited notes list of a day note shows", async () => {
        for (let index = 0; index < 51; index++) {
            const { noteId } = await createTextNote(api,
                { title: `Crowd ${index}`, parentNoteId: "root" });
            setDates(noteId, "2002-04-01 10:00:00.000", "2002-04-01 10:00:00.000");
        }

        const dayNote = await api.get<unknown[]>("/api/edited-notes/2002-04-01");
        expect(dayNote.body).toHaveLength(50);
        expect(find("note.isEditedOn(2002-04-01)").found).toHaveLength(51);
    });
});

/** Searches as the routes do: the names of the notes found, in order of name, and the error. */
function find(query: string, params: SearchParams = {}) {
    const context = new SearchContext(params);
    const results = searchService.findResultsWithQuery(query, context);
    return { found: names(results.map(({ noteId }) => noteId)), error: context.getError() };
}

/** The names of `NOTES` for note IDs, sorted; another note keeps its ID. */
function names(noteIds: string[]) {
    return noteIds
        .map((noteId) => Object.keys(ids).find((name) => ids[name] === noteId) ?? noteId)
        .sort();
}

/** Sets the local dates of the row of a note, in the database and in Becca. */
function setDates(noteId: string, created: string, modified: string) {
    getSql().execute("UPDATE notes SET dateCreated = ?, dateModified = ? WHERE noteId = ?",
        [ created + ZONE, modified + ZONE, noteId ]);
    const note = becca.getNoteOrThrow(noteId);
    note.dateCreated = created + ZONE;
    note.dateModified = modified + ZONE;
}

async function addAttribute(noteId: string, type: string, name: string, value: string) {
    const response = await api.post(`/api/notes/${noteId}/attributes`,
        { body: { type, name, value } });
    expect(response.status, `${type} ${name}`).toBe(204);
}
