import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { ComponentChildren } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Renders Excalidraw's own entries by name, and ours as buttons. */
const MainMenu = vi.hoisted(() => Object.assign(
    ({ children }: { children: ComponentChildren }) => <div className="menu">{children}</div>,
    {
        Item: ({ onSelect, children }: { onSelect: () => void; children: ComponentChildren }) => (
            <button type="button" onClick={onSelect}>{children}</button>
        ),
        Separator: () => <hr />,
        DefaultItems: Object.fromEntries([
            "LoadScene", "SaveAsImage", "SearchMenu", "Help", "ClearCanvas",
            "ChangeCanvasBackground", "Socials"
        ]
            .map((name) => [ name, () => <span>{name}</span> ]))
    }
));
const device = vi.hoisted(() => ({ isMobile: false }));
vi.mock("@excalidraw/excalidraw", () => ({
    MainMenu,
    useDevice: () => ({ editor: { isMobile: device.isMobile } }),
    useI18n: () => ({ t: (key: string) => `t:${key}`, langCode: "en" })
}));

const { default: CanvasDrawingMenu, CanvasNoteMenu } = await import("./CanvasDrawingMenu");

describe("CanvasDrawingMenu", () => {
    let container: HTMLElement;
    let toggleSidebar: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        toggleSidebar = vi.fn();
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    async function mount(isEditable: boolean) {
        const apiRef = { current: { toggleSidebar } as unknown as ExcalidrawImperativeAPI };
        await act(async () => {
            render(<CanvasDrawingMenu apiRef={apiRef} isEditable={isEditable} />, container);
        });
        return [ ...container.querySelector(".menu")?.children ?? [] ]
            .map((item) => item.tagName === "HR" ? "|" : item.textContent);
    }

    it("offers opening, exporting, finding, the library and help", async () => {
        expect(await mount(true)).toEqual([
            "LoadScene", "SaveAsImage", "|", "t:search.title", "t:toolBar.library", "Help"
        ]);

        // Its own search entry shows no Ctrl+F, which "Search in note" takes in a drawing.
        const [ search, library ] = container.querySelectorAll("button");
        search?.click();
        expect(toggleSidebar).toHaveBeenLastCalledWith({
            name: "default", tab: "search", force: true
        });
        library?.click();
        expect(toggleSidebar).toHaveBeenLastCalledWith({ name: "default" });
    });

    it("leaves the library out of a drawing that cannot change", async () => {
        expect(await mount(false))
            .toEqual([ "LoadScene", "SaveAsImage", "|", "t:search.title", "Help" ]);
    });
});

describe("CanvasNoteMenu", () => {
    async function getItems(isPhoneLayout: boolean) {
        device.isMobile = isPhoneLayout;
        const container = document.createElement("div");
        await act(async () => {
            render(<CanvasNoteMenu />, container);
        });
        const items = [ ...container.querySelector(".menu")?.children ?? [] ]
            .map((item) => item.tagName === "HR" ? "|" : item.textContent);
        render(null, container);
        return items;
    }

    it("offers Excalidraw's default entries without its links, search and export", async () => {
        // The menu of `CanvasToolChooser` holds the background on the desktop layout.
        expect(await getItems(false)).toEqual([ "LoadScene", "Help", "ClearCanvas" ]);
        expect(await getItems(true)).toEqual([
            "LoadScene", "Help", "ClearCanvas", "ChangeCanvasBackground"
        ]);
    });
});
