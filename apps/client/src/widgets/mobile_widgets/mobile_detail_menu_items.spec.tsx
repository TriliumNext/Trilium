import { HANDWRITING_MIME } from "@triliumnext/commons/src/lib/notes.js";
import type { ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { mockModal } from "../../test/fake_backend";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));
vi.mock("../react/Modal", async (): Promise<ReturnType<typeof mockModal>> =>
    (await import("../../test/fake_backend")).mockModal());

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import attributes from "../../services/attributes";
import options from "../../services/options";
import server from "../../services/server";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { preloadDropdownPopups } from "../react/Dropdown";
import { ParentComponent } from "../react/react_utils";
import {
    DetailMenuModals, ItemsAtStart, NoteInfoItem, NoteSettingsItems
} from "./mobile_detail_menu_items";

beforeAll(() => preloadDropdownPopups());

describe("the rows of the mobile note menu", () => {
    const { tabManager } = appContext;
    let backlinkCount: number;
    let host: Component;
    let triggerCommand: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        backlinkCount = 0;
        host = new Component();
        triggerCommand = vi.fn();
        host.triggerCommand = triggerCommand as unknown as Component["triggerCommand"];
        appContext.tabManager = {
            getActiveContext: () => null, getActiveContextNotePath: () => null
        } as unknown as typeof tabManager;
        vi.spyOn(server, "get").mockImplementation(async (url) => {
            if (url.endsWith("/backlink-count")) return { count: backlinkCount } as never;
            if (url.startsWith("stats/note-size/")) return { noteSize: 2048 } as never;
            if (url.startsWith("stats/subtree-size/")) {
                return { subTreeSize: 4096, subTreeNoteCount: 3 } as never;
            }
            return [] as never;
        });
    });

    afterEach(() => {
        appContext.tabManager = tabManager;
        options.load({});
        vi.restoreAllMocks();
    });

    async function mount(content: ComponentChildren) {
        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={host}>{content}</ParentComponent.Provider>
            );
        });
        await act(async () => {});
        const row = (key: string) => {
            const found = [ ...container.querySelectorAll<HTMLElement>(".dropdown-item") ]
                .find((item) => item.textContent?.includes(key));
            if (!found) throw new Error(`No row "${key}"`);
            return found;
        };
        const isDisabled = (key: string) => row(key).classList.contains("disabled");
        return { container, row, isDisabled };
    }

    function startItems(note: ReturnType<typeof buildNote>, extra: object = {}) {
        const props = {
            note, ntxId: undefined, hoistedNoteId: "root", isMainContext: true, disabled: false,
            noteContext: {
                viewScope: { viewMode: "default" }, getContextData: () => undefined
            } as unknown as NoteContext,
            showModal: vi.fn(), closePane: vi.fn(), ...extra
        };
        return { props, vnode: <ItemsAtStart {...props} /> };
    }

    it("opens the backlinks and note paths only when there is something to list", async () => {
        const lonely = buildNote({ id: "lonelyLeaf", title: "Leaf" });
        const first = startItems(lonely);
        const bare = await mount(first.vnode);
        expect(bare.isDisabled("status_bar.backlinks")).toBe(true);
        expect(bare.isDisabled("status_bar.note_paths")).toBe(true);
        bare.row("status_bar.backlinks").click();
        expect(first.props.showModal).not.toHaveBeenCalled();

        backlinkCount = 4;
        const linked = buildNote({ id: "linkedLeaf", title: "Leaf", "#color": "red" });
        vi.spyOn(linked, "getSortedNotePathRecords").mockReturnValue([
            { notePath: [ "root", "a" ], isHidden: false },
            { notePath: [ "root", "b" ], isHidden: false }
        ] as unknown as ReturnType<typeof linked.getSortedNotePathRecords>);
        const second = startItems(linked);
        const full = await mount(second.vnode);
        await vi.waitFor(() => expect(full.isDisabled("status_bar.backlinks")).toBe(false));
        expect(full.row("status_bar.backlinks").textContent).toContain(`{"count":4}`);
        expect(full.row("status_bar.note_paths").textContent).toContain(`{"count":2}`);
        expect(full.row("status_bar.attributes").textContent).toContain(`{"count":1}`);
        full.row("status_bar.backlinks").click();
        full.row("status_bar.note_paths").click();
        expect(second.props.showModal.mock.calls).toEqual([ [ "backlinks" ], [ "notePaths" ] ]);

        const inSource = await mount(startItems(linked, {
            noteContext: { viewScope: { viewMode: "source" } }
        }).vnode);
        expect(inSource.isDisabled("status_bar.note_paths")).toBe(false);
        expect(inSource.isDisabled("status_bar.backlinks")).toBe(true);
    });

    it("holds the actions of the note's own type once its tab is known", async () => {
        const script = buildNote({
            title: "Script", type: "code", mime: "application/javascript;env=backend"
        });
        const known = await mount(startItems(script, { ntxId: "ntx" }).vnode);
        expect(known.container.querySelector(".bx-play")).not.toBeNull();
        const unknown = await mount(startItems(script).vnode);
        expect(unknown.container.querySelector(".bx-play")).toBeNull();
    });

    it("opens the attachments and attributes, except where the note does not offer them",
        async () => {
        const note = buildNote({ title: "Note" });
        const enabled = await mount(startItems(note).vnode);
        enabled.row("status_bar.attachments").click();
        enabled.row("status_bar.attributes").click();
        expect(triggerCommand.mock.calls.map(([ command ]) => command))
            .toEqual([ "showAttachments", "showNoteAttributes" ]);

        const locked = buildNote({ title: "Locked" });
        locked.isContentWritable = false;
        const readOnly = await mount(startItems(locked).vnode);
        expect(readOnly.isDisabled("status_bar.attachments")).toBe(false);
        expect(readOnly.isDisabled("status_bar.attributes")).toBe(true);

        const inOptions = await mount(startItems(note, { disabled: true }).vnode);
        expect(inOptions.isDisabled("status_bar.attachments")).toBe(true);
        expect(inOptions.isDisabled("status_bar.attributes")).toBe(true);
    });

    it("closes the pane from a split that is not the first", async () => {
        const note = buildNote({ title: "Note" });
        const main = await mount(startItems(note).vnode);
        expect(() => main.row("close_pane_button.close_this_pane")).toThrow();

        const { props, vnode } = startItems(note, { isMainContext: false });
        (await mount(vnode)).row("close_pane_button.close_this_pane").click();
        expect(props.closePane).toHaveBeenCalledTimes(1);
    });

    it("sets the content language of a text note, the current one ticked", async () => {
        options.load({ languages: `["fr","de"]` });
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const note = buildNote({ title: "Texte", type: "text", "#language": "fr" });
        const { container, row } = await mount(<NoteSettingsItems note={note} />);

        expect(row("Français").querySelector(".bx-check")).not.toBeNull();
        expect(row("Deutsch").querySelector(".bx-check")).toBeNull();
        expect(container.querySelector(".dropdown-header")?.textContent)
            .toContain(`mobile_detail_menu.content_language_switcher`);
        await act(async () => row("Deutsch").click());
        expect(setLabel.mock.calls[0].slice(0, 3)).toEqual([ note.noteId, "language", "de" ]);
    });

    it("switches the code language of a code note, but not of a handwriting note", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        options.load({ codeNotesMimeTypes: `["application/json","text/css"]` });
        const code = buildNote({ title: "Script", type: "code", mime: "text/css" });
        const { row } = await mount(<NoteSettingsItems note={code} />);
        expect(row("CSS").querySelector(".bx-check")).not.toBeNull();
        row("JSON").click();
        expect(put).toHaveBeenCalledWith(
            `notes/${code.noteId}/type`, { type: "code", mime: "application/json" });

        for (const note of [
            buildNote({ title: "Ink", type: "code", mime: HANDWRITING_MIME }),
            buildNote({ title: "Drawing", type: "canvas" })
        ]) {
            const { container } = await mount(<NoteSettingsItems note={note} />);
            expect(container.querySelector(".dropdown-item")).toBeNull();
        }
    });

    it("opens the similar notes from the note's information, hiding the menu first", async () => {
        const showModal = vi.fn();
        const hide = vi.fn();
        const note = buildNote({ title: "Note" });
        const onMenuClick = vi.fn();
        const { container } = await mount(
            <div onClick={onMenuClick}>
                <NoteInfoItem
                    note={note} showModal={showModal}
                    dropdownRef={{ current: { hide } as never }}
                />
            </div>
        );
        const links = container.querySelectorAll<HTMLElement>(".note-info-content .tn-link");
        links[links.length - 1]?.click();
        expect(hide).toHaveBeenCalledTimes(1);
        expect(showModal).toHaveBeenCalledWith("similarNotes");
        // The click does not reach the menu, which would close on it.
        expect(onMenuClick).not.toHaveBeenCalled();
    });

    it("shows the one dialog asked for", async () => {
        const note = buildNote({ title: "Note" });
        const hide = vi.fn();
        const content = {
            backlinks: ".backlinks-modal",
            notePaths: ".note-paths-modal",
            similarNotes: ".similar-notes-modal .similar-notes-widget"
        } as const;
        for (const [ shown, selector ] of Object.entries(content)) {
            const { container } = await mount(
                <DetailMenuModals
                    note={note} notePath={`root/${note.noteId}`} hoistedNoteId="root"
                    shown={shown as keyof typeof content} hide={hide}
                />
            );
            expect(container.querySelectorAll(".modal")).toHaveLength(1);
            expect(container.querySelector(selector)).not.toBeNull();
        }
        const { container } = await mount(
            <DetailMenuModals
                note={note} notePath={null} hoistedNoteId="root" shown={undefined} hide={hide}
            />
        );
        expect(container.querySelector(".modal")).toBeNull();
    });
});
