import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import { type ComponentChildren, type RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasEditorProps } from "./Canvas";

const excalidrawProps = vi.fn((_props: ExcalidrawProps) => undefined);
const options = vi.hoisted(() => ({ canvasThinStroke: false }));
vi.mock("@excalidraw/excalidraw", () => ({
    Excalidraw: (props: ExcalidrawProps) => {
        excalidrawProps(props);
        return (
            <div className="mock-excalidraw excalidraw-container">
                {props.children as ComponentChildren}
            </div>
        );
    }
}));
vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useTriliumOption: () => [ "en" ],
    useTriliumOptionBool: (name: keyof typeof options) => [ options[name] ]
}));

const libraryBrowserProps = vi.fn((_props: LibraryBrowserProps) => undefined);
vi.mock("./LibraryBrowser", () => ({
    default: (props: LibraryBrowserProps) => {
        libraryBrowserProps(props);
        return null;
    }
}));
type LibraryBrowserProps = {
    show: boolean;
    onHidden(): void;
    addLibrary(library: Promise<Blob>): Promise<void>;
};

const { CanvasEditor, getExcalidrawAssetPath } = await import("./Canvas");

describe("CanvasEditor", () => {
    let container: HTMLElement;
    let refresh: ReturnType<typeof vi.fn>;
    let apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    /** The position of the container as Excalidraw last read it; happy-dom places it at 0, 0. */
    let offsets: { offsetLeft: number; offsetTop: number };

    beforeEach(() => {
        excalidrawProps.mockClear();
        options.canvasThinStroke = false;
        offsets = { offsetLeft: 0, offsetTop: 0 };
        refresh = vi.fn(() => {
            offsets = { offsetLeft: 0, offsetTop: 0 };
        });
        apiRef = {
            current: { refresh, getAppState: () => offsets } as unknown as ExcalidrawImperativeAPI
        };
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    async function mount(props: Partial<CanvasEditorProps> = {}) {
        await act(async () => {
            render(
                <CanvasEditor
                    apiRef={apiRef}
                    isReadOnly={false}
                    colorScheme="light"
                    persistence={{}}
                    {...props}
                />,
                container
            );
        });
        const excalidraw = container.querySelector(".canvas-render .mock-excalidraw");
        expect(excalidraw).not.toBeNull();
        return excalidraw;
    }

    function point(target: Element | null) {
        for (const type of [ "pointerover", "pointermove" ]) {
            target?.dispatchEvent(new PointerEvent(type, { bubbles: true }));
        }
    }

    it("reads its position again before pointer input or a drop, not on scroll", async () => {
        const excalidraw = await mount({ isEmbedded: true });
        point(excalidraw);
        expect(refresh).not.toHaveBeenCalled();

        // The note scrolled, so the position that Excalidraw read last is out of date.
        for (const type of [ "pointerover", "pointermove", "pointerdown", "dragover" ]) {
            offsets = { offsetLeft: 0, offsetTop: 120 };
            excalidraw?.dispatchEvent(new Event(type, { bubbles: true }));
        }
        expect(refresh).toHaveBeenCalledTimes(4);
        expect(excalidrawProps).toHaveBeenLastCalledWith(
            expect.objectContaining({ detectScroll: false })
        );
    });

    it("leaves the position to Excalidraw in a canvas note, which does not move", async () => {
        const excalidraw = await mount();
        offsets = { offsetLeft: 0, offsetTop: 120 };
        point(excalidraw);

        expect(refresh).not.toHaveBeenCalled();
        expect(excalidrawProps).toHaveBeenLastCalledWith(expect.objectContaining({ detectScroll: false }));
    });

    it("opens Trilium's list of libraries in place of libraries.excalidraw.com", async () => {
        const updateLibrary = vi.fn(async () => []);
        apiRef.current = { ...apiRef.current, updateLibrary } as unknown as ExcalidrawImperativeAPI;
        const excalidraw = await mount({
            children: (
                <a className="library-menu-browse-button" href="https://libraries.excalidraw.com">
                    <span>Browse</span>
                </a>
            )
        });
        const browser = () => libraryBrowserProps.mock.lastCall?.[0];
        expect(browser()?.show).toBe(false);

        // Other clicks in the drawing are Excalidraw's.
        await act(async () => {
            excalidraw?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        expect(browser()?.show).toBe(false);

        const link = excalidraw?.querySelector(".library-menu-browse-button span");
        expect(link).not.toBeNull();
        const click = new MouseEvent("click", { bubbles: true, cancelable: true });
        await act(async () => {
            link?.dispatchEvent(click);
        });
        expect(click.defaultPrevented).toBe(true);
        expect(browser()?.show).toBe(true);

        const library = new Blob([ "{}" ]);
        await browser()?.addLibrary(Promise.resolve(library));
        expect(updateLibrary).toHaveBeenCalledExactlyOnceWith({
            libraryItems: library, merge: true, defaultStatus: "published", openLibraryMenu: true
        });

        await act(async () => browser()?.onHidden());
        expect(browser()?.show).toBe(false);
    });

    it("adds a library only to the note it was asked for from", async () => {
        const updateLibrary = vi.fn(async () => []);
        apiRef.current = { ...apiRef.current, updateLibrary } as unknown as ExcalidrawImperativeAPI;
        await mount({ noteId: "canvasA" });
        const addLibrary = libraryBrowserProps.mock.lastCall?.[0].addLibrary;
        expect(addLibrary).toBeDefined();

        let download: (library: Blob) => void = () => {};
        const added = addLibrary?.(new Promise((resolve) => { download = resolve; }));
        // The same editor shows another canvas note before the download ends.
        await mount({ noteId: "canvasB" });
        download(new Blob([ "{}" ]));
        await added;
        expect(updateLibrary).not.toHaveBeenCalled();
    });

    it("renders its children inside Excalidraw", async () => {
        const excalidraw = await mount({
            isEmbedded: true,
            children: <span className="excalidraw-child" />
        });

        expect(excalidraw?.querySelector(".excalidraw-child")).not.toBeNull();
    });

    it("keeps Excalidraw's desktop layout at any size only with `isDesktopLayout`", async () => {
        const getFormFactor = () => excalidrawProps.mock.lastCall?.[0].UIOptions?.getFormFactor;

        await mount({ isDesktopLayout: true });
        const desktopFormFactor = getFormFactor();
        expect(desktopFormFactor?.(320, 200)).toBe("desktop");

        // Excalidraw renders again when a function in `UIOptions` changes.
        await mount({ isDesktopLayout: true, isReadOnly: true });
        expect(getFormFactor()).toBe(desktopFormFactor);

        await mount();
        expect(getFormFactor()).toBeUndefined();
    });

    it("marks the drawing as always light only with `isAlwaysLight`", async () => {
        await mount({ colorScheme: "dark" });
        expect(container.querySelector(".canvas-render")?.classList.contains("always-light")).toBe(false);

        await mount({ colorScheme: "dark", isAlwaysLight: true });
        expect(container.querySelector(".canvas-render")?.classList.contains("always-light")).toBe(true);
        expect(excalidrawProps).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "dark" }));
    });

    it("passes the limits of the view to Excalidraw", async () => {
        const constrainView = vi.fn();
        await mount({ constrainView });
        expect(excalidrawProps.mock.lastCall?.[0].UIOptions?.constrainView).toBe(constrainView);
    });

    it("draws a pen stroke at half the picked width only while thin strokes are on", async () => {
        const getFactor = () =>
            excalidrawProps.mock.lastCall?.[0].UIOptions?.freedrawStrokeWidthFactor;

        options.canvasThinStroke = true;
        await mount();
        expect(getFactor()).toBe(0.5);

        options.canvasThinStroke = false;
        await mount({ isReadOnly: true });
        expect(getFactor()).toBe(1);
    });

    describe("pickers", () => {
        let showPopover: ReturnType<typeof vi.fn>;

        beforeEach(() => {
            // happy-dom has no Popover API.
            showPopover = vi.fn();
            Object.defineProperty(HTMLElement.prototype, "showPopover", {
                value: showPopover,
                configurable: true
            });
        });

        afterEach(() => {
            Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
        });

        /** Mounts the editor, then opens a picker as Radix does, once Excalidraw has rendered. */
        async function openPicker(props: Partial<CanvasEditorProps>) {
            await mount(props);
            await mount({
                ...props,
                children: <div className="picker" data-radix-popper-content-wrapper="" />
            });
            await act(async () => await Promise.resolve());
            const picker = container.querySelector<HTMLElement>(".picker");
            expect(picker).not.toBeNull();
            return picker;
        }

        it("raises them into the top layer above the panes beside a canvas note (#13037)", async () => {
            const picker = await openPicker({});
            expect(picker?.getAttribute("popover")).toBe("manual");
            expect(showPopover.mock.contexts).toEqual([ picker ]);

            // A picker already raised stays as it is.
            await mount({ children: <div className="picker" data-radix-popper-content-wrapper="" /> });
            await act(async () => await Promise.resolve());
            expect(showPopover).toHaveBeenCalledTimes(1);
        });

        it("leaves them to the drawing in a text note, which places them with its panel", async () => {
            const picker = await openPicker({ isEmbedded: true });
            expect(picker?.hasAttribute("popover")).toBe(false);
            expect(showPopover).not.toHaveBeenCalled();
        });
    });
});

describe("getExcalidrawAssetPath", () => {
    it("joins the page path and the asset directory with a single slash", () => {
        const assetDir = "node_modules/@excalidraw/excalidraw/dist/prod";
        expect(getExcalidrawAssetPath("/")).toBe(`/${assetDir}`);
        expect(getExcalidrawAssetPath("/trilium/")).toBe(`/trilium/${assetDir}`);
        expect(getExcalidrawAssetPath("/trilium")).toBe(`/trilium/${assetDir}`);
    });
});
