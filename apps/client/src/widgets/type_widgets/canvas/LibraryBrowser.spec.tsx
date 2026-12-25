import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import LibraryBrowser, {
    type CatalogLibrary, filterLibraries, getStatsKey, LIBRARIES_URL
} from "./LibraryBrowser";

vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) => (
        options ? `${key} ${JSON.stringify(options)}` : key
    ),
    getCurrentLanguage: () => "en"
}));
// The real i18n is not initialized under test; the stub renders the components it wires in.
vi.mock("react-i18next", () => ({
    Trans: ({ i18nKey, components }: {
        i18nKey: string;
        components: Record<string, preact.VNode>;
    }) => (
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
    )
}));
// Raises the modal at once, so that it has the Bootstrap instance it closes through.
vi.mock("../../../services/dialog", () => ({
    openDialog: async (dialog: JQuery<HTMLElement>) => dialog
}));

const SHAPES: CatalogLibrary = {
    name: "Basic shapes", description: "Squares and circles.",
    authors: [ { name: "Ada", url: "https://ada.example" } ], source: "ada/shapes.excalidrawlib",
    preview: "ada/shapes.png", created: "2021-01-01", updated: "2021-01-01"
};
const CLOUD: CatalogLibrary = {
    name: "Cloud icons", description: "Servers and storage.",
    authors: [ { name: "Grace", url: "javascript:alert(1)" }, { name: "Alan" } ],
    source: "grace/cloud.excalidrawlib", preview: "grace/cloud.png",
    created: "2022-03-04", updated: "2023-05-01"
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

describe("getStatsKey", () => {
    it("names a library in stats.json by its path, with dashes and in lower case", () => {
        expect(getStatsKey("youritjang/software-architecture.excalidrawlib"))
            .toBe("youritjang-software-architecture");
        expect(getStatsKey("BjoernKW/UML-ER-library.excalidrawlib"))
            .toBe("bjoernkw-uml-er-library");
    });
});

describe("LibraryBrowser", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let catalogFails = false;
    let statsFail = false;
    let downloadFails = false;
    let catalog: CatalogLibrary[] = [];

    beforeEach(() => {
        catalogFails = false;
        statsFail = false;
        downloadFails = false;
        catalog = [ SHAPES, CLOUD ];
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(console, "warn").mockImplementation(() => {});
        fetchMock = vi.fn(async (url: string) => {
            if (url.endsWith("/stats.json")) {
                return statsFail
                    ? new Response("", { status: 500 })
                    : Response.json({ "ada-shapes": { total: 12345, week: 3 } });
            }
            if (url.endsWith("/libraries.json")) {
                return catalogFails
                    ? new Response("", { status: 503 })
                    : Response.json(catalog);
            }
            return downloadFails
                ? new Response("", { status: 404 })
                : new Response(new Blob([ `{"library":"${url}"}` ]));
        });
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    async function open(addLibrary = vi.fn(async (_library: Promise<Blob>) => {})) {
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
        expect(await (await addLibrary.mock.calls[0][0]).text()).toContain("ada/shapes.excalidrawlib");
        await vi.waitFor(() => {
            expect(rows()[1].querySelector("button")?.textContent)
                .toContain("canvas.library_browser.added");
        });
        expect(rows()[1].querySelector("button")?.disabled).toBe(true);
    });

    it("tells when a library cannot be added, which can be tried again", async () => {
        downloadFails = true;
        await open(vi.fn(async (library: Promise<Blob>) => void await library));
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        const [ row, other ] = rows();
        const add = row.querySelector("button");
        await act(async () => add?.click());
        await vi.waitFor(() => expect(row.querySelector(".excalidraw-library-error"))
            .not.toBeNull());
        expect(other.querySelector(".excalidraw-library-error")).toBeNull();
        expect(add?.disabled).toBe(false);

        downloadFails = false;
        await act(async () => add?.click());
        await vi.waitFor(() => expect(add?.disabled).toBe(true));
        expect(row.querySelector(".excalidraw-library-error")).toBeNull();
    });

    it("filters its libraries, and lists all of them without loading when opened again", async () => {
        const addLibrary = async () => {};
        const show = (isShown: boolean) =>
            <LibraryBrowser show={isShown} onHidden={() => {}} addLibrary={addLibrary} />;
        const container = document.createElement("div");
        document.body.append(container);
        await act(async () => render(show(true), container));
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        const requestCount = fetchMock.mock.calls.length;

        const search = document.querySelector<HTMLInputElement>(".excalidraw-libraries-dialog input");
        expect(search).not.toBeNull();
        await act(async () => {
            if (search) search.value = "nothing like it";
            search?.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(rows()).toHaveLength(0);
        expect(document.querySelector(".excalidraw-libraries-dialog .no-items")).not.toBeNull();

        await act(async () => render(show(false), container));
        await act(async () => render(show(true), container));
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        expect(document.querySelector(".excalidraw-libraries-dialog .no-items")).toBeNull();
        expect(fetchMock).toHaveBeenCalledTimes(requestCount);
        act(() => render(null, container));
    });

    it("shows the authors as links, the downloads and the dates of each library", async () => {
        await open();
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        const [ cloud, shapes ] = rows();

        // An author with a web page links to it; one without one, or with a script, does not.
        const authorLinks = (row: HTMLElement) => [
            ...row.querySelectorAll<HTMLAnchorElement>(".excalidraw-library-details a")
        ].map((link) => [
            link.textContent, link.getAttribute("href"), link.getAttribute("target")
        ]);
        expect(authorLinks(shapes)).toEqual([ [ "Ada", "https://ada.example", "_blank" ] ]);
        expect(authorLinks(cloud)).toEqual([]);
        expect(cloud.textContent).toContain("Grace, Alan");

        // Only libraries that stats.json counts show their downloads.
        expect(shapes.querySelector(".excalidraw-library-downloads")?.textContent)
            .toContain("\"count\":12345");
        expect(cloud.querySelector(".excalidraw-library-downloads")).toBeNull();

        // The update shows only when it is not the day the library was published.
        expect(shapes.textContent)
            .toContain("canvas.library_browser.created {\"date\":\"Jan 1, 2021\"}");
        expect(shapes.textContent).not.toContain("canvas.library_browser.updated");
        expect(cloud.textContent)
            .toContain("canvas.library_browser.updated {\"date\":\"May 1, 2023\"}");

        const source = document.querySelector<HTMLAnchorElement>(".excalidraw-libraries-source a");
        expect(source?.getAttribute("href")).toBe(LIBRARIES_URL);
        expect(source?.getAttribute("target")).toBe("_blank");
    });

    it("tells apart the libraries that the catalog lists without an id", async () => {
        await open();
        await vi.waitFor(() => expect(rows()).toHaveLength(2));

        await act(async () => rows()[1].querySelector("button")?.click());
        await vi.waitFor(() => {
            expect(rows()[1].querySelector("button")?.textContent).toContain("library_browser.added");
        });
        expect(rows()[0].querySelector("button")?.textContent).toContain("library_browser.add");
        expect(rows()[0].querySelector("button")?.textContent).not.toContain("library_browser.added");
    });

    it("lists the libraries without their downloads when the counts cannot be loaded", async () => {
        statsFail = true;
        await open();
        await vi.waitFor(() => expect(rows()).toHaveLength(2));
        expect(document.querySelector(".excalidraw-library-downloads")).toBeNull();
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
