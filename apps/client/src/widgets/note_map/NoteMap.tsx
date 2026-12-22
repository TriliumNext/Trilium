import "./NoteMap.css";

import {
    DEFAULT_LINK_MAP_DEPTH, LINK_MAP_DEPTHS, type LinkMapDepth, toLinkMapDepth
} from "@triliumnext/commons/src/lib/server_api.js";
import ForceGraph from "force-graph";
import { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import type NoteContext from "../../components/note_context";
import FNote from "../../entities/fnote";
import link_context_menu from "../../menus/link_context_menu";
import hoisted_note from "../../services/hoisted_note";
import { resolveIconGlyphs, warmIconFonts } from "../../services/icon_glyphs";
import { t } from "../../services/i18n";
import { isMobile } from "../../services/utils";
import Button from "../react/Button";
import { FormDropdownDivider, FormListHeader, FormListItem, FormListToggleableItem } from "../react/FormList";
import { useElementSize } from "../react/hooks/dom";
import { useTriliumEvent } from "../react/hooks/events";
import { useNote, useNoteLabel, useNoteLabelBoolean, useNoteLabelInt, useNoteProperty } from "../react/hooks/note";
import { useColorScheme } from "../react/hooks/options";
import { useEffectiveReadOnly } from "../react/hooks/note_context";
import NoItems from "../react/NoItems";
import OverlayControlGroup, { OverlayControlButton, OverlayControlDropdown, ZoomControls } from "../react/OverlayControlGroup";
import Slider from "../react/Slider";
import TechnicalInfo, { type TechnicalFigures, TechnicalInfoToggle, useTechnicalInfoShown } from "../react/TechnicalInfo";
import { ZOOM_STEP } from "../react/zoom_pan";
import {
    loadNotesAndRelations, NoteMapLinkObject, NoteMapNodeObject, NotesAndRelationsData
} from "./data";
import { computeLayout, isLaidOutBeforeShown } from "./layout";
import { CssData, type MapRendering, type MapStats, setupRendering } from "./rendering";
import { isRootedAtCurrentNote, MapType, NoteMapWidgetMode, rgb2hex, toMapType } from "./utils";

/** Maximum number of notes to render in the note map before showing a warning. */
const MAX_NOTES_THRESHOLD = 4_000;

interface NoteMapProps {
    note: FNote;
    widgetMode: NoteMapWidgetMode;
    parentRef: RefObject<HTMLElement | null>;
    /** The note the map starts from when the note names none, in place of the active note's parent. */
    defaultRootNoteId?: string | null;
    /** Opens a clicked note where the map's host shows notes, in place of the active note context. */
    onOpenNote?: (noteId: string) => void;
    /** The note context the map is shown in, which can make a read-only note temporarily editable. */
    noteContext?: NoteContext;
    /** Hides the depth menu, for a static export, which holds the link map at the saved depth only. */
    depthFixed?: boolean;
}

export default function NoteMap({ note, widgetMode, parentRef, defaultRootNoteId, onOpenNote, noteContext, depthFixed }: NoteMapProps) {
    const containerRef = useRef<HTMLDivElement>(null);
    const styleResolverRef = useRef<HTMLDivElement>(null);
    const isLabeledReadOnly = useEffectiveReadOnly(note, noteContext);
    const isReadOnly = isLabeledReadOnly || note.isReadOnlySystemNote;
    const isRootedAtNote = isRootedAtCurrentNote(widgetMode);
    const [ mapType, setMapType ] = useMapType(note, widgetMode, isReadOnly);
    const [ mapRootIdLabel ] = useNoteLabel(note, "mapRootNoteId");
    const [ depth, setDepth ] = useMapDepth(note, isReadOnly, widgetMode === "sidebar" ? 1 : DEFAULT_LINK_MAP_DEPTH);
    /** The depth the map is loaded with, which only the link map has. */
    const loadedDepth = mapType === "rootLinks" ? depth : undefined;
    const [ showsTechnicalInfo, setShowsTechnicalInfo ] = useTechnicalInfoShown();

    const graphRef =
        useRef<ForceGraph<NoteMapNodeObject, NoteMapLinkObject> | undefined>(undefined);
    // Everything the map is drawn in is settled when it is built — the colour of a note of each type,
    // the colour its title is written in, the shadow under it — so a change of theme calls for it to
    // be built again. The hook answers a theme being chosen and, for the themes that follow the
    // system, the system turning the lights off.
    const themeStyle = useColorScheme();
    const containerSize = useElementSize(parentRef);
    const [ fixNodes, setFixNodes ] = useState(false);
    const [ linkDistance, setLinkDistance ] = useState(40);
    const linkDistanceRef = useRef(linkDistance);
    linkDistanceRef.current = linkDistance;
    /** The link distance the shown map was laid out at. */
    const laidOutDistanceRef = useRef<number | undefined>(undefined);
    const [ tooManyNotes, setTooManyNotes ] = useState<number | null>(null);
    /** How much of a large map is laid out, from 0 to 1, while `computeLayout()` runs before it is shown. */
    const [ layoutProgress, setLayoutProgress ] = useState<number | null>(null);
    /** Whether this view ignores the note limit, in place of `#mapShowAllNotes`, set by Show map and on a read-only note. */
    const [ limitOverride, setLimitOverride ] = useState<boolean>();
    const [ showAllNotes, setShowAllNotes ] = useNoteLabelBoolean(note, "mapShowAllNotes");
    const ignoresLimit = limitOverride ?? showAllNotes;
    /** The data the graph is drawing, and the signal aborted when the graph is discarded. */
    const [ shownMap, setShownMap ] = useState<{ data: NotesAndRelationsData; signal: AbortSignal }>();
    const renderingRef = useRef<MapRendering | undefined>(undefined);
    const [ canZoomIn, setCanZoomIn ] = useState(true);
    const [ canZoomOut, setCanZoomOut ] = useState(true);

    const parentNoteId = useParentNoteId(note, noteContext);
    const mapRootId = useMemo(() => {
        if (note.noteId && isRootedAtNote) {
            return note.noteId;
        } else if (mapRootIdLabel === "hoisted") {
            return hoisted_note.getHoistedNoteId();
        } else if (mapRootIdLabel) {
            return mapRootIdLabel;
        }
        return defaultRootNoteId ?? parentNoteId ?? null;
    }, [ note, isRootedAtNote, mapRootIdLabel, defaultRootNoteId, parentNoteId ]);
    const rootTitle = useNoteProperty(useNote(mapRootId), "title") ?? "";

    // Build the note graph instance.
    useEffect(() => {
        const container = containerRef.current;
        if (!container || !mapRootId) return;
        const graph = new ForceGraph<NoteMapNodeObject, NoteMapLinkObject>(container);

        graphRef.current = graph;

        // A fresh graph sizes its canvas to the browser window, and the resize effect below only
        // fires when the container actually changes size — which navigating to another note isn't.
        // Left at the default, the graph centres its content far outside the (much smaller)
        // container's visible area and the map looks empty until something forces a resize.
        const size = parentRef.current?.getBoundingClientRect();
        if (size?.width && size.height) {
            graph.width(size.width).height(size.height);
        }

        // Navigating away mid-load must not let the outgoing note's data land on the new graph.
        let disposed = false;
        const layoutAbort = new AbortController();
        let rendering: MapRendering | undefined;
        const labelValues = (name: string) => note.getLabels(name).map(l => l.value) ?? [];
        const excludeRelations = labelValues("mapExcludeRelation");
        const includeRelations = labelValues("mapIncludeRelation");
        Promise.all([
            loadNotesAndRelations(mapRootId, { excludeRelations, includeRelations, depth: loadedDepth }, mapType),
            // Awaited alongside the notes rather than after them: a canvas asked to draw from a font
            // it does not have yet says nothing and draws tofu, and the map is painted the moment its
            // data lands. Every pack's font, since which of them the map wears is not known until the
            // notes are in hand — and by then there is no waiting left to do.
            warmIconFonts()
        ]).then(([ notesAndRelations ]) => {
            if (disposed || !containerRef.current || !styleResolverRef.current) return;

            // Guard against rendering too many notes which would freeze the browser.
            if (notesAndRelations.nodes.length > MAX_NOTES_THRESHOLD && !ignoresLimit) {
                setTooManyNotes(notesAndRelations.nodes.length);
                return;
            }
            setTooManyNotes(null);

            const cssData = getCssData(containerRef.current, styleResolverRef.current);
            const iconGlyphs = resolveIconGlyphs(notesAndRelations.nodes.map((node) => node.icon), containerRef.current);

            // Configure rendering properties.
            rendering = setupRendering(graph, {
                mapRootId,
                mapType,
                noteIdToSizeMap: notesAndRelations.noteIdToSizeMap,
                cssData,
                notesAndRelations,
                themeStyle,
                widgetMode,
                container,
                iconGlyphs,
                onZoom: (scale) => {
                    setCanZoomIn(scale < graph.maxZoom());
                    setCanZoomOut(scale > graph.minZoom());
                }
            });
            renderingRef.current = rendering;

            // Interaction
            graph
                .onNodeClick((node) => {
                    if (!node.id) return;
                    if (onOpenNote) {
                        onOpenNote(node.id);
                        return;
                    }
                    appContext.tabManager.getActiveContext()?.setNote(node.id);
                    // The map always sends the reader to the pane behind it, never to its own host — so a
                    // map shown in the quick-edit popup has to dismiss it, or it would be left covering the
                    // note it has just gone to. Raised whatever the host: a map anywhere else is behind the
                    // popup's backdrop while that is open, and so cannot be the one being pressed.
                    void appContext.triggerEvent("closePopupEditor", {});
                })
                .onNodeRightClick((node, e) => {
                    if (!node.id) return;
                    link_context_menu.openContextMenu(node.id, e);
                });

            const linkDistance = linkDistanceRef.current;
            const showData = () => {
                graph.d3Force("link")?.distance(linkDistance);
                graph.graphData(notesAndRelations);
                laidOutDistanceRef.current = linkDistance;
                setShownMap({ data: notesAndRelations, signal: layoutAbort.signal });
            };
            if (!isLaidOutBeforeShown(notesAndRelations.nodes.length)) {
                showData();
                return;
            }

            setLayoutProgress(0);
            void computeLayout(notesAndRelations, {
                linkDistance,
                signal: layoutAbort.signal,
                onProgress: (progress) => setLayoutProgress(roundProgress(progress))
            }).then((finished) => {
                if (!finished) return;
                setLayoutProgress(null);
                showData();
                rendering?.frame();
            });
        });

        return () => {
            disposed = true;
            layoutAbort.abort();
            setLayoutProgress(null);
            rendering?.teardown();
            renderingRef.current = undefined;
            setShownMap(undefined);
            // Stops the render loop; without it the discarded graph keeps animating against a
            // detached canvas for the rest of the session.
            graph._destructor();
            container.replaceChildren();
        };
    }, [ note, mapRootId, mapType, loadedDepth, ignoresLimit, themeStyle ]);

    useEffect(() => {
        const graph = graphRef.current;
        if (!graph || !shownMap || shownMap.signal.aborted || laidOutDistanceRef.current === linkDistance) return;
        const { data } = shownMap;
        laidOutDistanceRef.current = linkDistance;
        graph.d3Force("link")?.distance(linkDistance);
        if (!isLaidOutBeforeShown(data.nodes.length)) {
            graph.graphData(data);
            return;
        }

        // The graph does not simulate such a map, so it is laid out again here. The map is redrawn
        // as the notes move, which shows what the slider does while it is dragged.
        const abort = new AbortController();
        const stop = () => abort.abort();
        shownMap.signal.addEventListener("abort", stop);
        graph.autoPauseRedraw(false);
        void computeLayout(data, { linkDistance, signal: abort.signal }).then((finished) => {
            if (finished) graph.autoPauseRedraw(true);
        });
        return () => {
            shownMap.signal.removeEventListener("abort", stop);
            stop();
        };
    }, [ linkDistance, shownMap ]);

    // Setting the canvas size clears it, and Firefox can paint it blank before the graph's next
    // animation frame. `resumeAnimation()` redraws at once, and the layout effect runs before paint.
    useLayoutEffect(() => {
        if (!containerSize || !graphRef.current) return;
        graphRef.current
            .pauseAnimation()
            .width(containerSize.width)
            .height(containerSize.height)
            .resumeAnimation();
    }, [ containerSize?.width, containerSize?.height, mapType ]);

    // Fixing nodes when dragged.
    useEffect(() => {
        graphRef.current?.onNodeDragEnd((node) => {
            if (fixNodes) {
                node.fx = node.x;
                node.fy = node.y;
            } else {
                node.fx = undefined;
                node.fy = undefined;
            }
        });
    }, [ fixNodes, mapType ]);

    useEffect(() => {
        setLimitOverride(undefined);
    }, [ note, mapType, loadedDepth ]);

    return (
        <div className="note-map-widget">
            {/* The sidebar map has no overlay: it is rebuilt for every note it is read for, so pinning and
                link distance would be gone by the next, and its expanded map holds the depth and the
                tree map. */}
            {widgetMode !== "sidebar" && (
                <>
                    <OverlayControlGroup className="note-map-type-controls" placement="top-start" overCanvas>
                        <MapTypeOverlayButtons
                            rootTitle={rootTitle} mapType={mapType} setMapType={setMapType}
                            defaultLinksType={isRootedAtNote ? "rootLinks" : "link"} />
                        <OverlayControlDropdown
                            title={t("common.more_actions")}
                            icon="bx-dots-vertical-rounded"
                            menuIndicator
                        >
                            {mapType !== "tree" && !depthFixed && (
                                <>
                                    <FormListHeader text={t("note_map.scope")} />
                                    <FormListItem
                                        checkable
                                        checked={mapType === "rootLinks"}
                                        description={t("note_map.scope-linked-description", { title: rootTitle })}
                                        onClick={() => setMapType("rootLinks")}
                                    >
                                        {t("note_map.scope-linked")}
                                    </FormListItem>
                                    <FormListItem
                                        checkable
                                        checked={mapType === "link"}
                                        description={t("note_map.scope-subtree-description", { title: rootTitle })}
                                        onClick={() => setMapType("link")}
                                    >
                                        {t("note_map.scope-subtree")}
                                    </FormListItem>
                                    {mapType === "rootLinks" && (
                                        <>
                                            <FormListHeader text={t("note_map.depth")} />
                                            {LINK_MAP_DEPTHS.map((value) => (
                                                <FormListItem
                                                    key={value}
                                                    checkable
                                                    checked={depth === value}
                                                    onClick={() => setDepth(value)}
                                                >
                                                    {getDepthLabel(value)}
                                                </FormListItem>
                                            ))}
                                        </>
                                    )}
                                    <FormDropdownDivider />
                                </>
                            )}
                            <FormListToggleableItem
                                icon="bx bx-tachometer"
                                title={t("note_map.note-limit")}
                                helpTooltip={t("note_map.note-limit-description")}
                                currentValue={!ignoresLimit}
                                onChange={(limited) => {
                                    if (isReadOnly) {
                                        setLimitOverride(!limited);
                                    } else {
                                        setLimitOverride(undefined);
                                        void setShowAllNotes(!limited);
                                    }
                                }}
                            />
                            <FormDropdownDivider />
                            <TechnicalInfoToggle shown={showsTechnicalInfo} onChange={setShowsTechnicalInfo} />
                        </OverlayControlDropdown>
                    </OverlayControlGroup>

                    <OverlayControlGroup className="note-map-layout-controls" placement="bottom-start" overCanvas>
                        <OverlayControlButton
                            icon="bx-lock-alt"
                            title={t("note_map.fix-nodes")}
                            active={fixNodes}
                            onClick={() => setFixNodes(!fixNodes)}
                        />
                        <div className="note-map-link-distance">
                            <Slider
                                min={1} max={100}
                                value={linkDistance} onChange={setLinkDistance}
                                title={t("note_map.link-distance")}
                            />
                        </div>
                    </OverlayControlGroup>

                    {/* The steps stay home on mobile, as on the geo map: the fingers already zoom. */}
                    <OverlayControlGroup className="note-map-zoom-controls" placement="bottom-end" overCanvas>
                        {!isMobile() && (
                            <ZoomControls
                                canZoomIn={canZoomIn}
                                canZoomOut={canZoomOut}
                                onZoomIn={() => renderingRef.current?.zoomBy(ZOOM_STEP)}
                                onZoomOut={() => renderingRef.current?.zoomBy(1 / ZOOM_STEP)}
                            />
                        )}
                        <OverlayControlButton
                            title={t("note_map.fit-to-view")}
                            icon="bx-scan"
                            onClick={() => renderingRef.current?.fitToView()}
                        />
                    </OverlayControlGroup>
                </>
            )}

            {/* What the map is drawn in, asked of the theme — see getCssData. */}
            <div ref={styleResolverRef} class="style-resolver">
                <span class="style-resolver-background" />
                <span class="style-resolver-anchor" />
                <span class="style-resolver-anchor-icon" />
                <span class="style-resolver-accent" />
            </div>
            <div ref={containerRef} className="note-map-container" />

            {showsTechnicalInfo && widgetMode !== "sidebar" && (
                <TechnicalInfo getFigures={() => getMapFigures(renderingRef.current?.getStats())} />
            )}

            {layoutProgress !== null && (
                <NoItems
                    className="note-map-layout-progress"
                    icon="bx bx-network-chart"
                    text={t("note_map.layout-progress", { percent: Math.round(layoutProgress * 100) })}
                    size={widgetMode === "sidebar" ? "small" : "normal"}
                />
            )}

            {tooManyNotes && !ignoresLimit && (
                <NoItems
                    className="note-map-too-many-notes"
                    icon="bx bx-tachometer"
                    text={t("note_map.too-many-notes", { count: tooManyNotes })}
                    size={widgetMode === "sidebar" ? "small" : "normal"}
                >
                    <div className="note-map-too-many-notes-actions">
                        <Button
                            text={t("note_map.show-anyway")}
                            kind="primary"
                            size="small"
                            onClick={() => setLimitOverride(true)}
                        />
                        {!isReadOnly && (
                            <Button
                                text={t("note_map.always-show")}
                                size="small"
                                title={t("note_map.always-show-title")}
                                onClick={() => setShowAllNotes(true)}
                            />
                        )}
                    </div>
                </NoItems>
            )}
        </div>
    );
}

/** What `TechnicalInfo` shows of a map, once it is drawn. */
export function getMapFigures(stats: MapStats | undefined): TechnicalFigures | undefined {
    if (!stats) return undefined;
    const { width, height, dpr, drawTime } = stats;
    return {
        width, height, dpr,
        lines: [
            drawTime !== undefined && t("note_map.technical_info_drawing", { time: drawTime.toFixed(1) }),
            t("note_map.technical_info_notes", { count: stats.notes }),
            t("note_map.technical_info_relations", { count: stats.relations }),
            t("note_map.technical_info_zoom", { zoom: stats.zoom.toFixed(2) })
        ]
    };
}

/** The progress in steps of 5%, so that the map is not rendered again for every slice of the layout. */
function roundProgress(progress: number) {
    return Math.floor(progress * 20) / 20;
}

/**
 * Which view of the note map to draw. A map of the note being read starts on its link map and keeps the
 * reader's choice only while the note is shown, as the note is not a map of its own. A note map
 * note reads its `mapType` label; a read-only one keeps its label, so the reader's choice holds only
 * while the note is shown, as on a shared page.
 */
function useMapType(note: FNote, widgetMode: NoteMapWidgetMode, isReadOnly: boolean): [ MapType, (mapType: MapType) => void ] {
    const [ label, setLabel ] = useNoteLabel(note, "mapType");
    const [ viewedMapType, setViewedMapType ] = useState<MapType>();

    useEffect(() => setViewedMapType(undefined), [ note ]);

    if (isRootedAtCurrentNote(widgetMode)) {
        return [ viewedMapType ?? "rootLinks", setViewedMapType ];
    }

    return isReadOnly
        ? [ viewedMapType ?? toMapType(label), setViewedMapType ]
        : [ toMapType(label), setLabel ];
}

/**
 * How many relations the link map follows away from its root, read from the `mapDepth` label of the
 * note the map belongs to. A read-only note keeps its label, so the reader's choice holds only while
 * the note is shown, as with {@link useMapType}.
 */
function useMapDepth(
    note: FNote, isReadOnly: boolean, defaultDepth: LinkMapDepth
): [ number, (depth: number) => void ] {
    const [ label, setLabel ] = useNoteLabelInt(note, "mapDepth");
    const [ viewedDepth, setViewedDepth ] = useState<number>();

    useEffect(() => setViewedDepth(undefined), [ note ]);

    return isReadOnly
        ? [ viewedDepth ?? toLinkMapDepth(label, defaultDepth), setViewedDepth ]
        : [ toLinkMapDepth(label, defaultDepth), setLabel ];
}

/**
 * The parent note a note map note without `#mapRootNoteId` draws: the parent in the path of its note
 * context while the note is still under it, or else its first parent. A drag in the tree moves the
 * note without changing the path of its note context, so the parent is read again when the
 * branches of the note change.
 */
function useParentNoteId(note: FNote, noteContext: NoteContext | undefined) {
    const [ contextParentNoteId, setContextParentNoteId ] = useState(noteContext?.parentNoteId);
    const [ , setBranchChanges ] = useState(0);
    useEffect(() => setContextParentNoteId(noteContext?.parentNoteId), [ noteContext ]);
    useTriliumEvent("noteSwitched", ({ noteContext: switched }) => {
        if (switched === noteContext) {
            setContextParentNoteId(switched.parentNoteId);
        }
    });
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getBranchRows().some((branch) => branch.noteId === note.noteId)) {
            setBranchChanges((count) => count + 1);
        }
    });

    const parentNoteIds = note.getParentNoteIds();
    if (contextParentNoteId && parentNoteIds.includes(contextParentNoteId)) {
        return contextParentNoteId;
    }
    return parentNoteIds[0];
}

/** The label of a link map depth in the _Depth_ menu group. */
function getDepthLabel(depth: number) {
    if (depth === 1) return t("note_map.depth-direct");
    return t("note_map.depth-up-to", { count: depth });
}

/**
 * The choice between the two views of the note map, as buttons of an `OverlayControlGroup` over the
 * map. _Links_ draws the link map the _Scope_ menu chose last, `defaultLinksType` until one
 * is chosen.
 */
function MapTypeOverlayButtons({ rootTitle, mapType, setMapType, defaultLinksType }: {
    rootTitle: string;
    mapType: MapType;
    setMapType: (mapType: MapType) => void;
    defaultLinksType: MapType;
}) {
    const linksTypeRef = useRef(defaultLinksType);
    if (mapType !== "tree") {
        linksTypeRef.current = mapType;
    }

    return (
        <>
            <OverlayControlButton
                icon="bx-network-chart" title={t("note-map.button-links", { title: rootTitle })}
                active={mapType !== "tree"}
                onClick={() => setMapType(linksTypeRef.current)}
            />
            <OverlayControlButton
                icon="bx-sitemap" title={t("note-map.button-hierarchy", { title: rootTitle })}
                active={mapType === "tree"}
                onClick={() => setMapType("tree")}
            />
        </>
    );
}

/**
 * What the map is drawn in, asked of the theme through elements wearing the colours it is after: a
 * canvas knows nothing of a stylesheet, and a theme is free to have its own idea of any of them.
 */
function getCssData(container: HTMLElement, styleResolver: HTMLElement): CssData {
    const containerStyle = window.getComputedStyle(container);
    const colorOf = (selector: string) => {
        const element = styleResolver.querySelector(selector);
        return element ? rgb2hex(window.getComputedStyle(element).color) : "";
    };

    return {
        fontFamily: containerStyle.fontFamily,
        textColor: rgb2hex(containerStyle.color),
        mutedTextColor: rgb2hex(window.getComputedStyle(styleResolver).color),
        backgroundColor: colorOf(".style-resolver-background"),
        anchorColor: colorOf(".style-resolver-anchor"),
        anchorIconColor: colorOf(".style-resolver-anchor-icon"),
        accentColor: colorOf(".style-resolver-accent")
    };
}
