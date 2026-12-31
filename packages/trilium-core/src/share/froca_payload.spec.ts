import { beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import scriptService from "../services/script.js";
import { buildNote } from "../test/becca_easy_mocking.js";
import { buildShareNote } from "../test/shaca_mocking.js";
import {
    buildFrocaPayload, buildFrocaRows, buildVisibleRelationMap, buildVisibleScriptBundle,
    type FrocaRows, getBlobRow
} from "./froca_payload.js";
import shaca from "./shaca/shaca.js";

describe("hosted view data", () => {
    beforeEach(() => {
        becca.reset();
        shaca.reset();
    });

    it("builds no script bundle for a backend script or one that cannot be read", () => {
        const bundle = vi.spyOn(scriptService, "getScriptBundleForFrontend");
        const backend = buildNote({ type: "code", mime: "application/javascript;env=backend" });
        const frontend = buildNote({ type: "code", mime: "application/javascript;env=frontend" });

        expect(buildVisibleScriptBundle(backend, () => true)).toBeUndefined();
        expect(bundle).not.toHaveBeenCalled();
        bundle.mockImplementationOnce(() => {
            throw new Error("Protected module");
        });
        expect(buildVisibleScriptBundle(frontend, () => true)).toBeUndefined();
        bundle.mockReturnValueOnce(undefined);
        expect(buildVisibleScriptBundle(frontend, () => true)).toBeUndefined();
        bundle.mockReturnValueOnce({ script: "run()", html: "" } as never);
        expect(buildVisibleScriptBundle(frontend, () => false)).toMatchObject({ script: "run()" });
        bundle.mockRestore();
    });

    it("reads a built-in template from becca, which lacks shaca, and lists it only once", () => {
        buildNote({ id: "_hidden", children: [ { id: "_templates", children: [
            { "id": "_template_calendar", "title": "Calendar", "#viewType": "calendar" }
        ] } ] });
        const shared = buildShareNote({ "id": "sharedNote", "~template": "_template_calendar" });
        const noteIds = (rows: FrocaRows) => rows.notes.map((row) => row.noteId);

        const rows = buildFrocaPayload(shared);
        expect(noteIds(rows)).toEqual([ "_template_calendar", "sharedNote" ]);
        expect(rows.attributes.map((row) => [ row.noteId, row.name ])).toEqual([
            [ "_template_calendar", "viewType" ],
            [ "sharedNote", "template" ]
        ]);
        expect(rows.links).not.toHaveProperty("_template_calendar");

        const exported = buildNote({ "id": "exportedCalendar", "~template": "_template_calendar" });
        expect(noteIds(buildFrocaRows([ exported ], () => true, (note) => note.noteId)))
            .toEqual([ "exportedCalendar", "_template_calendar" ]);
    });

    it("sends the XML of a GPX track in its blob, which a geo map draws, but no other file", () => {
        const xml = "<gpx><trk><trkseg><trkpt lat=\"1\" lon=\"2\"/></trkseg></trk></gpx>";
        const track = buildShareNote({
            type: "file", mime: "application/gpx+xml", content: new TextEncoder().encode(xml)
        });
        const archive = buildShareNote({
            type: "file", mime: "application/zip", content: new Uint8Array([ 1, 2 ])
        });

        expect(getBlobRow(track)).toMatchObject({ content: xml, contentLength: xml.length });
        expect(getBlobRow(archive)).toMatchObject({ content: null, contentLength: 0 });
    });

    it("lists the branches to the children of each note, so froca loads deeper notes", () => {
        const shared = buildShareNote({ id: "calendar", children: [
            { id: "folder", children: [
                { "id": "event", "#startDate": "2026-12-01" },
                { "id": "hidden", "#shareHiddenFromTree": "" },
                { id: "locked" }
            ] }
        ] });
        const branches = (rows: FrocaRows) =>
            rows.branches.map((row) => [ row.parentNoteId, row.noteId ]);

        const rows = buildFrocaPayload(shared, (note) => note.noteId !== "locked");
        expect(rows.notes.map((row) => row.noteId)).toEqual([ "calendar", "folder" ]);
        expect(branches(rows)).toEqual([ [ "calendar", "folder" ], [ "folder", "event" ] ]);

        const folder = shaca.getNote("folder");
        expect(folder && branches(buildFrocaRows([ folder ]))).toEqual([
            [ "folder", "event" ], [ "folder", "locked" ]
        ]);
    });

    it("embeds no user note named like a template, nor any share credentials", () => {
        buildNote({ "id": "_template_team_docs", "#shareCredentials": "secret", "#apiKey": "key" });
        buildNote({ id: "_hidden", children: [ { id: "_templates", children: [
            { "id": "_template_board", "#shareCredentials": "secret", "#viewType": "board" },
            { "id": "_template_locked", "#viewType": "table" }
        ] } ] });
        becca.getNoteOrThrow("_template_locked").isProtected = true;
        const shared = buildShareNote({
            "id": "sharedNote",
            "~template": "_template_team_docs",
            "~inherit": "_template_board",
            "~child:template": "_template_locked"
        });

        const rows = buildFrocaPayload(shared);
        expect(rows.notes.map((row) => row.noteId)).toEqual([ "_template_board", "sharedNote" ]);
        expect(rows.attributes.map((row) => [ row.noteId, row.name ])).toEqual([
            [ "_template_board", "viewType" ],
            [ "sharedNote", "inherit" ]
        ]);

        const exported = buildNote({
            "id": "exportedLocked", "#shareCredentials": "secret", "#color": "red"
        });
        expect(buildFrocaRows([ exported ]).attributes.map((row) => row.name)).toEqual([ "color" ]);
    });

    it("places no note on a relation map whose content is not its JSON", () => {
        const map = buildNote({ type: "relationMap" });

        expect(buildVisibleRelationMap(map.noteId, "{", () => true).noteTitles).toEqual({});
        expect(buildVisibleRelationMap(map.noteId, new Uint8Array(), () => true).noteTitles)
            .toEqual({});
        expect(buildVisibleRelationMap(map.noteId, "{}", () => true).noteTitles).toEqual({});
    });
});
