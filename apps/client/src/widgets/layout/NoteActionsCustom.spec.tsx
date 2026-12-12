import { describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext, { type NoteContextDataMap } from "../../components/note_context";
import { ViewScope } from "../../services/link";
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
