import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import LibraryBrowser, {
    type CatalogLibrary, filterLibraries, LIBRARIES_URL
} from "./LibraryBrowser";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// Raises the modal at once, so that it has the Bootstrap instance it closes through.
vi.mock("../../../services/dialog", () => ({
    openDialog: async (dialog: JQuery<HTMLElement>) => dialog
}));

const SHAPES: CatalogLibrary = {
    id: "shapes", name: "Basic shapes", description: "Squares and circles.",
    authors: [ { name: "Ada" } ], source: "ada/shapes.excalidrawlib", preview: "ada/shapes.png",
    updated: "2021-01-01"
};
const CLOUD: CatalogLibrary = {
    id: "cloud", name: "Cloud icons", description: "Servers and storage.",
    authors: [ { name: "Grace" }, { name: "Alan" } ], source: "grace/cloud.excalidrawlib",
    preview: "grace/cloud.png", updated: "2023-05-01"
};

describe("filterLibraries", () => {
    it("keeps the libraries whose name, description or authors hold every word", () => {
        expect(filterLibraries([ SHAPES, CLOUD ], "")).toEqual([ SHAPES, CLOUD ]);
        expect(filterLibraries([ SHAPES, CLOUD ], "cloud")).toEqual([ CLOUD ]);
        expect(filterLibraries([ SHAPES, CLOUD ], "SERVERS grace")).toEqual([ CLOUD ]);
        expect(filterLibraries([ SHAPES, CLOUD ], "ada circles")).toEqual([ SHAPES ]);
        expect(filterLibraries([ SHAPES, CLOUD ], "ada cloud")).toEqual([]);
    });
});

describe("LibraryBrowser", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let catalogFails = false;

    beforeEach(() => {
        catalogFails = false;
        vi.spyOn(console, "error").mockImplementation(() => {});
        fetchMock = vi.fn(async (url: string) => {
            if (url.endsWith("/libraries.json")) {
                return catalogFails
                    ? new Response("", { status: 503 })
                    : Response.json([ SHAPES, CLOUD ]);
            }
            return new Response(new Blob([ `{"library":"${url}"}` ]));
        });
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    async function open(addLibrary = vi.fn(async (_library: Blob) => {})) {
        await act(async () => {
            renderInto(<LibraryBrowser show onHidden={() => {}} addLibrary={addLibrary} />);
        });
        return addLibrary;
    }

    const rows = () => [ ...document.querySelectorAll<HTMLElement>(".excalidraw-library") ];

    it("lists the libraries of the catalog, the latest updated first, and adds one", async () => {
        const addLibrary = await open();
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        expect(fetchMock).toHaveBeenCalledWith(`${LIBRARIES_URL}/libraries.json`);
        expect(rows().map((row) => row.querySelector("strong")?.textContent))
            .toEqual([ "Cloud icons", "Basic shapes" ]);
        expect(rows()[0].querySelector("img")?.getAttribute("src"))
            .toBe(`${LIBRARIES_URL}/libraries/grace/cloud.png`);

        const add = rows()[1].querySelector("button");
        expect(add?.textContent).toContain("canvas.library_browser.add");
        await act(async () => add?.click());
        await vi.waitFor(() => expect(addLibrary).toHaveBeenCalledOnce());
        expect(fetchMock)
            .toHaveBeenCalledWith(`${LIBRARIES_URL}/libraries/ada/shapes.excalidrawlib`);
        expect(await addLibrary.mock.calls[0][0].text()).toContain("ada/shapes.excalidrawlib");
        await vi.waitFor(() => {
            expect(rows()[1].querySelector("button")?.textContent)
                .toContain("canvas.library_browser.added");
        });
        expect(rows()[1].querySelector("button")?.disabled).toBe(true);
    });

    it("keeps its clicks and Escape from closing Excalidraw's sidebar under it", async () => {
        await open();
        const modal = document.querySelector<HTMLElement>(".modal.excalidraw-libraries-dialog");
        expect(modal).not.toBeNull();
        // Excalidraw's `useOutsideClick()` leaves alone a click in such an element.
        expect(modal?.hasAttribute("data-prevent-outside-click")).toBe(true);

        const onDocumentKeyDown = vi.fn();
        document.addEventListener("keydown", onDocumentKeyDown);
        modal?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        modal?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
        document.removeEventListener("keydown", onDocumentKeyDown);
        const keys = onDocumentKeyDown.mock.calls.map(([ e ]) => (e as KeyboardEvent).key);
        expect(keys).toEqual([ "a" ]);
    });

    it("offers to try again when the catalog cannot be loaded", async () => {
        catalogFails = true;
        await open();
        const retry = await vi.waitFor(() => {
            const button = document.querySelector<HTMLButtonElement>(
                ".excalidraw-libraries-dialog .no-items button"
            );
            if (!button) throw new Error("Expected the button to try again.");
            return button;
        });
        expect(document.body.textContent).toContain("canvas.library_browser.load_failed");

        catalogFails = false;
        await act(async () => retry.click());
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
    });
});
