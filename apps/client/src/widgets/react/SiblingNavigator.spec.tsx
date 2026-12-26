import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, params?: { title?: string }) => `${key}|${params?.title ?? ""}`
}));

import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import type FAttachment from "../../entities/fattachment";
import type FNote from "../../entities/fnote";
import froca from "../../services/froca";
import type { ViewScope } from "../../services/link";
import type LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "./react_utils";
import SiblingNavigator, {
    attachmentSiblingProvider, noteSiblingProvider, useSiblingKeyboard
} from "./SiblingNavigator";

describe("SiblingNavigator", () => {
    const setNote = vi.fn(async (_notePath: string, _opts?: unknown) => {});
    let isActive: boolean;
    let parent: Component;
    let album: FNote;

    beforeEach(() => {
        setNote.mockClear();
        isActive = true;
        parent = new Component();
        album = buildNote({
            id: "album", title: "Album", children: [
                { id: "one", title: "One", type: "image", mime: "image/png" },
                { id: "text", title: "Text", type: "text" },
                { id: "two", title: "Two", type: "image", mime: "image/png" },
                { id: "three", title: "Three", type: "image", mime: "image/svg+xml" }
            ]
        });
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function contextAt(notePath: string) {
        return { notePath, setNote, isActive: () => isActive } as unknown as NoteContext;
    }

    async function renderFor(
        noteId: string,
        props: Partial<Parameters<typeof SiblingNavigator>[0]> = {}
    ) {
        let host = document.body;
        await settle(() => {
            host = renderInto(
                <ParentComponent.Provider value={parent}>
                    <SiblingNavigator
                        note={froca.notes[noteId]} noteContext={contextAt(`root/album/${noteId}`)}
                        previousTooltipI18nKey="previous" nextTooltipI18nKey="next" {...props}
                    />
                </ParentComponent.Provider>
            );
        });
        return host;
    }

    /** Runs `action`, then lets the siblings load, which its effects start. */
    const settle = async (action: () => unknown) => {
        await act(async () => { await action(); });
        await act(async () => {
            for (let i = 0; i < 10; i++) {
                await Promise.resolve();
            }
        });
    };
    const position = (host: HTMLElement) =>
        host.querySelector(".sibling-navigator-index")?.textContent;
    const button = (host: HTMLElement, icon: string) => {
        const element = host.querySelector<HTMLButtonElement>(`.bx-chevron-${icon}`);
        if (!element) throw new Error(`No ${icon} button`);
        return element;
    };
    const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        act(() => { target.dispatchEvent(event); });
        return event.defaultPrevented;
    };

    it("moves between the siblings of the same type, around the ends", async () => {
        const host = await renderFor("one");
        expect(position(host)).toBe("1/3");
        const titles = [ "left", "right" ].map((side) => {
            const element = button(host, side);
            return element.getAttribute("aria-label") ?? element.title;
        });
        expect(titles).toEqual([ "previous|Three", "next|Two" ]);

        act(() => button(host, "left").click());
        act(() => button(host, "right").click());
        expect(setNote.mock.calls).toEqual([ [ "root/album/three" ], [ "root/album/two" ] ]);

        // The only text note of the album has nothing to move to.
        expect((await renderFor("text")).querySelector(".sibling-navigator")).toBeNull();
        expect((await renderFor("one", { note: undefined }))
            .querySelector(".sibling-navigator")).toBeNull();
    });

    it("moves on the keys of its active tab, and leaves the others to the page", async () => {
        const host = await renderFor("two", { extraNextKeys: [ "Space" ] });
        const paths = () => setNote.mock.calls.splice(0).map(([ path ]) => path);

        for (const code of [ "PageUp", "PageDown", "Home", "End", "Space" ]) {
            expect(press({ code }), code).toBe(true);
        }
        expect(paths()).toEqual([
            "root/album/one", "root/album/three", "root/album/one", "root/album/three",
            "root/album/three"
        ]);

        expect(press({ code: "KeyA" })).toBe(false);
        expect(press({ code: "PageDown", ctrlKey: true })).toBe(false);
        const input = host.appendChild(document.createElement("input"));
        expect(press({ code: "PageDown" }, input)).toBe(false);
        expect(press({ code: "Space" }, button(host, "left"))).toBe(false);
        // A key that something else has answered.
        const answer = (event: Event) => event.preventDefault();
        host.addEventListener("keydown", answer);
        press({ code: "PageDown" }, host);
        host.removeEventListener("keydown", answer);
        isActive = false;
        expect(press({ code: "PageDown" })).toBe(false);
        expect(paths()).toEqual([]);
    });

    it("keeps the keys to the element it is scoped to, whatever the active tab", async () => {
        isActive = false;
        const target = document.body.appendChild(document.createElement("button"));
        await renderFor("one", { keyboardTarget: { current: target } });

        expect(press({ code: "PageDown" })).toBe(false);
        target.focus();
        expect(press({ code: "PageDown" })).toBe(true);
        expect(setNote.mock.calls).toEqual([ [ "root/album/two" ] ]);
        target.remove();
    });

    it("leaves Home and End to a host that seeks with them", async () => {
        const navigation = {
            index: 1, total: 2, previousId: "a", nextId: "b", previousTitle: "", nextTitle: "",
            navigatePrevious: vi.fn(), navigateNext: vi.fn(),
            navigateFirst: vi.fn(), navigateLast: vi.fn()
        };
        function Host() {
            useSiblingKeyboard(navigation, undefined, undefined, [], [], { edgeKeys: false });
            return null;
        }
        act(() => { renderInto(<Host />); });

        expect([ "Home", "End", "PageDown" ].map((code) => press({ code })))
            .toEqual([ false, false, true ]);
        expect(navigation.navigateNext).toHaveBeenCalledOnce();
        expect(navigation.navigateFirst).not.toHaveBeenCalled();
        expect(navigation.navigateLast).not.toHaveBeenCalled();
    });

    it("loads the siblings again when they change, and drops them when that fails", async () => {
        const host = await renderFor("one");
        const getChildNotes = vi.spyOn(album, "getChildNotes");
        const children = [ "one", "two" ].map((noteId) => froca.notes[noteId]);
        getChildNotes.mockResolvedValue(children);

        const changes = (branchParent: string, noteIds: string[]) => ({
            getBranchRows: () => [ { parentNoteId: branchParent } ],
            getNoteIds: () => noteIds
        } as unknown as LoadResults);
        const reload = (loadResults: LoadResults) => settle(
            () => parent.handleEvent("entitiesReloaded", { loadResults }));

        await reload(changes("elsewhere", [ "text" ]));
        expect(position(host)).toBe("1/3");
        await reload(changes("elsewhere", [ "two" ]));
        expect(position(host)).toBe("1/2");

        getChildNotes.mockResolvedValue([ ...children ].reverse());
        await reload(changes("album", []));
        expect(position(host)).toBe("2/2");

        getChildNotes.mockRejectedValue(new Error("offline"));
        await settle(() => parent.handleEvent("frocaReloaded", {}));
        expect(host.querySelector(".sibling-navigator")).toBeNull();
    });

    it("ignores the siblings of a note left before they fail to load", async () => {
        let fail = () => {};
        vi.spyOn(album, "getChildNotes").mockReturnValueOnce(new Promise((_, reject) => {
            fail = () => reject(new Error("offline"));
        }));
        let host = document.body;
        buildNote({
            id: "other", title: "Other", children: [
                { id: "left", title: "Left", type: "image", mime: "image/png" },
                { id: "right", title: "Right", type: "image", mime: "image/png" }
            ]
        });
        const show = (notePath: string) => settle(() => {
            const navigator = (
                <ParentComponent.Provider value={parent}>
                    <SiblingNavigator
                        note={froca.notes[notePath.split("/").at(-1) ?? ""]}
                        noteContext={contextAt(notePath)}
                        previousTooltipI18nKey="previous" nextTooltipI18nKey="next"
                    />
                </ParentComponent.Provider>
            );
            if (host === document.body) host = renderInto(navigator);
            else render(navigator, host);
        });
        await show("root/album/one");
        expect(position(host)).toBeUndefined();
        await show("root/other/left");
        expect(position(host)).toBe("1/2");
        await settle(fail);
        expect(position(host)).toBe("1/2");
    });

    it("moves between the attachments of the same role over an attachment", async () => {
        const attachments = [
            { attachmentId: "a1", role: "image", title: "First", mime: "image/png" },
            { attachmentId: "a2", role: "file", title: "Paper", mime: "application/pdf" },
            { attachmentId: "a3", role: "image", title: "Last", mime: "image/svg+xml" }
        ] as FAttachment[];
        const note = album;
        note.attachments = attachments;
        vi.spyOn(note, "getAttachments").mockResolvedValue(attachments);
        const viewScope: ViewScope = { viewMode: "attachments", attachmentId: "a1" };
        const noteContext = contextAt("root/album");

        const host = await renderFor("album", { noteContext, viewScope });
        expect(position(host)).toBe("1/2");
        act(() => button(host, "right").click());
        expect(setNote).toHaveBeenCalledWith("root/album", {
            viewScope: { viewMode: "attachments", attachmentId: "a3" }
        });

        const provider = attachmentSiblingProvider(
            note, noteContext, viewScope, { mimePrefix: "image/svg" });
        expect(await provider.loadSiblings()).toEqual([ { id: "a3", title: "Last" } ]);
        const rows = (ownerId: string) => (
            { getAttachmentRows: () => [ { ownerId } ] } as unknown as LoadResults);
        expect([ "album", "one" ].map((id) => provider.shouldRefresh(rows(id), [])))
            .toEqual([ true, false ]);
        expect(await attachmentSiblingProvider(undefined, noteContext, viewScope).loadSiblings())
            .toEqual([]);
    });

    it("narrows the notes by type and MIME type, and has none for a note without a parent",
        async () => {
        const note = froca.notes.one;
        const svgs = noteSiblingProvider(note, contextAt("root/album/one"), {
            mimePrefix: "image/svg"
        });
        expect(await svgs.loadSiblings()).toEqual([ { id: "three", title: "Three" } ]);
        const texts = noteSiblingProvider(note, contextAt("root/album/one"), { type: "text" });
        expect(await texts.loadSiblings()).toEqual([ { id: "text", title: "Text" } ]);

        const orphan = noteSiblingProvider(note, contextAt("one"));
        expect(await orphan.loadSiblings()).toEqual([]);
        expect(orphan.shouldRefresh({} as LoadResults, [ "one" ])).toBe(false);
        orphan.navigateTo("two");
        expect(setNote).not.toHaveBeenCalled();
    });
});
