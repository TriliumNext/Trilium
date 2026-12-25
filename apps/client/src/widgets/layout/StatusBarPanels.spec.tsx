import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));

vi.mock("../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/utils")>()),
    openInAppHelpFromUrl: vi.fn()
}));

import appContext from "../../components/app_context";
import froca from "../../services/froca";
import server from "../../services/server";
import { formatSize, openInAppHelpFromUrl } from "../../services/utils";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { BottomPanel, NoteInfoContent, SimilarNotesList } from "./StatusBarPanels";

describe("the status bar's panels", () => {
    const { tabManager } = appContext;
    let routes: Record<string, unknown>;

    beforeEach(() => {
        routes = {};
        appContext.tabManager = {
            getActiveContext: () => null, getActiveContextNotePath: () => null
        } as unknown as typeof tabManager;
        vi.spyOn(server, "get").mockImplementation(async (url) => routes[url] as never);
    });

    afterEach(() => {
        appContext.tabManager = tabManager;
        vi.restoreAllMocks();
    });

    async function mount(content: ComponentChildren) {
        let container = document.body;
        await act(async () => { container = renderInto(content); });
        await act(async () => {});
        return container;
    }

    /** The rows of the note information, by the key of their label. */
    function infoRows(container: HTMLElement) {
        return Object.fromEntries([ ...container.querySelectorAll("li") ].map((row) => [
            row.querySelector("strong")?.textContent?.replace(": ", ""),
            row.querySelector("span")
        ]));
    }

    it("describes the note, and sizes it with its subtree once asked", async () => {
        const note = buildNote({
            id: "infoNote", title: "Scan", type: "file", mime: "application/pdf",
            "#originalFileName": "scan.pdf"
        });
        routes["stats/note-size/infoNote"] = { noteSize: 2048 };
        routes["stats/subtree-size/infoNote"] = {
            subTreeSize: 3 * 1024 * 1024, subTreeNoteCount: 3
        };
        const container = await mount(<NoteInfoContent note={note} noteType="file" />);

        const rows = infoRows(container);
        expect(rows["file_properties.original_file_name"]?.textContent).toBe("scan.pdf");
        expect(rows["note_info_widget.mime"]?.textContent).toBe("application/pdf");
        expect(rows["note_info_widget.note_id"]?.textContent).toBe("infoNote");
        // Without a way to show the similar notes, the only link is the one that sizes the note.
        expect(container.querySelectorAll(".tn-link")).toHaveLength(1);
        expect(server.get).not.toHaveBeenCalledWith("stats/note-size/infoNote");

        await act(async () => container.querySelector<HTMLElement>(".tn-link")?.click());
        await vi.waitFor(() => expect(container.querySelector(".note-size")?.textContent)
            .toBe(formatSize(2048)));
        expect(container.querySelector(".subtree-size")?.textContent).toContain(`"count":3`);
        expect(container.querySelector(".tn-link")).toBeNull();
    });

    it("leaves out what the note has not got: a file name, a MIME type, a subtree", async () => {
        const note = buildNote({ id: "plainInfo", title: "Plain", type: "relationMap", mime: "" });
        routes["stats/note-size/plainInfo"] = { noteSize: 10 };
        routes["stats/subtree-size/plainInfo"] = { subTreeSize: 10, subTreeNoteCount: 1 };
        const container = await mount(<NoteInfoContent note={note} noteType="relationMap" />);
        const rows = infoRows(container);
        expect(Object.keys(rows)).toContain("note_info_widget.type");
        expect(Object.keys(rows)).not.toContain("file_properties.original_file_name");
        expect(Object.keys(rows)).not.toContain("note_info_widget.mime");

        await act(async () => container.querySelector<HTMLElement>(".tn-link")?.click());
        await vi.waitFor(() => expect(container.querySelector(".note-size")?.textContent)
            .toBe(formatSize(10)));
        expect(container.querySelector(".subtree-size")).toBeNull();
    });

    it("lists the similar notes larger the closer they are, or says there are none", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "similarNear", title: "Near" }, { id: "similarFar", title: "Far" }
        ] });
        routes["similar-notes/similarTo"] = [
            { notePath: [ "root", "similarNear" ], score: 3 },
            { notePath: [ "root", "similarFar" ], score: 1 }
        ];
        const getNotes = vi.spyOn(froca, "getNotes");
        const container = await mount(
            <SimilarNotesList note={buildNote({ id: "similarTo", title: "Source" })} />);
        await vi.waitFor(() =>
            expect(container.querySelector(".similar-notes-wrapper")).not.toBeNull());
        await vi.waitFor(() => {
            const links = [ ...container.querySelectorAll<HTMLElement>("[style]") ];
            expect(links.map((link) => [ link.textContent, link.style.fontSize ]))
                .toEqual([ [ "Near", "0.75em" ], [ "Far", "0.5em" ] ]);
        });
        expect(getNotes)
            .toHaveBeenCalledWith([ "root", "similarNear", "root", "similarFar" ], true);
        expect(container.querySelector(".no-items")).toBeNull();

        routes["similar-notes/unique"] = [];
        const empty = await mount(
            <SimilarNotesList note={buildNote({ id: "unique", title: "Unique" })} />);
        await vi.waitFor(() => expect(empty.querySelector(".no-items")).not.toBeNull());
        expect(empty.querySelector(".similar-notes-wrapper")).toBeNull();
    });

    it("opens the panel's help page and closes it from its title bar", async () => {
        const setVisible = vi.fn();
        const container = await mount(
            <BottomPanel title="Panel" visible setVisible={setVisible} helpPage="abc123">
                Body
            </BottomPanel>
        );
        expect(container.querySelector(".bottom-panel-content")?.textContent).toBe("Body");
        expect(container.querySelector(".bottom-panel.hidden-ext")).toBeNull();
        container.querySelector<HTMLElement>(".bx-help-circle")?.click();
        expect(openInAppHelpFromUrl).toHaveBeenCalledWith("abc123");
        container.querySelector<HTMLElement>(".bx-x")?.click();
        expect(setVisible).toHaveBeenCalledWith(false);

        const plain = await mount(<BottomPanel title="Panel" visible={false}>Body</BottomPanel>);
        expect(plain.querySelector(".bx-help-circle")).toBeNull();
        expect(plain.querySelector(".bottom-panel.hidden-ext")).not.toBeNull();
    });
});
