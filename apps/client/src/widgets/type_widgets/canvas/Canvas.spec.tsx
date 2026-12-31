import type {
    ExcalidrawEmbeddableElement, NonDeleted, NonDeletedExcalidrawElement
} from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI, ExcalidrawProps } from "@excalidraw/excalidraw/types";
import { type ComponentChildren, type RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EventData } from "../../../components/app_context";
import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import trilium_options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { ParentComponent } from "../../react/react_utils";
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
};

const goToLinkExt = vi.hoisted(() => vi.fn((..._args: unknown[]) => true));
vi.mock("../../../services/link", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/link")>()), goToLinkExt
}));
const useCanvasPersistence = vi.hoisted(() => vi.fn());
vi.mock("./persistence", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./persistence")>()), default: useCanvasPersistence
}));
const libraryFiles = vi.hoisted(() => ({ props: vi.fn(), followLibrary: vi.fn() }));
vi.mock("./LibraryFiles", () => ({
    default: (props: object) => {
        libraryFiles.props(props);
        return <span className="mock-library-files" />;
    },
    followLibrary: libraryFiles.followLibrary
}));
vi.mock("./CanvasDrawingMenu", () => ({ CanvasNoteMenu: () => <span className="mock-menu" /> }));
vi.mock("./CanvasToolChooser", () => ({
    default: ({ isDarkCanvas, fullscreen }: {
        isDarkCanvas: boolean;
        fullscreen: { onToggle(): void };
    }) => (
        <button
            className={`mock-tools ${isDarkCanvas ? "dark" : "light"}`}
            onClick={fullscreen.onToggle}
        />
    )
}));

const { CanvasEditor, default: Canvas, getExcalidrawAssetPath } = await import("./Canvas");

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

        await act(async () => browser()?.onHidden());
        expect(browser()?.show).toBe(false);
    });

    it("renders its children inside Excalidraw", async () => {
        const excalidraw = await mount({
            isEmbedded: true,
            children: <span className="excalidraw-child" />
        });

        expect(excalidraw?.querySelector(".excalidraw-child")).not.toBeNull();
    });

    it("offers the library files in every editor that can be edited", async () => {
        const isOffered = (excalidraw?: Element | null) =>
            !!excalidraw?.querySelector(".mock-library-files");
        expect(isOffered(await mount())).toBe(true);
        const root = container.querySelector(".canvas-render");
        expect(libraryFiles.props.mock.lastCall).toEqual([ { apiRef, root } ]);
        expect(isOffered(await mount({ isEmbedded: true }))).toBe(true);
        expect(isOffered(await mount({ isReadOnly: true }))).toBe(false);
    });

    it("reports each change of the library, also in a drawing that saves none", async () => {
        const onLibraryChange = vi.fn();
        const items = [ { id: "l1" } ] as never;
        const update = () => excalidrawProps.mock.lastCall?.[0].onLibraryChange?.(items);
        await mount({ persistence: { onLibraryChange } });
        const root = container.querySelector(".canvas-render");
        update();
        expect(onLibraryChange).toHaveBeenCalledExactlyOnceWith(items);
        expect(libraryFiles.followLibrary)
            .toHaveBeenCalledExactlyOnceWith(apiRef.current, root, items);

        await mount({ isEmbedded: true });
        update();
        expect(libraryFiles.followLibrary).toHaveBeenCalledTimes(2);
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

    it("opens the link of an element in Trilium, with a note path made into a hash", async () => {
        await mount();
        const nativeEvent = new MouseEvent("click");
        const open = (link: string | null) => {
            const event = new CustomEvent("link", { cancelable: true, detail: { nativeEvent } });
            const onLinkOpen = excalidrawProps.mock.lastCall?.[0].onLinkOpen;
            const result = onLinkOpen?.(
                { link } as NonDeletedExcalidrawElement, event as Parameters<typeof onLinkOpen>[1]);
            return { result, isPrevented: event.defaultPrevented };
        };
        expect(open("root/abc")).toEqual({ result: true, isPrevented: true });
        expect(goToLinkExt).toHaveBeenLastCalledWith(nativeEvent, "#root/abc", null);
        open("https://example.com");
        expect(goToLinkExt).toHaveBeenLastCalledWith(nativeEvent, "https://example.com", null);

        goToLinkExt.mockClear();
        expect(open(null)).toEqual({ result: false, isPrevented: false });
        expect(goToLinkExt).not.toHaveBeenCalled();
    });

    it("embeds the note that a link points at, and leaves other links to Excalidraw", async () => {
        await mount();
        const { validateEmbeddable, renderEmbeddable } = excalidrawProps.mock.lastCall?.[0] ?? {};
        const embeddedNoteId = (link: string | null) => {
            const isValid = typeof validateEmbeddable === "function"
                && validateEmbeddable(link ?? "");
            const embed = renderEmbeddable?.(
                { link } as NonDeleted<ExcalidrawEmbeddableElement>, {} as never
            ) as { props: { noteId: string } } | null | undefined;
            return [ isValid, embed && embed.props.noteId ];
        };
        expect(embeddedNoteId("root/parent/abc123")).toEqual([ true, "abc123" ]);
        expect(embeddedNoteId("#root/abc123")).toEqual([ true, "abc123" ]);
        expect(embeddedNoteId("https://example.com/root/abc123")).toEqual([ undefined, null ]);
        expect(embeddedNoteId(null)).toEqual([ undefined, null ]);
    });

    it("keeps a Ctrl+wheel in the canvas, and lets others through", async () => {
        const excalidraw = await mount();
        const onOuterWheel = vi.fn();
        container.addEventListener("wheel", onOuterWheel);
        const wheel = (ctrlKey: boolean) => {
            const event = new WheelEvent("wheel", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "ctrlKey", { value: ctrlKey });
            excalidraw?.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(wheel(true)).toBe(true);
        expect(onOuterWheel).not.toHaveBeenCalled();
        expect(wheel(false)).toBe(false);
        expect(onOuterWheel).toHaveBeenCalledOnce();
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

describe("Canvas", () => {
    const toggleSidebar = vi.fn();
    const updateScene = vi.fn();
    let container: HTMLElement;
    let parent: Component;
    let noteContext: NoteContext;

    beforeEach(() => {
        vi.clearAllMocks();
        trilium_options.load({});
        useCanvasPersistence.mockImplementation((_note, _context, apiRef) => {
            apiRef.current = { toggleSidebar, updateScene };
            return { name: "persisted" };
        });
        parent = new Component();
        noteContext = new NoteContext("ntx");
        container = document.createElement("div");
        document.body.append(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    async function show(labels: { "#readOnly"?: string, "#alwaysLight"?: string } = {}) {
        const note = buildNote({ title: "Canvas", type: "canvas", ...labels });
        await act(async () => {
            render(
                <ParentComponent.Provider value={parent}>
                    <Canvas
                        note={note} noteContext={noteContext} viewScope={undefined} ntxId="ntx"
                        parentComponent={undefined}
                    />
                </ParentComponent.Provider>, container);
        });
        return note;
    }

    it("shows its scene with the tools of Trilium, for viewing when read-only", async () => {
        const isLight = () => container.querySelector(".canvas-render")
            ?.classList.contains("always-light");
        const note = await show();
        expect(useCanvasPersistence.mock.lastCall?.[0]).toBe(note);
        expect(useCanvasPersistence.mock.lastCall?.[4]).toBe(false);
        expect(excalidrawProps.mock.lastCall?.[0])
            .toMatchObject({ name: "persisted", viewModeEnabled: false });
        expect(container.querySelector(".mock-tools")).not.toBeNull();
        expect(container.querySelector(".mock-menu")).not.toBeNull();
        expect(isLight()).toBe(false);

        await show({ "#readOnly": "", "#alwaysLight": "" });
        expect(useCanvasPersistence.mock.lastCall?.[4]).toBe(true);
        expect(excalidrawProps.mock.lastCall?.[0].viewModeEnabled).toBe(true);
        expect(isLight()).toBe(true);

        // A read-only database shows every canvas for viewing.
        trilium_options.load({ databaseReadonly: "true" });
        await show();
        expect(excalidrawProps.mock.lastCall?.[0].viewModeEnabled).toBe(true);
    });

    it("shows its tools on a dark canvas in a dark theme, unless the canvas is always light",
        async () => {
            await show();
            expect(container.querySelector(".mock-tools.light")).not.toBeNull();
            await act(async () => {
                await parent.handleEvent("themeChanged", { themeStyle: "dark" });
            });
            expect(container.querySelector(".mock-tools.dark")).not.toBeNull();
            await show({ "#alwaysLight": "" });
            expect(container.querySelector(".mock-tools.light")).not.toBeNull();
        });

    it("fills the page on an iPad, which has no fullscreen for it", async () => {
        const isFillingPage = () => container.querySelector(".canvas-render")
            ?.classList.contains("canvas-page-fullscreen");
        const userAgent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPad");
        await show();
        expect(isFillingPage()).toBe(false);
        const toggle = () => container.querySelector<HTMLElement>(".mock-tools")?.click();
        act(toggle);
        expect(isFillingPage()).toBe(true);
        act(toggle);
        expect(isFillingPage()).toBe(false);
        userAgent.mockRestore();
    });

    it("opens the search and the picture export of Excalidraw for its own tab only", async () => {
        await show();
        const send = async (ntxId: string) => {
            await parent.handleEvent("findInText", { ntxId } as EventData<"findInText">);
            await parent.handleEvent(
                "showImageExportDialog", { ntxId } as EventData<"showImageExportDialog">);
        };
        await send("other");
        expect(toggleSidebar).not.toHaveBeenCalled();
        expect(updateScene).not.toHaveBeenCalled();
        await send("ntx");
        expect(toggleSidebar).toHaveBeenCalledExactlyOnceWith(
            { name: "default", tab: "search", force: true });
        expect(updateScene).toHaveBeenCalledExactlyOnceWith(
            { appState: { openDialog: { name: "imageExport" } } });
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
