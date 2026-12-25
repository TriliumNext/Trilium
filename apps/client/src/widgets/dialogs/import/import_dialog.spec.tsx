import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component.js";
import tree from "../../../services/tree.js";
import { renderInto } from "../../../test/render.js";
import type { ModalProps } from "../../react/Modal.js";
import { ParentComponent } from "../../react/react_utils.js";
import ImportDialog from "./import_dialog.js";
import type { ImportProviderPanelProps } from "./types.js";

vi.mock("../../../services/i18n.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/i18n.js")>()),
    t: (key: string, values: { title?: string } = {}) =>
        [ key, values.title ].filter(Boolean).join(" ")
}));

vi.mock("../../react/Modal.js", () => ({
    default: ({ children, title, footer, show, helpPageId, onHidden }: ModalProps) => (show ? (
        <div className="modal-stub" data-help={helpPageId}>
            <h5>{title}</h5>
            {children}
            <footer>{footer}</footer>
            <button className="modal-close" onClick={onHidden} />
        </div>
    ) : null)
}));

vi.mock("./index.js", () => {
    const provider = (id: string, group?: string) => ({
        id, group, name: id, icon: "bx", description: "", helpPage: `help-${id}`,
        Panel: ({ parentNoteId, closeDialog, setFooter }: ImportProviderPanelProps) => {
            useEffect(() => {
                setFooter(<button className={`run-${id}`} onClick={closeDialog} />);
                return () => setFooter(null);
            }, [ closeDialog, setFooter ]);
            return <div className="panel-stub">{`${id} into ${parentNoteId}`}</div>;
        }
    });
    return {
        importProviders: [ provider("notion"), provider("files", "local"), provider("keep") ]
    };
});

let container: HTMLElement;
let host: Component;

beforeEach(() => {
    vi.spyOn(tree, "getNoteTitle").mockImplementation(async (noteId) => `title of ${noteId}`);
    host = new Component();
    container = renderInto(
        <ParentComponent.Provider value={host}>
            <ImportDialog />
        </ParentComponent.Provider>
    );
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("the import dialog", () => {
    it("opens on the import of local files, into the note it was asked for", async () => {
        expect(modal()).toBeNull();
        await open("note1");

        expect(modal()?.querySelector("h5")?.textContent)
            .toBe("import.importIntoNoteNamed title of note1");
        expect(panel()).toBe("files into note1");
        expect(selectedCards()).toEqual([ "files" ]);
        expect(modal()?.dataset.help).toBe("help-files");
        // Local files are apart from the grid of services.
        const names = (selector: string) => cards(selector).map((card) => card.textContent?.trim());
        expect(names(".import-provider-local")).toEqual([ "files" ]);
        expect(names(".modal-stub")).toEqual([ "notion", "keep", "files" ]);
    });

    it("shows the panel, the button and the help of the picked source", async () => {
        await open("note1");
        expect(container.querySelector("footer .run-files")).not.toBeNull();
        await pick("keep");

        expect(selectedCards()).toEqual([ "keep" ]);
        expect(panel()).toBe("keep into note1");
        expect(modal()?.dataset.help).toBe("help-keep");
        expect(container.querySelector("footer .run-files")).toBeNull();
        expect(container.querySelector("footer .run-keep")).not.toBeNull();

        // It opens again on the default source, for the other note.
        let answer = (_title: string) => {};
        vi.mocked(tree.getNoteTitle).mockReturnValueOnce(new Promise((resolve) => {
            answer = resolve;
        }));
        await open("note2");
        expect(modal()?.querySelector("h5")?.textContent).toBe("import.importIntoNote");
        await act(async () => answer("title of note2"));
        expect(selectedCards()).toEqual([ "files" ]);
        expect(panel()).toBe("files into note2");
        expect(modal()?.querySelector("h5")?.textContent)
            .toBe("import.importIntoNoteNamed title of note2");
    });

    it.each([
        [ "the cancel button", "footer button" ],
        [ "the panel", "footer .run-files" ],
        [ "the dialog itself", ".modal-close" ]
    ])("is closed by %s", async (_, selector) => {
        await open("note1");
        expect(modal()).not.toBeNull();
        await act(async () => container.querySelector<HTMLElement>(selector)?.click());
        expect(modal()).toBeNull();
    });
});

async function open(noteId: string) {
    await act(async () => {
        await host.handleEvent("showImportDialog", { noteId });
    });
    await act(async () => {});
}

function modal() {
    return container.querySelector<HTMLElement>(".modal-stub");
}

function panel() {
    return container.querySelector(".panel-stub")?.textContent;
}

function cards(selector: string) {
    return [ ...container.querySelectorAll<HTMLElement>(`${selector} .selectable-card`) ];
}

function selectedCards() {
    return cards(".modal-stub")
        .filter((card) => card.matches(".selected"))
        .map((card) => card.textContent?.trim());
}

async function pick(name: string) {
    const card = cards(".modal-stub").find((entry) => entry.textContent?.includes(name));
    if (!card) throw new Error(`The dialog has no ${name}.`);
    await act(async () => card.click());
}
