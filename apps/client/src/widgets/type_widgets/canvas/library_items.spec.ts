import type { LibraryItem } from "@excalidraw/excalidraw/types";
import { describe, expect, it } from "vitest";

import {
    getItemContent, getLibraryChange, getSavedLibrary, isLibrarySaved, type SavedItem,
    type SavedLibrary
} from "./library_items";

describe("getLibraryChange", () => {
    function buildItem(id: string, width = 10) {
        return { id, name: "", elements: [ { id: "box", width } ] } as unknown as LibraryItem;
    }

    function buildSaved(...entries: [ LibraryItem, number, Partial<SavedItem>? ][]): SavedLibrary {
        return new Map(entries.map(([ item, position, changes ], index) => [ item.id, {
            title: item.id, content: getItemContent(item), position, blobId: `b${index}`,
            attachmentId: `att${index}`, ...changes
        } ]));
    }

    /** The rows of a change, as `title position blob`, with an ID and a minus for deletions. */
    function listRows({ rows }: ReturnType<typeof getLibraryChange>) {
        return rows.map(({ title, position, blobId, attachmentId, isDeleted }) => isDeleted
            ? `- ${title} ${attachmentId} ${blobId}` : `${title} ${position} ${blobId}`);
    }

    const [ a, b, c, d ] = [ "a", "b", "c", "d" ].map((id) => buildItem(id));

    it("sends what changed, and moves an item only if it has to", () => {
        const last = buildSaved([ b, 10 ], [ c, 20 ]);
        expect(isLibrarySaved([ b, c ], last)).toBe(true);
        expect(listRows(getLibraryChange([ a, b, c, d ], new Map())))
            .toEqual([ "a 10 ", "b 20 ", "c 30 ", "d 40 " ]);
        expect(listRows(getLibraryChange([ a, b, c ], last))).toEqual([ "a 0 " ]);
        expect(listRows(getLibraryChange([ b, c, d ], last))).toEqual([ "d 30 " ]);
        expect(listRows(getLibraryChange([ b, d, c ], last))).toEqual([ "b 0 b0", "d 10 " ]);
        // Other devices can have moved the items far from the first position, or to one position.
        const moved = buildSaved([ b, 500 ], [ c, 500 ]);
        expect(listRows(getLibraryChange([ a, b, c ], moved))).toEqual([ "a 490 " ]);
        expect(listRows(getLibraryChange([ b, c, d ], moved))).toEqual([ "d 510 " ]);
        expect(listRows(getLibraryChange([ c ], last))).toEqual([ "- b att0 b0" ]);
        expect(listRows(getLibraryChange([ c, b, a ], last)))
            .toEqual([ "c 0 b1", "a 30 " ]);

        const changed = buildItem("b", 20);
        expect(isLibrarySaved([ changed, c ], last)).toBe(false);
        const { rows, saved } = getLibraryChange([ changed, c ], last);
        expect(rows).toEqual([ {
            role: "canvasLibraryItem", mime: "application/json", title: "b", position: 10,
            content: JSON.stringify(changed), blobId: "b0"
        } ]);
        expect(isLibrarySaved([ changed, c ], saved)).toBe(true);
    });

    it("sends the change again until it is saved, also if it is undone", () => {
        const last = buildSaved([ a, 10 ], [ b, 20 ], [ c, 30 ]);
        const changed = buildItem("b", 20);
        const { pending } = getLibraryChange([ d, changed, c ], last);
        expect(isLibrarySaved([ d, changed, c ], pending)).toBe(false);
        expect(listRows(getLibraryChange([ d, changed, c ], pending)))
            .toEqual([ "d 10 ", "b 20 b1", "- a att0 b0" ]);
        // An item that comes back gets a position before one that was new.
        const withoutLast = getLibraryChange([ b ], buildSaved([ a, 10 ])).pending;
        expect(listRows(getLibraryChange([ a, changed ], withoutLast)))
            .toEqual([ "a 10 b0", "b 20 " ]);
        // The server can have either version of `b`, so the one that was read is sent as well.
        expect(listRows(getLibraryChange([ a, b, c ], pending)))
            .toEqual([ "a 10 b0", "b 20 b1", "- d undefined " ]);
    });

    it("takes the versions that the server has given to a save", () => {
        const last = buildSaved([ a, 10 ], [ b, 20 ], [ c, 30, { title: "b" } ]);
        const changed = buildItem("a", 20);
        const change = getLibraryChange([ d, changed, b, c ], last);
        const attachments = [ "d", "a", "b" ].map((title, index) =>
            ({ attachmentId: `new${index}`, title, blobId: `new${index}` }));
        const library = getSavedLibrary(change, attachments);
        expect(isLibrarySaved([ d, changed, b, c ], library)).toBe(true);
        expect([ ...library.values() ].map(({ blobId }) => blobId))
            .toEqual([ "new0", "new1", "b1", "b2" ]);
        // An answer can lack an attachment.
        expect(getSavedLibrary(change, [])).toEqual(change.saved);
    });

    it("deletes the attachment of an item whose title is another one", () => {
        const last = buildSaved([ a, 10 ], [ b, 20, { title: "a" } ]);
        expect(isLibrarySaved([ a, b ], last)).toBe(true);
        expect(listRows(getLibraryChange([ a ], last))).toEqual([ "- a att1 b1" ]);
        expect(listRows(getLibraryChange([ b ], last))).toEqual([ "- a att0 b0" ]);

        // A new item gets the title, and the attachment that has it is saved under the other one.
        const withoutFirst = getLibraryChange([ b ], last).saved;
        expect(isLibrarySaved([ b ], withoutFirst)).toBe(true);
        expect(listRows(getLibraryChange([ a, b ], withoutFirst)))
            .toEqual([ "a 10 ", "b 20 b1", "- a att1 b1" ]);

        // Its next version is saved under the title of the item.
        expect(listRows(getLibraryChange([ buildItem("a", 20), b ], last)))
            .toEqual([ "a 10 b0", "b 20 b1", "- a att1 b1" ]);
        const changed = buildItem("b", 20);
        const { rows, pending, saved } = getLibraryChange([ a, changed ], last);
        expect(listRows({ rows, pending, saved })).toEqual([ "b 20 b1", "- a att1 b1" ]);
        expect(isLibrarySaved([ a, changed ], saved)).toBe(true);
        expect(listRows(getLibraryChange([ a, changed ], pending)))
            .toEqual([ "b 20 b1", "- a att1 b1" ]);
        expect(listRows(getLibraryChange([ a ], pending)))
            .toEqual([ "- b undefined b1", "- a att1 b1" ]);
    });
});
