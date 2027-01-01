import "./CanvasToolChooser.css";

import { CaptureUpdateAction, useDevice } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import clsx from "clsx";
import { Fragment, type RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import type { ShortcutHint, ShortcutHintDefinition } from "../../../services/shortcut_hints";
import { isMac, isMobile } from "../../../services/utils";
import ColorPicker from "../../react/ColorPicker";
import {
    FormDropdownDivider, FormListCustomItem, FormListHeader, FormListItem, FormListToggleableItem
} from "../../react/FormList";
import OverlayControlGroup, {
    OverlayControlButton, OverlayControlDropdown, OverlayFullscreenButton, ZoomControls
} from "../../react/OverlayControlGroup";
import { useTriliumOptionBool } from "../../react/hooks/options";
import { useContextualShortcutHints } from "../../react/hooks/shortcuts";
import { ShortcutHintOverlayButton } from "../../shortcut_hints/shortcut_hint_button";
import type { ContentEmbedTool } from "../text/content_embed_tools";
import {
    CanvasTools, getToolIconClass, HELP_COMMAND, INSERT, LIBRARY, LOCK, useExcalidrawTranslation,
    ZOOM_TO_FIT
} from "./CanvasEmbedTools";
import { MAX_ZOOM, MIN_ZOOM } from "./drawing_view";

/** The groups of `CanvasTools` in the bar over the top of the drawing. */
const TOP_GROUPS = new Set([ "lock", "tools" ]);
/**
 * The width of the drawing under which the bar moves `FOLDED_TOOLS` into the menu of shapes. The
 * full bar leaves room for the two buttons at the top end from this width on.
 */
export const COMPACT_WIDTH = 640;
/** The tools of the menu of shapes on a narrow drawing, in its order, apart from the lock. */
const FOLDED_TOOLS = [ "rectangle", "diamond", "ellipse", "arrow", "line", "laser" ];
/** The tools of the menu of shapes that a divider sets apart from those before them. */
const DIVIDED_TOOLS = new Set([ "laser", LOCK ]);
const HISTORY_GROUP = "history";
/** The backgrounds that Excalidraw offers first (`DEFAULT_CANVAS_BACKGROUND_PICKS`). */
const CANVAS_BACKGROUNDS = [ "#ffffff", "#f8f9fa", "#f5faff", "#fffce8", "#fdf8f6" ];
/** The background that Trilium gives a canvas, which shows the note through it. */
const TRANSPARENT = "transparent";

interface CanvasToolChooserProps {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    /** Whether the drawing can be edited, as Excalidraw shows no tools in its view mode. */
    isEditable: boolean;
    /** Whether the dark theme inverts the colors of the drawing, which its swatches follow. */
    isDarkCanvas: boolean;
    /** Whether the note has `#alwaysLight`, which keeps the drawing light in a dark theme. */
    isAlwaysLight: boolean;
    /** Sets `#alwaysLight`, from a switch of the menu that only shows with it. */
    onAlwaysLightChange?: (isAlwaysLight: boolean) => void;
    /** The note of the drawing, which "Note..." does not let it show in itself. */
    noteId?: string;
    /** Whether the drawing fills the screen, and how to toggle it, for a button by the zoom. */
    fullscreen?: { isFullscreen: boolean; onToggle(): void };
}

/** The zoom of the drawing, for the zoom controls. */
interface ZoomState {
    zoom: number;
    hasContent: boolean;
}

/**
 * The tools of a canvas note and the menu with its background, as overlay controls over the top
 * of the drawing, the library and the switch of the properties panel, over the top end, undo and
 * redo, over the bottom start, and the zoom, over the bottom end, in place of the toolbar, the
 * library button, the background of the main menu and the footer buttons of Excalidraw's desktop
 * layout.
 * `CanvasTools` gives them, as it gives the embed toolbar of a drawing in a text note. Renders
 * inside `<Excalidraw>`, for its translations and its layout.
 */
export default function CanvasToolChooser({
    apiRef, isEditable, isDarkCanvas, isAlwaysLight, onAlwaysLightChange, noteId, fullscreen
}: CanvasToolChooserProps) {
    const { t: translate, langCode } = useExcalidrawTranslation();
    const isDesktopLayout = !useDevice().editor.isMobile;
    const elementRef = useRef<HTMLDivElement>(null);
    const rootRef = useRef<HTMLElement | null>(null);
    const tools = useMemo(
        () => new CanvasTools(rootRef, {
            hasNoTool: false, hasMenuCommands: false, hasLibraryButton: true
        }),
        []
    );
    const [ shownTools, setShownTools ] = useState<ContentEmbedTool[]>([]);
    const [ zoomState, setZoomState ] = useState<ZoomState | null>(null);
    const [ background, setBackground ] = useState(TRANSPARENT);
    const [ isCompact, setIsCompact ] = useState(false);
    const [ arePropertiesVisible, setPropertiesVisible ] =
        useTriliumOptionBool("canvasPropertiesVisible");
    useContextualShortcutHints(() => getShortcutHints(shownTools));

    useEffect(() => tools.setTranslate(translate), [ tools, translate, langCode ]);
    useEffect(() => tools.setEditable(isEditable), [ tools, isEditable ]);
    useEffect(() => tools.setNoteId(noteId), [ tools, noteId ]);

    useEffect(() => {
        const root = elementRef.current?.closest<HTMLElement>(".canvas-render");
        const api = apiRef.current;
        if (!isDesktopLayout || !root || !api) return;

        rootRef.current = root;
        const show = () => {
            setShownTools(tools.getTools());
            setZoomState({
                zoom: api.getAppState().zoom.value,
                hasContent: api.getSceneElements().length > 0
            });
        };
        const unsubscribe = tools.subscribe(show);
        const disconnect = tools.connect(api);
        show();
        setBackground(api.getAppState().viewBackgroundColor);
        const unsubscribeBackground = api.onChange((_elements, appState) => {
            setBackground(appState.viewBackgroundColor);
        });
        // `CanvasEmbedTools.css` and `CanvasToolChooser.css` hide Excalidraw's toolbar, history
        // and zoom buttons while the chooser replaces them, and show the properties panel of a
        // narrow drawing (`data-canvas-compact`) across its bottom.
        root.setAttribute("data-canvas-tools", "");
        const resizeObserver = new ResizeObserver(() => {
            const isNarrow = root.clientWidth < COMPACT_WIDTH;
            root.toggleAttribute("data-canvas-compact", isNarrow);
            setIsCompact(isNarrow);
        });
        resizeObserver.observe(root);
        return () => {
            resizeObserver.disconnect();
            root.removeAttribute("data-canvas-tools");
            root.removeAttribute("data-canvas-compact");
            disconnect();
            unsubscribe();
            unsubscribeBackground();
            setZoomState(null);
        };
    }, [ tools, apiRef, isDesktopLayout ]);

    useLayoutEffect(() => {
        const root = elementRef.current?.closest(".canvas-render");
        root?.toggleAttribute("data-canvas-properties-hidden", !arePropertiesVisible);
        return () => root?.removeAttribute("data-canvas-properties-hidden");
    }, [ arePropertiesVisible ]);

    const isShown = isDesktopLayout && isEditable;
    const allTopTools = shownTools.filter(({ group }) => group && TOP_GROUPS.has(group));
    const foldedTools = isCompact ? getFoldedTools(allTopTools) : [];
    const topTools = allTopTools.filter((tool) => !foldedTools.includes(tool));
    const historyTools = shownTools.filter(({ group }) => group === HISTORY_GROUP);
    const libraryTool = shownTools.find(({ id }) => id === LIBRARY);
    const insertTool = shownTools.find(({ id }) => id === INSERT);

    return (
        <div ref={elementRef} className="canvas-tool-chooser">
            {isShown && topTools.length > 0 && (
                <div className="canvas-tool-chooser-tools">
                    {groupTools(topTools).map((group) => (
                        <OverlayControlGroup key={group[0].id} titlePosition="bottom">
                            {group.map((tool) => (
                                <ToolButton key={tool.id} tool={tool} tools={tools} />
                            ))}
                            {group[0].group === "tools" && foldedTools.length > 0 && (
                                <ShapesMenu shownTools={foldedTools} tools={tools} />
                            )}
                        </OverlayControlGroup>
                    ))}
                    {/* As the + and the menu of a handwriting note share a group. */}
                    <OverlayControlGroup titlePosition="bottom">
                        {insertTool && <InsertMenu tool={insertTool} tools={tools} />}
                        <CanvasMenu
                            apiRef={apiRef}
                            background={background}
                            isDarkCanvas={isDarkCanvas}
                            isAlwaysLight={isAlwaysLight}
                            onAlwaysLightChange={onAlwaysLightChange}
                            noteId={noteId}
                        />
                    </OverlayControlGroup>
                </div>
            )}
            {isShown && historyTools.length > 0 && (
                <OverlayControlGroup placement="bottom-start" className="canvas-history" overCanvas>
                    {historyTools.map((tool) => (
                        <ToolButton key={tool.id} tool={tool} tools={tools} />
                    ))}
                </OverlayControlGroup>
            )}
            {isShown && libraryTool && (
                <OverlayControlGroup
                    placement="top-end"
                    className="canvas-library"
                    vertical={isCompact}
                    overCanvas
                >
                    <ToolButton tool={libraryTool} tools={tools} />
                    <OverlayControlButton
                        title={t("canvas.properties")}
                        icon="bx-palette"
                        active={arePropertiesVisible}
                        onClick={() => setPropertiesVisible(!arePropertiesVisible)}
                    />
                </OverlayControlGroup>
            )}
            {isDesktopLayout && zoomState && (
                <OverlayControlGroup placement="bottom-end" className="canvas-zoom" overCanvas>
                    {/* At the leading end of the group, as `SvgZoomControls` holds it. */}
                    {!isMobile() && !isCompact && <ShortcutHintOverlayButton />}
                    {/* The mobile layout zooms with a pinch. */}
                    {!isMobile() && (
                        <ZoomControls
                            percent={zoomState.zoom * 100}
                            canZoomOut={zoomState.zoom > MIN_ZOOM}
                            canZoomIn={zoomState.zoom < MAX_ZOOM}
                            onZoomOut={() => tools.execute("zoomOut")}
                            onZoomIn={() => tools.execute("zoomIn")}
                            onReset={() => tools.execute("resetZoom")}
                        />
                    )}
                    <OverlayControlButton
                        title={t("canvas.zoom_to_fit")}
                        icon="bx-target-lock"
                        disabled={!zoomState.hasContent}
                        onClick={() => tools.execute(ZOOM_TO_FIT)}
                    />
                    {fullscreen && (
                        <OverlayFullscreenButton
                            isFullscreen={fullscreen.isFullscreen}
                            onToggle={fullscreen.onToggle}
                        />
                    )}
                </OverlayControlGroup>
            )}
        </div>
    );
}

/**
 * The menu at the end of the bar, with the background of the canvas and _Always light_, as the
 * menu of a handwriting note holds its paper, and the conversion of a canvas note into one.
 */
function CanvasMenu({
    apiRef, background, isDarkCanvas, isAlwaysLight, onAlwaysLightChange, noteId
}: {
    noteId?: string;
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    background: string;
    isDarkCanvas: boolean;
    isAlwaysLight: boolean;
    onAlwaysLightChange?: (isAlwaysLight: boolean) => void;
}) {
    const { t: translate } = useExcalidrawTranslation();

    return (
        <OverlayControlDropdown
            title={t("common.more_actions")}
            icon="bx-dots-vertical-rounded"
            menuIndicator
        >
            <FormListHeader text={translate("labels.canvasBackground")} />
            <FormListCustomItem>
                <ColorPicker
                    className={clsx("canvas-background-picker", isDarkCanvas && "dark-canvas")}
                    presets={CANVAS_BACKGROUNDS}
                    currentValue={background === TRANSPARENT ? null : background}
                    tooltips={{ clear: t("canvas.background_transparent") }}
                    onChange={(color) => apiRef.current?.updateScene({
                        appState: { viewBackgroundColor: color ?? TRANSPARENT },
                        captureUpdate: CaptureUpdateAction.IMMEDIATELY
                    })}
                />
            </FormListCustomItem>
            {onAlwaysLightChange && (
                <FormListToggleableItem
                    icon="bx bx-sun"
                    title={t("always_light_switch.title")}
                    currentValue={isAlwaysLight}
                    onChange={(value) => onAlwaysLightChange(value)}
                />
            )}
            {noteId && <>
                <FormDropdownDivider />
                <FormListItem
                    icon="bx bx-pencil"
                    onClick={async () => {
                        const files = await import("../handwriting/handwriting_files");
                        await files.convertToHandwriting(noteId);
                    }}
                >
                    {t("note_actions.convert_to_handwriting")}
                </FormListItem>
            </>}
        </OverlayControlDropdown>
    );
}

/** A tool without `children`, as a button. */
function ToolButton({ tool, tools }: { tool: ContentEmbedTool, tools: CanvasTools }) {
    return (
        <OverlayControlButton
            title={tool.label}
            icon={getToolIconClass(tool.id)}
            shortcut={toShortcut(tool.keystroke)}
            active={tool.isOn}
            disabled={tool.isEnabled === false}
            onClick={() => tools.execute(tool.id)}
        />
    );
}

/**
 * The menu of shapes of a narrow drawing, with `shownTools`, the tools that the bar has no room
 * for. As in Excalidraw, the button shows the icon of the tool of the menu that is active.
 */
function ShapesMenu({ shownTools, tools }: { shownTools: ContentEmbedTool[], tools: CanvasTools }) {
    const { t: translate } = useExcalidrawTranslation();
    const activeTool = shownTools.find(({ id, isOn }) => isOn && id !== LOCK);

    return (
        <OverlayControlDropdown
            title={translate("headings.shapes")}
            icon={getToolIconClass(activeTool?.id ?? FOLDED_TOOLS[0]) ?? ""}
            active={!!activeTool}
            menuIndicator
        >
            {shownTools.map((tool, index) => (
                <Fragment key={tool.id}>
                    {index > 0 && DIVIDED_TOOLS.has(tool.id) && <FormDropdownDivider />}
                    <FormListItem
                        iconSvg={tool.icon}
                        checked={tool.isOn}
                        shortcut={toShortcut(tool.keystroke)}
                        disabled={tool.isEnabled === false}
                        onClick={() => tools.execute(tool.id)}
                    >
                        {tool.label}
                    </FormListItem>
                </Fragment>
            ))}
        </OverlayControlDropdown>
    );
}

/** The tools among `topTools` that a narrow drawing moves into the menu of shapes, in its order. */
function getFoldedTools(topTools: ContentEmbedTool[]) {
    return [ ...FOLDED_TOOLS, LOCK ]
        .map((id) => topTools.find((tool) => tool.id === id))
        .filter((tool) => tool !== undefined);
}

/** The "Insert" menu of `tool`, as the + of a handwriting note, with its groups apart. */
function InsertMenu({ tool, tools }: { tool: ContentEmbedTool, tools: CanvasTools }) {
    const children = tool.children ?? [];
    // As in Excalidraw, the button shows the icon of the tool of the menu that is active.
    const activeChild = children.find(({ isOn }) => isOn);

    return (
        <OverlayControlDropdown
            title={tool.label}
            icon={getToolIconClass(activeChild?.id ?? tool.id) ?? ""}
            menuIndicator
        >
            {children.map((child, index) => (
                <Fragment key={child.id}>
                    {index > 0 && child.group !== children[index - 1].group && (
                        <FormDropdownDivider />
                    )}
                    <FormListItem
                        iconSvg={child.icon}
                        checked={child.isOn}
                        shortcut={toShortcut(child.keystroke)}
                        disabled={child.isEnabled === false}
                        onClick={() => tools.execute(child.id)}
                    >
                        {child.label}
                    </FormListItem>
                </Fragment>
            ))}
        </OverlayControlDropdown>
    );
}

/**
 * The shortcut hints of the canvas: the keys of `tools` and of the entries of their menus, in a
 * section per kind, then the key of Excalidraw's own list of shortcuts, which holds the others.
 */
export function getShortcutHints(tools: ContentEmbedTool[]): ShortcutHintDefinition {
    const sections = new Map<string, ShortcutHint[]>();
    const add = (titleKey: string, tool: ContentEmbedTool) => {
        const keys = toShortcut(tool.keystroke);
        if (!keys) return;
        const hints = sections.get(titleKey) ?? [];
        hints.push({ keys: [ keys ], label: tool.label });
        sections.set(titleKey, hints);
    };
    for (const tool of tools) {
        const titleKey = HINT_SECTIONS[tool.group ?? ""];
        if (!titleKey) continue;
        add(titleKey, tool);
        for (const child of tool.children ?? []) {
            add(titleKey, child);
        }
    }

    return [
        ...[ ...sections ].map(([ titleKey, hints ]) => ({ titleKey, hints })),
        ...(HELP_COMMAND.keystroke ? [ {
            hints: [ { keys: [ HELP_COMMAND.keystroke ], labelKey: "canvas.hints.all_shortcuts" } ]
        } ] : [])
    ];
}

/** The section of the shortcut hints that each group of `CanvasTools` goes to, by its title. */
const HINT_SECTIONS: Record<string, string> = {
    lock: "canvas.hints.tools",
    tools: "canvas.hints.tools",
    [INSERT]: "canvas.hints.tools",
    [HISTORY_GROUP]: "canvas.hints.history",
    zoom: "zoom_controls.hints.zoom"
};

/** Splits `tools` into runs of the same group, each run one group of buttons. */
function groupTools(tools: ContentEmbedTool[]) {
    const groups: ContentEmbedTool[][] = [];
    for (const tool of tools) {
        const last = groups.at(-1);
        if (last && last[0].group === tool.group) {
            last.push(tool);
        } else {
            groups.push([ tool ]);
        }
    }
    return groups;
}

/**
 * A keystroke of `CanvasTools`, in CKEditor's notation, where `Ctrl` is Command on a Mac, as
 * `formatShortcut()` reads it, where `Ctrl` is Control.
 */
function toShortcut(keystroke: string | undefined) {
    return isMac() ? keystroke?.replace(/\bCtrl\b/, "Meta") : keystroke;
}
