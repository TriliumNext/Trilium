import "./CanvasToolChooser.css";

import { useDevice } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Fragment, type RefObject } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { FormDropdownDivider, FormListItem } from "../../react/FormList";
import OverlayControlGroup, {
    OverlayControlButton, OverlayControlDropdown, ZoomControls
} from "../../react/OverlayControlGroup";
import type { ContentEmbedTool } from "../text/content_embed_tools";
import {
    CanvasTools, getToolIconClass, MORE_TOOLS, useExcalidrawTranslation, ZOOM_TO_FIT
} from "./CanvasEmbedTools";
import { MAX_ZOOM, MIN_ZOOM } from "./drawing_view";

/** The groups of `CanvasTools` that the chooser shows, which leaves out undo, redo and zoom. */
const CHOOSER_GROUPS = new Set([ "lock", "tools", MORE_TOOLS ]);

interface CanvasToolChooserProps {
    apiRef: RefObject<ExcalidrawImperativeAPI | null>;
    /** Whether the drawing can be edited, as Excalidraw shows no tools in its view mode. */
    isEditable: boolean;
}

/** The zoom of the drawing, for the zoom controls. */
interface ZoomState {
    zoom: number;
    hasContent: boolean;
}

/**
 * The tools of a canvas note, as overlay controls over the top of the drawing, and its zoom, over
 * the bottom end, in place of the toolbar and the zoom buttons of Excalidraw's desktop layout.
 * `CanvasTools` gives them, as it gives the embed toolbar of a drawing in a text note. Renders
 * inside `<Excalidraw>`, for its translations and its layout.
 */
export default function CanvasToolChooser({ apiRef, isEditable }: CanvasToolChooserProps) {
    const { t: translate, langCode } = useExcalidrawTranslation();
    const isDesktopLayout = !useDevice().editor.isMobile;
    const elementRef = useRef<HTMLDivElement>(null);
    const rootRef = useRef<HTMLElement | null>(null);
    const tools = useMemo(
        () => new CanvasTools(rootRef, { hasNoTool: false, hasMenuCommands: false }),
        []
    );
    const [ shownTools, setShownTools ] = useState<ContentEmbedTool[]>([]);
    const [ zoomState, setZoomState ] = useState<ZoomState | null>(null);

    useEffect(() => tools.setTranslate(translate), [ tools, translate, langCode ]);
    useEffect(() => tools.setEditable(isEditable), [ tools, isEditable ]);

    useEffect(() => {
        const root = elementRef.current?.closest<HTMLElement>(".canvas-render");
        const api = apiRef.current;
        if (!isDesktopLayout || !root || !api) return;

        rootRef.current = root;
        const show = () => {
            setShownTools(tools.getTools().filter(
                ({ group }) => group && CHOOSER_GROUPS.has(group)
            ));
            setZoomState({
                zoom: api.getAppState().zoom.value,
                hasContent: api.getSceneElements().length > 0
            });
        };
        const unsubscribe = tools.subscribe(show);
        const disconnect = tools.connect(api);
        show();
        // `CanvasEmbedTools.css` and `CanvasToolChooser.css` hide Excalidraw's toolbar and zoom
        // buttons while the chooser replaces them.
        root.setAttribute("data-canvas-tools", "");
        return () => {
            root.removeAttribute("data-canvas-tools");
            disconnect();
            unsubscribe();
            setZoomState(null);
        };
    }, [ tools, apiRef, isDesktopLayout ]);

    return (
        <div ref={elementRef} className="canvas-tool-chooser">
            {isDesktopLayout && isEditable && shownTools.length > 0 && (
                <div className="canvas-tool-chooser-tools">
                    {groupTools(shownTools).map((group) => (
                        <OverlayControlGroup key={group[0].id} titlePosition="bottom">
                            {group.map((tool) => (tool.children
                                ? <ToolMenu key={tool.id} tool={tool} tools={tools} />
                                : <OverlayControlButton
                                    key={tool.id}
                                    title={tool.label}
                                    icon={getToolIconClass(tool.id)}
                                    shortcut={tool.keystroke}
                                    active={tool.isOn}
                                    disabled={tool.isEnabled === false}
                                    onClick={() => tools.execute(tool.id)}
                                />
                            ))}
                        </OverlayControlGroup>
                    ))}
                </div>
            )}
            {isDesktopLayout && zoomState && (
                <OverlayControlGroup placement="bottom-end" className="canvas-zoom" overCanvas>
                    <ZoomControls
                        percent={zoomState.zoom * 100}
                        canZoomOut={zoomState.zoom > MIN_ZOOM}
                        canZoomIn={zoomState.zoom < MAX_ZOOM}
                        onZoomOut={() => tools.execute("zoomOut")}
                        onZoomIn={() => tools.execute("zoomIn")}
                        onReset={() => tools.execute("resetZoom")}
                    />
                    <OverlayControlButton
                        title={t("canvas.zoom_to_fit")}
                        icon="bx-target-lock"
                        disabled={!zoomState.hasContent}
                        onClick={() => tools.execute(ZOOM_TO_FIT)}
                    />
                </OverlayControlGroup>
            )}
        </div>
    );
}

/** A tool with `children`, as a button that opens them as a menu, its groups apart. */
function ToolMenu({ tool, tools }: { tool: ContentEmbedTool, tools: CanvasTools }) {
    const children = tool.children ?? [];
    // As in Excalidraw, the button shows the icon of the tool of the menu that is active.
    const activeChild = children.find(({ isOn }) => isOn);

    return (
        <OverlayControlDropdown
            title={tool.label}
            icon={getToolIconClass(activeChild?.id ?? tool.id) ?? ""}
        >
            {children.map((child, index) => (
                <Fragment key={child.id}>
                    {index > 0 && child.group !== children[index - 1].group && (
                        <FormDropdownDivider />
                    )}
                    <FormListItem
                        iconSvg={child.icon}
                        checked={child.isOn}
                        shortcut={child.keystroke}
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
