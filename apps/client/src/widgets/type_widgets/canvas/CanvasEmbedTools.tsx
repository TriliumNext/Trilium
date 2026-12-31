import "./CanvasEmbedTools.css";

import { useI18n } from "@excalidraw/excalidraw";
import type {
    AppState, ExcalidrawImperativeAPI, NormalizedZoomValue, ToolType
} from "@excalidraw/excalidraw/types";
import noToolIcon from "boxicons/svg/regular/bx-block.svg?raw";
import ellipseIcon from "boxicons/svg/regular/bx-circle.svg?raw";
import frameIcon from "boxicons/svg/regular/bx-crop.svg?raw";
import moreActionsIcon from "boxicons/svg/regular/bx-dots-vertical-rounded.svg?raw";
import eraserIcon from "boxicons/svg/regular/bx-eraser.svg?raw";
import textIcon from "boxicons/svg/regular/bx-font.svg?raw";
import fullscreenIcon from "boxicons/svg/regular/bx-fullscreen.svg?raw";
import embeddableIcon from "boxicons/svg/regular/bx-globe.svg?raw";
import imageIcon from "boxicons/svg/regular/bx-image.svg?raw";
import libraryIcon from "boxicons/svg/regular/bx-library.svg?raw";
import linkIcon from "boxicons/svg/regular/bx-link.svg?raw";
import lockIcon from "boxicons/svg/regular/bx-lock-open-alt.svg?raw";
import lineIcon from "boxicons/svg/regular/bx-minus.svg?raw";
import noteIcon from "boxicons/svg/regular/bx-note.svg?raw";
import drawIcon from "boxicons/svg/regular/bx-pencil.svg?raw";
import insertIcon from "boxicons/svg/regular/bx-plus.svg?raw";
import selectionIcon from "boxicons/svg/regular/bx-pointer.svg?raw";
import laserIcon from "boxicons/svg/regular/bx-radio-circle-marked.svg?raw";
import rectangleIcon from "boxicons/svg/regular/bx-rectangle.svg?raw";
import redoIcon from "boxicons/svg/regular/bx-redo.svg?raw";
import arrowIcon from "boxicons/svg/regular/bx-right-arrow-alt.svg?raw";
import mermaidIcon from "boxicons/svg/regular/bx-selection.svg?raw";
import squareIcon from "boxicons/svg/regular/bx-square.svg?raw";
import undoIcon from "boxicons/svg/regular/bx-undo.svg?raw";
import zoomInIcon from "boxicons/svg/regular/bx-zoom-in.svg?raw";
import zoomOutIcon from "boxicons/svg/regular/bx-zoom-out.svg?raw";
import handIcon from "boxicons/svg/solid/bxs-hand.svg?raw";
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

import { t } from "../../../services/i18n";
import toast from "../../../services/toast";
import {
    type ContentEmbedTool,
    type ContentEmbedToolbarItem,
    type ContentEmbedToolProvider,
    needsFullscreenButton,
    showContentEmbedFullscreen
} from "../text/content_embed_tools";
import {
    type CoveredSides, type DrawingView, getBoundedView, getZoomToFitView, MAX_ZOOM, MIN_ZOOM,
    ZOOM_STEP
} from "./drawing_view";
import {
    addNoteElements, createNoteElements, createNoteLinkElement, getMaxImageSize, getViewCenter,
    linkElements
} from "./note_elements";

/** The tools with a button of their own, in the order of their buttons. */
export const MAIN_TOOLS = [
    "hand", "selection", "rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text",
    "eraser", "laser"
] as const satisfies readonly ToolType[];
/** The tools in the "Insert" menu, which add something to the drawing rather than draw. */
export const INSERT_TOOLS = [
    "image", "frame", "embeddable"
] as const satisfies readonly ToolType[];
const TOOLS = [ ...MAIN_TOOLS, ...INSERT_TOOLS ];
export const LOCK = "lock";
/** The button of {@link NO_TOOL}. */
export const NO_TOOL_ID = "noTool";
/**
 * No tool: the custom tool of Excalidraw, which takes nothing from the pointer. `CanvasDrawing`
 * leaves the touch over the drawing to the note with it.
 */
export const NO_TOOL = {
    type: "custom", customType: "none", locked: false, lastActiveTool: null
} as const satisfies AppState["activeTool"];
/** The button that opens the "Insert" menu, as the + of a handwriting note does. */
export const INSERT = "insert";
/** The entry of the "Insert" menu that asks for a note and shows it in an embeddable. */
export const INSERT_NOTE = "insertNote";
/**
 * The entry of the "Insert" menu that asks for a note and links the selected elements to it, or
 * without a selection, adds its title as a text linking to it.
 */
export const INSERT_NOTE_LINK = "insertNoteLink";
/** The button that opens the commands of Excalidraw's main menu, in a drawing without one. */
export const MORE_ACTIONS = "moreActions";
/** The name of Excalidraw's default sidebar, whose tabs are the library and the search. */
export const DEFAULT_SIDEBAR = "default";
export const SEARCH_TAB = "search";
/** Excalidraw's `LIBRARY_SIDEBAR_TAB`. */
const LIBRARY_TAB = "library";
/** The library, a command of the main menu and a button of its own in a canvas note. */
export const LIBRARY = "library";

/**
 * A command of the "Insert" menu, or of the {@link MORE_ACTIONS} menu of a drawing in a text note.
 */
interface MenuCommand {
    id: string;
    /** The key of Excalidraw's translation of the label, such as `search.title`. */
    label: string;
    /** The keystroke that Excalidraw binds to the command. */
    keystroke?: string;
    group: string;
    run(api: ExcalidrawImperativeAPI): void;
}

/** The command that converts a Mermaid diagram, after the tools in the "Insert" menu. */
export const MERMAID_COMMAND: MenuCommand = {
    id: "mermaidToExcalidraw",
    label: "toolBar.mermaidToExcalidraw",
    group: "generate",
    run: (api) => api.updateScene({ appState: { openDialog: { name: "ttd", tab: "mermaid" } } })
};

/** The help of Excalidraw, with its keyboard shortcuts, which a canvas note offers in its menu. */
export const HELP_COMMAND: MenuCommand = {
    id: "help",
    label: "helpDialog.title",
    keystroke: "?",
    group: "canvas",
    run: (api) => api.updateScene({ appState: { openDialog: { name: "help" } } })
};

/**
 * The commands of Excalidraw's main menu, in the {@link MORE_ACTIONS} menu of a drawing in a text
 * note, which has no main menu.
 */
export const MENU_COMMANDS: readonly MenuCommand[] = [
    {
        id: "exportImage",
        label: "buttons.exportImage",
        keystroke: "Ctrl+Shift+E",
        group: "export",
        run: (api) => api.updateScene({ appState: { openDialog: { name: "imageExport" } } })
    },
    {
        id: "searchMenu",
        label: "search.title",
        group: "canvas",
        run: (api) => api.toggleSidebar({ name: DEFAULT_SIDEBAR, tab: SEARCH_TAB, force: true })
    },
    {
        id: LIBRARY,
        label: "toolBar.library",
        group: "canvas",
        run: (api) => api.toggleSidebar({
            name: DEFAULT_SIDEBAR,
            tab: LIBRARY_TAB,
            force: !isLibraryOpen(api.getAppState())
        })
    },
    HELP_COMMAND
];
/** Shows the embed in fullscreen, as the button of its title row does while the title is hidden. */
const FULLSCREEN = "fullscreen";
/** The commands that click Excalidraw's own `button-undo` and `button-redo`. */
export const HISTORY_ACTIONS = [ "undo", "redo" ] as const;

/** The zoom level, which opens a menu with {@link ZOOM_TO_FIT} and Reset zoom. */
const ZOOM_MENU = "zoomMenu";
export const ZOOM_TO_FIT = "zoomToFit";
/** The zoom that each zoom command sets, from the current one. */
export const ZOOMS: Record<string, (zoom: number) => number> = {
    zoomOut: (zoom) => zoom - ZOOM_STEP,
    resetZoom: () => 1,
    zoomIn: (zoom) => zoom + ZOOM_STEP
};

type Tool = typeof TOOLS[number];
type HistoryAction = typeof HISTORY_ACTIONS[number];
/** Excalidraw's `t()`, for a key such as `toolBar.rectangle`. */
export type Translate = (key: string) => string;

/** Boxicons' square turned by 45°, and scaled down to stay inside the box of the icon. */
const diamondIcon = squareIcon.replace(
    "<path ",
    "<path transform=\"translate(12 12) rotate(45) scale(0.8) translate(-12 -12)\" "
);

/**
 * An icon of a tool: its SVG, for the buttons of the embed toolbar, and its boxicons class, for
 * the overlay buttons of a canvas note.
 */
interface ToolIcon {
    svg: string;
    className: string;
}

/** The icons of the tools and commands, for their buttons and their entries in a menu. */
const ICONS: Record<string, ToolIcon> = {
    [LOCK]: { svg: lockIcon, className: "bx-lock-open-alt" },
    [NO_TOOL_ID]: { svg: noToolIcon, className: "bx-block" },
    hand: { svg: handIcon, className: "bxs-hand" },
    selection: { svg: selectionIcon, className: "bx-pointer" },
    rectangle: { svg: rectangleIcon, className: "bx-rectangle" },
    // `CanvasToolChooser.css` turns the glyph as `diamondIcon` does.
    diamond: { svg: diamondIcon, className: "bx-square canvas-tool-diamond" },
    ellipse: { svg: ellipseIcon, className: "bx-circle" },
    arrow: { svg: arrowIcon, className: "bx-right-arrow-alt" },
    line: { svg: lineIcon, className: "bx-minus" },
    freedraw: { svg: drawIcon, className: "bx-pencil" },
    text: { svg: textIcon, className: "bx-font" },
    image: { svg: imageIcon, className: "bx-image" },
    eraser: { svg: eraserIcon, className: "bx-eraser" },
    frame: { svg: frameIcon, className: "bx-crop" },
    embeddable: { svg: embeddableIcon, className: "bx-globe" },
    laser: { svg: laserIcon, className: "bx-radio-circle-marked" },
    [INSERT]: { svg: insertIcon, className: "bx-plus" },
    [MORE_ACTIONS]: { svg: moreActionsIcon, className: "bx-dots-vertical-rounded" },
    [LIBRARY]: { svg: libraryIcon, className: "bx-library" },
    undo: { svg: undoIcon, className: "bx-undo" },
    redo: { svg: redoIcon, className: "bx-redo" },
    [MERMAID_COMMAND.id]: { svg: mermaidIcon, className: "bx-selection" },
    [INSERT_NOTE]: { svg: noteIcon, className: "bx-note" },
    [INSERT_NOTE_LINK]: { svg: linkIcon, className: "bx-link" }
};

/**
 * The labels of the app for tools whose label from Excalidraw does not read as an entry of the
 * "Insert" menu, which names what it inserts, as the + of a handwriting note does.
 */
const LABELS: Partial<Record<Tool, string>> = {
    image: "canvas.insert_image"
};

/** The keys that Excalidraw binds to the tools (`SHAPES`, the lock, the hand, frame and laser). */
const KEYSTROKES: Partial<Record<Tool | typeof LOCK, string>> = {
    [LOCK]: "Q",
    hand: "H",
    selection: "V",
    rectangle: "R",
    diamond: "D",
    ellipse: "O",
    arrow: "A",
    line: "L",
    freedraw: "P",
    text: "T",
    image: "9",
    eraser: "E",
    frame: "F",
    laser: "K"
};

/** The boxicons class of the icon of the tool `id`, for an overlay button. */
export function getToolIconClass(id: string) {
    return ICONS[id]?.className;
}

/** Which tools `CanvasTools` offers beyond those of every drawing. */
export interface CanvasToolsOptions {
    /** {@link NO_TOOL}, which leaves the touch to the note around the drawing. */
    hasNoTool?: boolean;
    /** The commands of Excalidraw's main menu, for a drawing shown without it. */
    hasMenuCommands?: boolean;
    /** The library as a button of its own, which is on while the sidebar shows it. */
    hasLibraryButton?: boolean;
}

interface CanvasEmbedToolsProps {
    /** The element of the drawing, inside the embed whose toolbar shows the tools. */
    rootRef: RefObject<HTMLElement | null>;
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    /** The tools of the drawing, which the drawing adds to the toolbar of its embed. */
    tools: CanvasTools;
    /** Whether the Editable toggle of the embed is on. A read-only drawing offers the zoom only. */
    isEditable: boolean;
}

/**
 * Gives `tools` Excalidraw's tools, undo and redo, and zoom, while Excalidraw shows the drawing.
 * Renders inside `<Excalidraw>`, for its translations.
 */
export default function CanvasEmbedTools({
    rootRef, apiRef, tools, isEditable
}: CanvasEmbedToolsProps) {
    const { t, langCode } = useExcalidrawTranslation();

    useEffect(() => tools.setTranslate(t), [ tools, t, langCode ]);
    useEffect(() => tools.setEditable(isEditable), [ tools, isEditable ]);

    useEffect(() => {
        const root = rootRef.current;
        const api = apiRef.current;
        if (!root || !api) return;

        const disconnect = tools.connect(api);
        // `CanvasDrawing.css` hides Excalidraw's own controls while these replace them.
        root.setAttribute("data-embed-tools", "");
        return () => {
            root.removeAttribute("data-embed-tools");
            disconnect();
        };
    }, [ tools, rootRef, apiRef ]);

    return null;
}

/** Excalidraw's `t()` and language, for a component that renders inside `<Excalidraw>`. */
export function useExcalidrawTranslation() {
    // Excalidraw types the key of `t()` as a union that TypeScript cannot check a string against.
    return useI18n() as unknown as { t: Translate; langCode: string };
}

/**
 * Excalidraw's tools and commands, as buttons of the toolbar of the embed with the drawing. Without
 * Excalidraw, as while the drawing shows as a picture, only fullscreen.
 */
export class CanvasTools implements ContentEmbedToolProvider {
    readonly toolbarTitle = t("note_types.canvas");
    readonly hiddenToolbarItems: readonly ContentEmbedToolbarItem[] = [
        "contentEmbedBoxSizeDropdown", "contentEmbedPositionDropdown"
    ];
    readonly hiddenToolbarItemsWhileEditable: readonly ContentEmbedToolbarItem[] = [
        "toggleContentEmbedEditable"
    ];
    readonly hasEditableFlag = true;
    readonly hasPositions = true;
    private api: ExcalidrawImperativeAPI | null = null;
    private translate: Translate | null = null;
    /** Whether the drawing can be edited, which adds the drawing tools and the history. */
    private isEditable = true;
    /** The note of the drawing, which it cannot show in itself. */
    private noteId: string | undefined;
    private listeners = new Set<() => void>();
    /** The tools as last notified, to notify the listeners only when they change. */
    private shownTools = "";

    constructor(
        private readonly rootRef: RefObject<HTMLElement | null>,
        private readonly options: CanvasToolsOptions = {}
    ) {}

    /** Follows `api` and its undo and redo buttons, until the returned function is called. */
    connect(api: ExcalidrawImperativeAPI) {
        this.api = api;
        const unsubscribe = api.onChange(() => this.update());
        // Excalidraw enables its undo and redo buttons once it renders them again.
        const observer = new MutationObserver(() => this.update());
        const root = this.rootRef.current;
        if (root) {
            observer.observe(root, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: [ "disabled" ]
            });
        }
        this.update();

        return () => {
            unsubscribe();
            observer.disconnect();
            this.api = null;
            this.update();
        };
    }

    setTranslate(translate: Translate) {
        this.translate = translate;
        this.update();
    }

    setEditable(isEditable: boolean) {
        this.isEditable = isEditable;
        this.update();
    }

    setNoteId(noteId: string | undefined) {
        this.noteId = noteId;
    }

    getTools(): ContentEmbedTool[] {
        const api = this.api;
        const appState = api?.getAppState();
        if (!api || !appState) {
            return this.getFullscreenTools();
        }

        const zoomTools = [
            ...this.getZoomTools(appState.zoom.value, api.getSceneElements().length > 0),
            ...this.getFullscreenTools()
        ];
        return this.isEditable
            ? [ ...this.getEditingTools(appState), ...zoomTools ]
            : zoomTools;
    }

    execute(id: string) {
        // The embed covers the drawing with a backdrop until the drawing has the focus.
        const container = this.rootRef.current?.querySelector<HTMLElement>(".excalidraw-container");
        if (container && !container.contains(document.activeElement)) {
            container.focus({ preventScroll: true });
        }

        if (id === FULLSCREEN) {
            showContentEmbedFullscreen(this.rootRef.current);
            return;
        }

        const api = this.api;
        if (!api) return;

        const appState = api.getAppState();
        const getZoom = ZOOMS[id];
        if (getZoom) {
            showView(api, appState, getZoomState(appState, getZoom(appState.zoom.value)));
        } else if (id === ZOOM_TO_FIT) {
            const view = getZoomToFitView(api.getSceneElements(), appState.width, appState.height,
                getCoveredSides(this.rootRef.current));
            if (view) {
                showView(api, appState, view);
            }
        } else if (this.isEditable) {
            this.runEditingTool(api, appState, id);
        }
    }

    subscribe(callback: () => void) {
        this.listeners.add(callback);
        return () => {
            this.listeners.delete(callback);
        };
    }

    private update() {
        const shownTools = JSON.stringify(this.getTools());
        if (shownTools !== this.shownTools) {
            this.shownTools = shownTools;
            for (const listener of this.listeners) {
                listener();
            }
        }
    }

    private t(key: string) {
        return this.translate?.(key) ?? key;
    }

    /** The lock, no tool, the drawing tools, the "Insert" menu, the commands, undo and redo. */
    private getEditingTools(appState: AppState): ContentEmbedTool[] {
        const { activeTool } = appState;
        const { hasNoTool = true, hasMenuCommands = true, hasLibraryButton = false } = this.options;
        return [
            {
                id: LOCK,
                label: this.t("toolBar.lock"),
                icon: ICONS[LOCK].svg,
                keystroke: KEYSTROKES[LOCK],
                isOn: activeTool.locked,
                group: "lock"
            },
            ...(hasNoTool ? [ {
                id: NO_TOOL_ID,
                label: t("canvas.no_tool"),
                icon: ICONS[NO_TOOL_ID].svg,
                isOn: isNoTool(activeTool),
                group: "tools"
            } ] : []),
            ...MAIN_TOOLS.map((type) => this.getTool(type, activeTool, "tools")),
            {
                id: INSERT,
                label: t("canvas.insert"),
                icon: ICONS[INSERT].svg,
                isOn: INSERT_TOOLS.some((type) => activeTool.type === type),
                group: INSERT,
                children: [
                    // What asks for something to insert comes first, as in a handwriting note.
                    this.getTool("image", activeTool),
                    {
                        id: INSERT_NOTE,
                        label: t("canvas.insert_note"),
                        icon: ICONS[INSERT_NOTE].svg
                    },
                    {
                        id: INSERT_NOTE_LINK,
                        label: t("canvas.insert_note_link"),
                        icon: ICONS[INSERT_NOTE_LINK].svg
                    },
                    ...INSERT_TOOLS.filter((type) => type !== "image")
                        .map((type) => this.getTool(type, activeTool)),
                    this.getCommand(MERMAID_COMMAND)
                ]
            },
            ...(hasMenuCommands ? [ {
                id: MORE_ACTIONS,
                label: t("common.more_actions"),
                icon: ICONS[MORE_ACTIONS].svg,
                group: MORE_ACTIONS,
                children: MENU_COMMANDS.map((command) => this.getCommand(command))
            } ] : []),
            this.getHistoryTool("undo"),
            this.getHistoryTool("redo"),
            ...(hasLibraryButton ? [ {
                id: LIBRARY,
                label: this.t("toolBar.library"),
                icon: ICONS[LIBRARY].svg,
                isOn: isLibraryOpen(appState),
                group: LIBRARY
            } ] : [])
        ];
    }

    /** The menu entry of `command`. */
    private getCommand({ id, label, keystroke, group }: MenuCommand): ContentEmbedTool {
        return { id, label: this.t(label), icon: ICONS[id]?.svg, keystroke, group };
    }

    /** The button or the menu entry of the tool `type`, which is on while it is the active tool. */
    private getTool(
        type: Tool, activeTool: AppState["activeTool"], group?: string
    ): ContentEmbedTool {
        return {
            id: type,
            label: LABELS[type] ? t(LABELS[type]) : this.t(`toolBar.${type}`),
            icon: ICONS[type].svg,
            keystroke: KEYSTROKES[type],
            isOn: activeTool.type === type,
            ...(group && { group })
        };
    }

    /**
     * Fullscreen, while the title of the embed is hidden at a box size whose title row has a button
     * for it.
     */
    private getFullscreenTools(): ContentEmbedTool[] {
        if (!needsFullscreenButton(this.rootRef.current?.closest<HTMLElement>(".include-note"))) {
            return [];
        }

        return [
            { id: FULLSCREEN, label: t("common.fullscreen"), icon: fullscreenIcon, group: "zoom" }
        ];
    }

    /**
     * Zoom out, the zoom level with its menu, and zoom in. Zoom to fit is enabled while the drawing
     * `hasContent`.
     */
    private getZoomTools(zoom: number, hasContent: boolean): ContentEmbedTool[] {
        return [
            {
                id: "zoomOut",
                label: this.t("buttons.zoomOut"),
                icon: zoomOutIcon,
                keystroke: "Ctrl+-",
                isEnabled: zoom > MIN_ZOOM,
                group: "zoom"
            },
            {
                id: ZOOM_MENU,
                label: t("canvas.zoom"),
                text: `${Math.round(zoom * 100)}%`,
                class: "canvas-drawing-zoom-level",
                group: "zoom",
                children: [
                    {
                        id: ZOOM_TO_FIT, label: t("canvas.zoom_to_fit"), keystroke: "Shift+1",
                        isEnabled: hasContent
                    },
                    { id: "resetZoom", label: this.t("buttons.resetZoom"), keystroke: "Ctrl+0" }
                ]
            },
            {
                id: "zoomIn",
                label: this.t("buttons.zoomIn"),
                icon: zoomInIcon,
                keystroke: "Ctrl++",
                isEnabled: zoom < MAX_ZOOM,
                group: "zoom"
            }
        ];
    }

    /** Runs the lock, no tool, a drawing tool, a menu command, undo or redo. */
    private runEditingTool(api: ExcalidrawImperativeAPI, appState: AppState, id: string) {
        const command = [ MERMAID_COMMAND, ...MENU_COMMANDS ]
            .find((menuCommand) => menuCommand.id === id);
        if (command) {
            command.run(api);
        } else if (id === "undo" || id === "redo") {
            this.getHistoryButton(id)?.click();
        } else if (id === LOCK) {
            const locked = !appState.activeTool.locked;
            api.updateScene({ appState: { activeTool: { ...appState.activeTool, locked } } });
        } else if (id === INSERT_NOTE) {
            void this.insertNote(api);
        } else if (id === INSERT_NOTE_LINK) {
            void this.linkToNote(api);
        } else if (id === NO_TOOL_ID) {
            api.setActiveTool(NO_TOOL);
        } else if (isTool(id)) {
            api.setActiveTool({ type: id });
        }
    }

    /**
     * Asks for a note and shows it at the middle of the view, selected, as a note dropped from the
     * tree shows: an image note as an image, any other note in an embeddable.
     */
    private async insertNote(api: ExcalidrawImperativeAPI) {
        const drawingNoteId = this.noteId;
        const { default: dialog } = await import("../../../services/dialog");
        const noteId = await dialog.chooseNote({
            title: t("canvas.insert_note_title"), okLabel: t("canvas.insert")
        });
        if (!noteId || !this.isShowing(api, drawingNoteId) || !this.isEditable) return;
        if (noteId === drawingNoteId) {
            toast.showMessage(t("canvas.insert_note_self"));
            return;
        }

        const { x, y } = getViewCenter(api);
        const added = await createNoteElements([ noteId ], x, y, getMaxImageSize(api));
        if (this.isShowing(api, drawingNoteId)) addNoteElements(api, added);
    }

    /**
     * Asks for a note and links the elements selected when asked to it, or without a selection,
     * adds its title at the middle of the view as a text that links to it, selected.
     */
    private async linkToNote(api: ExcalidrawImperativeAPI) {
        const drawingNoteId = this.noteId;
        const selectedIds = new Set(Object.entries(api.getAppState().selectedElementIds)
            .filter(([ , isSelected ]) => isSelected)
            .map(([ id ]) => id));
        const { default: dialog } = await import("../../../services/dialog");
        const noteId = await dialog.chooseNote({
            title: t("canvas.insert_note_link_title"), okLabel: t("canvas.insert_note_link_ok")
        });
        if (!noteId || !this.isShowing(api, drawingNoteId) || !this.isEditable) return;
        if (selectedIds.size) {
            linkElements(api, selectedIds, noteId);
            return;
        }

        const { x, y } = getViewCenter(api);
        const element = await createNoteLinkElement(noteId, x, y, api.getAppState());
        if (this.isShowing(api, drawingNoteId)) {
            addNoteElements(api, { elements: [ element ], files: [] });
        }
    }

    /**
     * Whether the drawing still shows the note it showed when an insertion started. A canvas note
     * loads the next note into the same Excalidraw editor, so the same `api` is not enough.
     */
    private isShowing(api: ExcalidrawImperativeAPI, drawingNoteId: string | undefined) {
        return this.api === api && this.noteId === drawingNoteId;
    }

    /**
     * Undo or redo, enabled while Excalidraw's button is. In a text note, the button undoes and
     * redoes the changes of the note (`DrawingHistory`).
     */
    private getHistoryTool(id: HistoryAction): ContentEmbedTool {
        const button = this.getHistoryButton(id);
        return {
            id,
            label: this.t(`buttons.${id}`),
            icon: ICONS[id].svg,
            keystroke: id === "undo" ? "Ctrl+Z" : "Ctrl+Shift+Z",
            isEnabled: !!button && !button.disabled,
            group: "history"
        };
    }

    /** Excalidraw's undo or redo button, which the canvas layout hides. */
    private getHistoryButton(id: HistoryAction) {
        return this.rootRef.current
            ?.querySelector<HTMLButtonElement>(`[data-testid="button-${id}"]`) ?? null;
    }
}

function isTool(id: string): id is Tool {
    return (TOOLS as readonly string[]).includes(id);
}

/** Whether the default sidebar is open on the library rather than on the search. */
export function isLibraryOpen(appState: AppState) {
    const sidebar = appState.openSidebar;
    return sidebar?.name === DEFAULT_SIDEBAR && sidebar.tab !== SEARCH_TAB;
}

/** Whether `activeTool` is {@link NO_TOOL}. */
export function isNoTool(activeTool: AppState["activeTool"]) {
    return activeTool.type === "custom" && activeTool.customType === NO_TOOL.customType;
}

/**
 * The scroll and the zoom that zoom the view to `zoom` around its center, as Excalidraw's own
 * zoom buttons compute them.
 */
function getZoomState(appState: AppState, zoom: number) {
    const value = Math.min(Math.max(Math.round(zoom * 1e6) / 1e6, MIN_ZOOM), MAX_ZOOM);
    const centerX = appState.width / 2;
    const centerY = appState.height / 2;
    return {
        scrollX: appState.scrollX + centerX / value - centerX / appState.zoom.value,
        scrollY: appState.scrollY + centerY / value - centerY / appState.zoom.value,
        zoom: { value: value as NormalizedZoomValue }
    };
}

/** Shows `view` of the drawing, kept inside the locked image under it, if any. */
function showView(api: ExcalidrawImperativeAPI, appState: AppState, view: DrawingView) {
    const boundedView = getBoundedView(api.getSceneElements(), { ...appState, ...view });
    api.updateScene({ appState: boundedView ?? view });
}

/** Excalidraw's panels that can cover the drawing: the library and the properties panel. */
const PANEL_SELECTOR = ".default-sidebar, .App-menu__left";

/**
 * The width that Excalidraw's panels cover at each side of the drawing in `root`, measured as
 * Excalidraw's `getEditorUIOffsets()` does. A panel across the middle of the drawing, such as the
 * properties sheet of a narrow drawing, covers its bottom instead. A panel that `useSidePanels()`
 * placed beside the drawing covers none.
 */
function getCoveredSides(root: HTMLElement | null): CoveredSides {
    const covered = { left: 0, right: 0, bottom: 0 };
    const drawing = root?.querySelector(".excalidraw-container")?.getBoundingClientRect();
    if (!root || !drawing) return covered;

    const center = (drawing.left + drawing.right) / 2;
    for (const panel of root.querySelectorAll(PANEL_SELECTOR)) {
        const rect = panel.getBoundingClientRect();
        if (!rect.width) continue;

        if (rect.left < center && rect.right > center) {
            covered.bottom = Math.max(covered.bottom, drawing.bottom - rect.top);
        } else if ((rect.left + rect.right) / 2 > center) {
            covered.right = Math.max(covered.right, drawing.right - rect.left);
        } else {
            covered.left = Math.max(covered.left, rect.right - drawing.left);
        }
    }
    return covered;
}
