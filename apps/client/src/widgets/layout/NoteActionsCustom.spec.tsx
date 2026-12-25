import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext, { type NoteContextDataMap } from "../../components/note_context";
import * as image from "../../services/image";
import { ViewScope } from "../../services/link";
import * as open from "../../services/open";
import LoadResults from "../../services/load_results";
import server from "../../services/server";
import toast from "../../services/toast";
import tree from "../../services/tree";
import * as utils from "../../services/utils";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import NoteActionsCustom from "./NoteActionsCustom";

vi.mock("../../plugins/plugins", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../plugins/plugins")>(),
    isPluginNoteTypeDrawn: (mime: string) => mime === "text/vnd.abc"
}));

describe("NoteActionsCustom", () => {
    it("offers to copy an image reference only for content it can show, in the note's own view", async () => {
        // The button loads the image service with the first note that offers it.
        const first = renderCopyButton({});
        await vi.waitFor(() => expect(first.querySelector("button.bx-copy")).not.toBeNull());
        expect(renderCopyButton({}).querySelector("button.bx-copy")).not.toBeNull();
        expect(renderCopyButton({ isProtected: true }).querySelector("button.bx-copy")).toBeNull();
        expect(renderCopyButton({}, { viewMode: "attachments" }).querySelector("button.bx-copy")).toBeNull();
        // A plugin note only when its plugin draws it as a picture.
        expect(renderCopyButton({ mime: "text/vnd.abc" }).querySelector("button.bx-copy")).not.toBeNull();
        expect(renderCopyButton({ mime: "text/vnd.widget" }).querySelector("button.bx-copy")).toBeNull();
    });

    it("opens the note type's help over the quick edit popup it stands in", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="_popup-editor" noteContext={fakeContext()} />
            </ParentComponent.Provider>
        );

        const helpButton = container.querySelector<HTMLElement>("button.bx-help-circle");
        expect(helpButton).not.toBeNull();
        helpButton?.click();
        expect(triggerCommand).toHaveBeenCalledWith("openInNestedPopup", { noteIdOrPath: "_help_s1aBHPd79XYj" });
        triggerCommand.mockRestore();
    });

    it("focuses its first button on the File and Image Properties shortcuts only for its own note context", async () => {
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const parent = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteActionsCustom note={note} ntxId="ntx-split-2" noteContext={fakeContext()} />
            </ParentComponent.Provider>
        );
        const firstButton = container.querySelector(".note-actions-custom")?.firstElementChild;
        expect(firstButton).toBeTruthy();

        for (const eventName of [ "toggleRibbonTabFileProperties", "toggleRibbonTabImageProperties" ] as const) {
            (document.activeElement as HTMLElement | null)?.blur();
            await parent.handleEvent(eventName, { ntxId: "ntx-split-1" });
            expect(document.activeElement).not.toBe(firstButton);

            await parent.handleEvent(eventName, { ntxId: "ntx-split-2" });
            expect(document.activeElement).toBe(firstButton);
        }
    });

    it("offers a file or an image a new revision to upload through a hidden file chooser", () => {
        const kinds = [ [ "file", "application/pdf" ], [ "image", "image/png" ] ] as const;
        for (const [ type, mime ] of kinds) {
            const note = buildNote({ title: "Upload", type, mime });
            const container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <NoteActionsCustom note={note} ntxId="ntx" noteContext={fakeContext()} />
                </ParentComponent.Provider>
            );
            const upload = container.querySelector<HTMLButtonElement>("button.bx-folder-open");
            const chooser = container.querySelector<HTMLInputElement>("input[type=file]");
            if (!upload || !chooser) {
                throw new Error(`No upload of a new revision for the ${type} note`);
            }
            expect(upload.disabled).toBe(false);
            const openChooser = vi.spyOn(chooser, "click").mockImplementation(() => {});
            upload.click();
            expect(openChooser).toHaveBeenCalledOnce();
        }

        // A protected note whose content is out of reach takes no new revision.
        const locked = buildNote({ title: "Locked", type: "file", mime: "application/pdf" });
        locked.isProtected = true;
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={locked} ntxId="ntx" noteContext={fakeContext()} />
            </ParentComponent.Provider>
        );
        expect(container.querySelector<HTMLButtonElement>("button.bx-folder-open")?.disabled)
            .toBe(true);
    });

    it("renders the actions that the widgets showing the note publish", () => {
        const note = buildNote({ title: "Sheet", type: "plugin" });
        const noteContext = fakeContext({
            noteActions: { first: <button className="published-first" />, second: <button className="published-second" /> }
        });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="ntx" noteContext={noteContext} />
            </ParentComponent.Provider>
        );

        const published = [ ...container.querySelectorAll(".note-actions-custom > [class^=published-]") ];
        expect(published.map((el) => el.className)).toEqual([ "published-first", "published-second" ]);
    });

    describe("runs its buttons", () => {
        const { tabManager } = appContext;

        afterEach(() => {
            appContext.tabManager = tabManager;
            vi.restoreAllMocks();
        });

        function mount(
            def: Partial<Parameters<typeof buildNote>[0]>,
            note = buildNote({ title: "Note", ...def })
        ) {
            const parent = new Component();
            let container = document.body;
            act(() => {
                container = renderInto(
                    <ParentComponent.Provider value={parent}>
                        <NoteActionsCustom note={note} ntxId="ntx" noteContext={fakeContext()} />
                    </ParentComponent.Provider>
                );
            });
            const button = (icon: string) => container.querySelector<HTMLElement>(`button.${icon}`);
            const click = (icon: string) => act(async () => {
                const found = button(icon);
                if (!found) throw new Error(`No button ${icon}`);
                found.click();
            });
            return { container, note, parent, button, click };
        }

        it("uploads a new revision of an image or a file, and says how it went", async () => {
            const upload = vi.fn();
            // The mocked server has no `upload()`.
            server.upload = upload;
            onTestFinished(() => { Reflect.deleteProperty(server, "upload"); });
            const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
            const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
            const clearCache = vi.spyOn(utils, "clearBrowserCache").mockResolvedValue(undefined);
            const file = new File([ "x" ], "new.png");
            const choose = async (container: HTMLElement) => {
                const input = container.querySelector<HTMLInputElement>("input[type=file]");
                if (!input) throw new Error("expected a file chooser");
                Object.defineProperty(input, "files", { value: [ file ] });
                await act(async () => {
                    input.dispatchEvent(new Event("change", { bubbles: true }));
                });
            };
            const cases = [
                { type: "image", mime: "image/png", url: (id: string) => `images/${id}` },
                { type: "file", mime: "application/zip", url: (id: string) => `notes/${id}/file` }
            ] as const;
            for (const { type, mime, url } of cases) {
                for (const uploaded of [ true, false ]) {
                    showMessage.mockClear();
                    showError.mockClear();
                    upload.mockResolvedValue({ uploaded, message: "too large" });
                    const { container, note } = mount({ type, mime });
                    await choose(container);
                    expect(upload).toHaveBeenLastCalledWith(url(note.noteId), file);
                    await vi.waitFor(() =>
                        expect(uploaded ? showMessage : showError).toHaveBeenCalledTimes(1));
                    expect(uploaded ? showError : showMessage).not.toHaveBeenCalled();
                }
            }
            // The new image keeps the address of the old one.
            expect(clearCache).toHaveBeenCalledTimes(1);
        });

        it("opens and downloads a file, and does not open a protected one", async () => {
            const openNote = vi.spyOn(open, "openNoteExternally").mockResolvedValue(undefined);
            const download = vi.spyOn(open, "downloadFileNote").mockReturnValue(undefined);
            const { note, parent, click } = mount({ type: "file", mime: "application/zip" });
            await click("bx-link-external");
            await vi.waitFor(() =>
                expect(openNote).toHaveBeenCalledWith(note.noteId, "application/zip"));
            await click("bx-download");
            await vi.waitFor(() => expect(download).toHaveBeenCalledWith(note, parent, "ntx"));

            note.isProtected = true;
            const disabled = () => {
                const { container } = mount({}, note);
                return [ "bx-link-external", "bx-download" ].map((icon) =>
                    container.querySelector<HTMLButtonElement>(`button.${icon}`)?.disabled);
            };
            expect(disabled()).toEqual([ true, true ]);
            // The protected session allows the download, but not another program.
            vi.spyOn(note, "isContentAvailable").mockReturnValue(true);
            expect(disabled()).toEqual([ true, false ]);
        });

        it("copies a reference to the note's image, leaving no image behind", async () => {
            let copied: string | null | undefined;
            const copy = vi.spyOn(image, "copyImageReferenceToClipboard")
                .mockImplementation(($wrapper) => { copied = $wrapper.find("img").attr("src"); });
            const { container, note, button, click } = mount({ type: "image", mime: "image/png" });
            await vi.waitFor(() => expect(button("bx-copy")).not.toBeNull());
            await click("bx-copy");
            expect(copy).toHaveBeenCalledTimes(1);
            expect(copied).toContain(`api/images/${note.noteId}/`);
            expect(container.querySelector("img")).toBeNull();
        });

        it("refreshes a render note, and runs only scripts and SQL consoles", async () => {
            const { parent, button, click } = mount({ type: "render", mime: "" });
            const triggerEvent = vi.spyOn(parent, "triggerEvent").mockResolvedValue(undefined);
            await click("bx-refresh");
            expect(triggerEvent).toHaveBeenCalledWith("refreshData", { ntxId: undefined });
            expect(button("bx-play")).toBeNull();

            const script = mount({ type: "code", mime: "application/javascript;env=backend" });
            const triggerCommand = vi.spyOn(script.parent, "triggerCommand")
                .mockReturnValue(undefined);
            expect(script.button("bx-refresh")).toBeNull();
            await script.click("bx-play");
            expect(triggerCommand.mock.calls[0][0]).toBe("runActiveNote");
            expect(mount({ type: "code", mime: "text/css" }).button("bx-play")).toBeNull();
        });

        it("saves a temporary SQL console into a note and opens it, but not one already saved",
            async () => {
            const post = vi.spyOn(server, "post").mockResolvedValue({ notePath: "root/saved" });
            const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
            vi.spyOn(tree, "getNotePathTitle").mockResolvedValue("Saved");
            const setNote = vi.fn();
            appContext.tabManager = {
                getActiveContext: () => ({ setNote })
            } as unknown as typeof tabManager;
            const mime = "text/x-sqlite;schema=trilium";

            // A note outside the root, as the console is until it is saved, is hidden completely.
            const console = mount({ type: "code", mime });
            await console.click("bx-save");
            expect(post).toHaveBeenCalledWith(
                "special-notes/save-sql-console", { sqlConsoleNoteId: console.note.noteId });
            await vi.waitFor(() => expect(setNote).toHaveBeenCalledWith("root/saved"));
            expect(showMessage).toHaveBeenCalledTimes(1);

            const saved = buildNote({ title: "Query", type: "code", mime });
            vi.spyOn(saved, "isHiddenCompletely").mockReturnValue(false);
            const { button } = mount({}, saved);
            expect(button("bx-play")).not.toBeNull();
            expect(button("bx-save")).toBeNull();
        });

        it("withdraws the save button once the SQL console was given a place", async () => {
            const { note, parent, button } =
                mount({ type: "code", mime: "text/x-sqlite;schema=trilium" });
            expect(button("bx-save")).not.toBeNull();
            vi.spyOn(note, "isHiddenCompletely").mockReturnValue(false);
            const reload = (noteId: string) => act(async () => {
                const loadResults = new LoadResults([ {
                    entityName: "branches", entityId: "b",
                    entity: { branchId: "b", noteId, parentNoteId: "root" }
                } as never ]);
                loadResults.addBranch("b", "cid");
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
            await reload("another");
            expect(button("bx-save")).not.toBeNull();
            await reload(note.noteId);
            expect(button("bx-save")).toBeNull();
        });

        it("offers to download the backend log, but no other code note", () => {
            const log = mount({}, buildNote({
                id: "_backendLog", title: "Log", type: "contentWidget"
            }));
            expect(log.button("bx-download")).not.toBeNull();
            expect(mount({ type: "code", mime: "text/plain" }).button("bx-download")).toBeNull();
        });
    });

    it("offers a file's and an image's Download as a button on the desktop, and leaves it to Export on a phone", async () => {
        const downloadIn = async (mobile: boolean, type: "file" | "image") => {
            vi.resetModules();
            vi.doMock("../../services/utils", async (importOriginal) => ({
                ...await importOriginal<typeof import("../../services/utils")>(),
                isMobile: () => mobile
            }));
            const { default: Actions } = await import("./NoteActionsCustom");
            const { buildNote: build } = await import("../../test/easy-froca");
            const { default: Parent } = await import("../../components/component");
            const { ParentComponent: Provider } = await import("../react/react_utils");
            const note = build({ title: "Cat.png", type, mime: type === "image" ? "image/png" : "application/zip" });
            const container = renderInto(
                <Provider.Provider value={new Parent()}>
                    <Actions note={note} ntxId="ntx" noteContext={fakeContext()} />
                </Provider.Provider>
            );
            vi.doUnmock("../../services/utils");
            return container.querySelector(".bx-download");
        };

        for (const type of [ "file", "image" ] as const) {
            expect(await downloadIn(false, type), type).not.toBeNull();
            expect(await downloadIn(true, type), type).toBeNull();
        }
    });

    function fakeContext(contextData: Partial<NoteContextDataMap> = {}, viewScope: ViewScope = { viewMode: "default" }) {
        return {
            viewScope,
            getContextData: (key: keyof NoteContextDataMap) => contextData[key]
        } as unknown as NoteContext;
    }

    /** Renders the actions of a Mermaid diagram, or with `mime` of a plugin note of that type. */
    function renderCopyButton(
        { isProtected = false, mime }: { isProtected?: boolean, mime?: string },
        viewScope: ViewScope = { viewMode: "default" }
    ) {
        const note = mime
            ? buildNote({ title: "Tune", type: "plugin", mime })
            : buildNote({ title: "Diagram", type: "mermaid" });
        note.isProtected = isProtected;
        const noteContext = fakeContext({}, viewScope);

        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="ntx" noteContext={noteContext} />
            </ParentComponent.Provider>
        );
        return container;
    }
});
