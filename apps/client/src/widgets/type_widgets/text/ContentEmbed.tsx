import clsx from "clsx";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import appContext from "../../../components/app_context";
import linkContextMenu, { type LinkMenuOrigin } from "../../../menus/link_context_menu";
import content_renderer from "../../../services/content_renderer";
import keyboard_actions from "../../../services/keyboard_actions";
import { t } from "../../../services/i18n";
import type { ViewScope } from "../../../services/link";
import { removeIndividualBinding } from "../../../services/shortcuts";
import ActionButton from "../../react/ActionButton";
import { Badge } from "../../react/Badge";
import { ButtonGroup } from "../../react/Button";
import { useFocusWithin, useKeyboardFocus } from "../../react/hooks/dom";
import Icon from "../../react/Icon";
import NoItems from "../../react/NoItems";
import OverlayControlGroup, { OverlayControlButton } from "../../react/OverlayControlGroup";
import { HtmlNoteFindTarget } from "../../find_in_html";
import MergedFind from "../../merged_find";
import ScrollableLabel from "../../react/ScrollableLabel";
import {
    DISPLAY_MODE_OPTIONS, type DisplayMode, resolveDisplayMode
} from "../helpers/split_editor_mode";
import {
    type ContentEmbedEvent, getContentEmbedTools, registerEmbedFindTarget,
    showContentEmbedFullscreen, useContentEmbedFindReveal, useIsContentEmbedEditable,
    watchContentEmbedTools
} from "./content_embed_tools";
import { findTextEditorAround } from "./editable_embed";

/** An action on the embedded note or attachment, offered as a button in the title row. */
export interface ContentEmbedAction {
    title: string;
    icon: string;
    run: () => void | Promise<void>;
}

export interface ContentEmbedProps {
    boxSize?: string;
    /**
     * The link to the embedded note or attachment, shown as the title. Content kept in the note
     * itself has none, and no title row.
     */
    title?: HTMLElement;
    /** The rendered note or attachment. */
    content: HTMLElement;
    contentType: string;
    /** The note opened by the buttons in the title row. */
    notePath?: string;
    viewScope?: ViewScope;
    /**
     * Opens the menu of the title row of content that shows no note, such as a video, and of the
     * content itself for the types in `MENU_CONTENT_TYPES`. Without it, the embed has no menu.
     */
    openMenu?: (origin: LinkMenuOrigin) => void;
    /** Whether the embed shows only some blocks of its note, from a block reference. */
    isExcerpt?: boolean;
    /** Gives the focus to the content once mounted, as for a canvas drawing just added. */
    isFocusedOnMount?: boolean;
}

export interface CompactContentEmbedProps {
    icon: string;
    /** The link to the embedded note or attachment, shown as the title. */
    title: HTMLElement;
    /** A line under the title, such as the size of an attachment. */
    description?: string;
    /** The note the "More actions" menu acts on. */
    notePath: string;
    viewScope?: ViewScope;
    /** The buttons before the "More actions" menu. */
    actions: ContentEmbedAction[];
}

/** The title row and the content of an embedded note or attachment. */
export default function ContentEmbed({
    boxSize, title, content, contentType, notePath, viewScope, openMenu, isExcerpt,
    isFocusedOnMount
}: ContentEmbedProps) {
    const contentRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const isContentActive = useFocusWithin(contentRef);
    const hasKeyboardFocus = useKeyboardFocus(contentRef, ".cm-content");
    const isDraggedOver = useIsDraggedOver(bodyRef);
    useFullscreenEvents(contentRef);
    useWindowShortcuts(contentRef);
    const [ isExpanded, setIsExpanded ] = useState(false);
    const [ isRevealed, setIsRevealed ] = useContentEmbedFindReveal(contentRef);
    const isOpen = isExpanded || isRevealed;
    const focusContentAfterRender = useFocusAfterRender(contentRef);
    const isExpandable = boxSize === "expandable" && !!title && !!notePath;
    const isCollapsed = isExpandable && !isOpen;
    const hasBackdrop = !isContentActive && !isDraggedOver
        && !DIRECT_CONTENT_TYPES.has(contentType);
    const hasFullscreen = !isExcerpt && !OWN_FULLSCREEN_CONTENT_TYPES.has(contentType)
        && (boxSize === "resizable" || boxSize === "full");
    const openTitleMenu = notePath ? getNoteMenu(notePath, viewScope) : openMenu;
    const openContentMenu = MENU_CONTENT_TYPES.has(contentType) ? openMenu : undefined;
    const toggleExpanded = () => {
        setIsExpanded(!isOpen);
        setIsRevealed(false);
    };

    useLayoutEffect(() => {
        contentRef.current?.append(content);
        return () => {
            content_renderer.disposeInteractiveContent($(content));
            content.remove();
        };
    }, [ content ]);

    // While an editor in the content is open, the target of the editor searches instead.
    useEffect(() => {
        if (!SEARCHABLE_CONTENT_TYPES.has(contentType)) return;
        return registerEmbedFindTarget(content, new MergedFind(new HtmlNoteFindTarget(content)));
    }, [ content, contentType ]);

    // The stylesheet hides the corner resize handle of an embed that the text editor marks.
    useEffect(() => {
        const box = contentRef.current;
        if (!isCollapsed || !box) return;

        const plugin = findTextEditorAround(box)?.plugins.get("ContentEmbed");
        plugin?.setEmbedCollapsedAt(box, true);
        return () => plugin?.setEmbedCollapsedAt(box, false);
    }, [ isCollapsed ]);

    useLayoutEffect(() => {
        // The box mounts after an upload, by which time the focus can have left the editor.
        const editable = contentRef.current?.closest(".ck-editor__editable");
        if (isFocusedOnMount && (!editable || editable.contains(document.activeElement))) {
            (getFocusTarget(content) ?? contentRef.current)?.focus();
        }
    }, []);

    return (
        <>
            {title && <div
                className="include-note-title-row"
                onClick={(e) => {
                    if (isExpandable && isTogglingClick(e)) {
                        toggleExpanded();
                    }
                }}
                onContextMenu={(e) => openMenuOnRightClick(e, openTitleMenu)}
            >
                {isExpandable && (
                    <ActionButton
                        className={clsx("include-note-toggle", isOpen && "expanded")}
                        icon="bx bx-chevron-right"
                        text=""
                        aria-expanded={isOpen}
                        onClick={(e) => {
                            e.stopPropagation();
                            toggleExpanded();
                        }}
                    />
                )}
                <ContentEmbedTitle title={title} />
                {/* The content of the embed puts badges here, such as its save status. */}
                <div className="note-badges include-note-badges">
                    {isExcerpt && <ExcerptBadge />}
                </div>
                {(!isExpandable || isOpen) && (
                    <DisplayModeButtons contentRef={contentRef} content={content} />
                )}
                {notePath && <ContentEmbedActionButton
                    className="include-note-open"
                    action={getOpenInNewTabAction(notePath, viewScope)}
                />}
                {isExcerpt && contentType === "text" && (
                    <ExcerptEditButton
                        contentRef={contentRef}
                        content={content}
                        onEdit={() => {
                            setIsExpanded(true);
                            // `useEditableEmbed()` focuses the editor once it renders.
                            focusContentAfterRender();
                        }}
                    />
                )}
                {hasFullscreen && (
                    <ActionButton
                        className="include-note-fullscreen"
                        icon="bx bx-fullscreen"
                        text={t("common.fullscreen")}
                        onClick={(e) => {
                            e.stopPropagation();
                            showContentEmbedFullscreen(contentRef.current);
                        }}
                    />
                )}
                {openTitleMenu && <MoreActionsButton openMenu={openTitleMenu} />}
            </div>}
            <div
                ref={bodyRef}
                className={clsx(
                    "include-note-body",
                    boxSize === "compact" && "compact-content",
                    isContentActive && "active",
                    hasKeyboardFocus && "keyboard-focus"
                )}
            >
                <div
                    ref={contentRef}
                    className={`include-note-content type-${contentType}`}
                    hidden={isExpandable && !isOpen}
                    tabIndex={-1}
                    onContextMenu={openContentMenu
                        && ((e) => openEmbedMenuOnRightClick(e, openContentMenu))}
                >
                    {hasFullscreen && (
                        <div className="include-note-fullscreen-controls">
                            <OverlayControlGroup
                                placement="top-end"
                                className="include-note-exit-fullscreen"
                            >
                                <OverlayControlButton
                                    icon="bx-exit"
                                    text={t("common.exit_fullscreen")}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        document.exitFullscreen().catch((error: unknown) => {
                                            console.warn("Could not leave fullscreen:", error);
                                        });
                                    }}
                                />
                            </OverlayControlGroup>
                        </div>
                    )}
                </div>
                {hasBackdrop && (
                    <div
                        className="include-note-backdrop"
                        onClick={(e) => {
                            const content = contentRef.current;
                            if (!content) return;
                            const target = getFocusTargetAt(content, e.clientX, e.clientY);
                            target.focus({ preventScroll: true });
                            // A button acts on the click that activates the box; a link only
                            // takes the focus.
                            if (target instanceof HTMLButtonElement) {
                                target.click();
                            }
                        }}
                    />
                )}
            </div>
        </>
    );
}

/**
 * A Compact embed of content that Compact does not render: a single row with an icon, the title
 * and the actions.
 */
export function CompactContentEmbed({
    icon, title, description, notePath, viewScope, actions
}: CompactContentEmbedProps) {
    const openMenu = getNoteMenu(notePath, viewScope);
    return (
        <div
            className="include-note-title-row title-only"
            onContextMenu={(e) => openMenuOnRightClick(e, openMenu)}
        >
            <Icon className="include-note-icon" icon={icon} />
            <div className="include-note-heading">
                <ContentEmbedTitle title={title} />
                {description && <small className="include-note-description">{description}</small>}
            </div>
            {actions.map((action) => (
                <ContentEmbedActionButton
                    key={action.title}
                    className="include-note-action"
                    action={action}
                />
            ))}
            <MoreActionsButton openMenu={openMenu} />
        </div>
    );
}

interface ContentEmbedErrorProps {
    boxSize?: string;
    icon: string;
    text: string;
}

/**
 * The box of an embed that cannot show its content, such as a missing note or an embed of an
 * unknown kind: `text` in a placeholder at the height of the box size, or a small one in Compact
 * and Expandable boxes, which show only a row.
 */
export function ContentEmbedError({ boxSize, icon, text }: ContentEmbedErrorProps) {
    const hasBoxHeight = boxSize !== "compact" && boxSize !== "expandable";

    return (
        <div className={clsx("include-note-error", hasBoxHeight && "include-note-box-height")}>
            <NoItems icon={icon} text={text} size={hasBoxHeight ? "normal" : "small"} />
        </div>
    );
}

/** The buttons of a Compact embed of a note: "Quick edit" and "Open in new tab". */
export function getNoteActions(notePath: string): ContentEmbedAction[] {
    return [
        {
            title: t("link_context_menu.open_note_in_popup"),
            icon: "bx bx-edit",
            run: () => {
                appContext.triggerCommand("openInPopup", { noteIdOrPath: notePath });
            }
        },
        getOpenInNewTabAction(notePath)
    ];
}

function getOpenInNewTabAction(notePath: string, viewScope?: ViewScope): ContentEmbedAction {
    return {
        title: t("common.open_in_new_tab"),
        icon: OPEN_IN_NEW_TAB_ICON,
        run: async () => {
            await appContext.tabManager.openTabWithNoteWithHoisting(notePath, {
                viewScope,
                activate: true,
                placement: "afterCurrent"
            });
        }
    };
}

const OPEN_IN_NEW_TAB_ICON = "bx bx-link-external";

/** Marks an embed that shows only some blocks of its note, a block reference. */
function ExcerptBadge() {
    return (
        <Badge
            className="excerpt-badge"
            icon="bx bx-crop"
            text={t("block_reference.excerpt")}
            tooltip={t("block_reference.excerpt_description", {
                icon: `<span class="${OPEN_IN_NEW_TAB_ICON}"></span>`
            })}
        />
    );
}

/**
 * Turns the editing of an excerpt on and off, as the Editable toggle of its embed does. Disabled
 * while the content has no editable mode, as in a read-only note or for blocks that cannot be
 * edited in place. Turning editing on runs `onEdit`, and turning it off focuses the editor around.
 */
function ExcerptEditButton({ contentRef, content, onEdit }: {
    contentRef: RefObject<HTMLDivElement | null>;
    content: HTMLElement;
    onEdit: () => void;
}) {
    const isEditing = useIsContentEmbedEditable(contentRef);
    const hasEditableMode = useHasEditableMode(contentRef, content);

    return (
        <ActionButton
            className="include-note-edit"
            icon="bx bx-pencil"
            text={t("block_reference.edit_excerpt")}
            active={hasEditableMode && isEditing}
            disabled={!hasEditableMode}
            onClick={(e) => {
                e.stopPropagation();
                const box = contentRef.current;
                const editor = findTextEditorAround(box);
                if (!box || !editor?.plugins.get("ContentEmbed").selectEmbedAt(box)) return;

                editor.execute("toggleContentEmbedEditable");
                if (isEditing) {
                    editor.editing.view.focus();
                } else {
                    onEdit();
                }
            }}
        />
    );
}

/**
 * Whether the content in `contentRef` has an editable mode, which it tells by adding the Editable
 * toggle to its embed, and a text editor holds the embed to turn it on. Checked again for new
 * `content`, which can add the toggle before it is in the box.
 */
function useHasEditableMode(contentRef: RefObject<HTMLElement | null>, content: HTMLElement) {
    const [ hasEditableMode, setHasEditableMode ] = useState(false);

    useEffect(() => {
        const box = contentRef.current;
        if (!box) return;

        const update = () => setHasEditableMode(
            !!getContentEmbedTools(box)?.hasEditableFlag && !!findTextEditorAround(box)
        );
        update();
        return watchContentEmbedTools(box, update);
    }, [ contentRef, content ]);

    return hasEditableMode;
}

/**
 * Switches what content with display modes shows, as the display mode buttons of a note do. In a
 * text editor, the mode is saved with the embed.
 */
function DisplayModeButtons({ contentRef, content }: {
    contentRef: RefObject<HTMLDivElement | null>;
    content: HTMLElement;
}) {
    const shownMode = useShownDisplayMode(contentRef, content);
    if (!shownMode) return null;

    return (
        <ButtonGroup size="sm" className="include-note-display-modes">
            {DISPLAY_MODE_OPTIONS.map(({ value, icon, titleKey }) => (
                <ActionButton
                    key={value}
                    icon={icon}
                    text={t(titleKey)}
                    active={value === shownMode}
                    aria-pressed={value === shownMode}
                    onClick={(e) => {
                        e.stopPropagation();
                        setEmbedDisplayMode(contentRef.current, value);
                    }}
                />
            ))}
        </ButtonGroup>
    );
}

/**
 * The display mode that the content in `contentRef` shows, for content that has display modes,
 * otherwise `null`. Checked again for new `content`, which can declare them before it is in the
 * box.
 */
function useShownDisplayMode(contentRef: RefObject<HTMLElement | null>, content: HTMLElement) {
    const [ shownMode, setShownMode ] = useState<DisplayMode | null>(null);

    useEffect(() => {
        const box = contentRef.current;
        const embed = box?.closest<HTMLElement>(".include-note");
        if (!box || !embed) return;

        const update = () => {
            const tools = getContentEmbedTools(box);
            const isEditing = !!tools?.hasEditableFlag && embed.dataset.editable === "true";
            setShownMode(tools?.hasDisplayModes
                ? resolveDisplayMode(embed.dataset.displayMode, !isEditing)
                : null);
        };
        update();
        const observer = new MutationObserver(update);
        observer.observe(embed, {
            attributes: true, attributeFilter: [ "data-display-mode", "data-editable" ]
        });
        const stopWatching = watchContentEmbedTools(box, update);
        return () => {
            observer.disconnect();
            stopWatching();
        };
    }, [ contentRef, content ]);

    return shownMode;
}

/**
 * Shows `mode` in the content of the embed around `box`. A text editor that holds the embed saves
 * the mode; outside an editor, the mode lasts until the embed is drawn again.
 */
function setEmbedDisplayMode(box: HTMLElement | null, mode: DisplayMode) {
    const editor = findTextEditorAround(box);
    if (!editor) {
        box?.closest<HTMLElement>(".include-note")?.setAttribute("data-display-mode", mode);
        return;
    }

    if (box && editor.plugins.get("ContentEmbed").selectEmbedAt(box)) {
        editor.execute("contentEmbedDisplayMode", { value: mode });
    }
}

/**
 * Returns a function that focuses the element in `ref` once the render it schedules is committed,
 * so that a state change made with it, such as one that shows the element, applies first.
 */
function useFocusAfterRender(ref: RefObject<HTMLElement | null>) {
    const [ requestCount, setRequestCount ] = useState(0);

    useLayoutEffect(() => {
        if (requestCount) {
            ref.current?.focus({ preventScroll: true });
        }
    }, [ ref, requestCount ]);

    return () => setRequestCount((count) => count + 1);
}

const FOCUSABLE_SELECTOR = "[tabindex], a[href], iframe, webview, "
    + ":is(button, input, select, textarea):not(:disabled)";

/**
 * The element of `content` that takes the focus as its box mounts: the target that the content
 * names in `data-embed-focus-target`, otherwise its first focusable element. `null` while the
 * named target has not rendered, as `useFocusFromEmbedBox()` passes it the focus of the box.
 */
function getFocusTarget(content: HTMLElement) {
    const root = content.querySelector<HTMLElement>("[data-embed-focus-target]");
    const selector = root?.dataset.embedFocusTarget;
    if (root && selector) {
        return root.querySelector<HTMLElement>(selector);
    }
    return content.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
}

/** The content types whose rendered content "Search in note" searches. */
const SEARCHABLE_CONTENT_TYPES = new Set([ "text", "code", "markdown" ]);

/** The content types that take the first click themselves, with no backdrop over them. */
const DIRECT_CONTENT_TYPES = new Set([ "extendedCodeBlock", "mediaEmbed" ]);

/** The content types with a fullscreen control of their own, such as a video player. */
const OWN_FULLSCREEN_CONTENT_TYPES = new Set([ "mediaEmbed" ]);

/** The content types whose right click opens the menu of the embed, having no menu of their own. */
const MENU_CONTENT_TYPES = new Set([ "mediaEmbed" ]);

/**
 * The element that a click at (`x`, `y`) would focus: the closest focusable element under that
 * point in `content`, which is focusable itself.
 */
function getFocusTargetAt(content: HTMLElement, x: number, y: number) {
    const hit = document.elementsFromPoint(x, y).find((element) => content.contains(element));
    return hit?.closest<HTMLElement>(FOCUSABLE_SELECTOR) ?? content;
}

/** The title on a single line, which scrolls sideways when it does not fit. */
function ContentEmbedTitle({ title }: { title: HTMLElement }) {
    const titleRef = useRef<HTMLHeadingElement>(null);

    useLayoutEffect(() => {
        titleRef.current?.replaceChildren(title);
    }, [ title ]);

    return (
        <ScrollableLabel className="include-note-title-label">
            <h4 ref={titleRef} className="include-note-title" />
        </ScrollableLabel>
    );
}

function ContentEmbedActionButton({ className, action }: {
    className: string;
    action: ContentEmbedAction;
}) {
    return (
        <ActionButton
            className={className}
            icon={action.icon}
            text={action.title}
            onClick={(e) => {
                e.stopPropagation();
                void action.run();
            }}
        />
    );
}

/**
 * Runs the window shortcuts, such as switching tabs, from inside the content. The text editor
 * keeps the keys pressed in an embed from the document, where these shortcuts listen.
 */
function useWindowShortcuts(contentRef: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const content = contentRef.current;
        if (!content) return;

        const bindings = keyboard_actions.setupWindowShortcutsForElement($(content));
        return () => {
            void bindings.then((bound) => {
                for (const binding of bound) {
                    removeIndividualBinding(binding);
                }
            });
        };
    }, [ contentRef ]);
}

/**
 * Whether something is dragged over the body of the embed, which then lets the drag reach the
 * content under the backdrop, such as the editor of an included note.
 */
function useIsDraggedOver(bodyRef: RefObject<HTMLElement | null>) {
    const [ isDraggedOver, setIsDraggedOver ] = useState(false);

    useEffect(() => {
        const body = bodyRef.current;
        if (!body) return;

        const enter = () => setIsDraggedOver(true);
        const end = () => setIsDraggedOver(false);
        // A `dragleave` also fires when the drag moves between the elements of the body.
        const leave = (event: DragEvent) => {
            const { left, top, right, bottom } = body.getBoundingClientRect();
            const { clientX: x, clientY: y } = event;
            if (x < left || x >= right || y < top || y >= bottom) {
                end();
            }
        };
        body.addEventListener("dragenter", enter);
        body.addEventListener("dragleave", leave);
        body.addEventListener("drop", end, true);
        document.addEventListener("dragend", end);
        return () => {
            body.removeEventListener("dragenter", enter);
            body.removeEventListener("dragleave", leave);
            body.removeEventListener("drop", end, true);
            document.removeEventListener("dragend", end);
        };
    }, [ bodyRef ]);

    return isDraggedOver;
}

/**
 * Dispatches `fullscreenChangeStart` on the content box as it enters or leaves fullscreen, then
 * `enterFullscreen` or `leaveFullscreen` once it has the size that fullscreen gives or takes back.
 */
function useFullscreenEvents(contentRef: RefObject<HTMLElement | null>) {
    useEffect(() => {
        const content = contentRef.current;
        if (!content) return;

        let isFullscreen = document.fullscreenElement === content;
        let observer: ResizeObserver | undefined;
        const onFullscreenChange = () => {
            if ((document.fullscreenElement === content) === isFullscreen) return;
            isFullscreen = !isFullscreen;
            const name: ContentEmbedEvent = isFullscreen ? "enterFullscreen" : "leaveFullscreen";
            content.dispatchEvent(new Event("fullscreenChangeStart", { bubbles: true }));

            // Created after the observers of the content, such as Excalidraw's, so it runs after
            // them, once they have read the new size.
            observer?.disconnect();
            observer = new ResizeObserver(() => {
                observer?.disconnect();
                content.dispatchEvent(new Event(name, { bubbles: true }));
            });
            observer.observe(content);
        };

        document.addEventListener("fullscreenchange", onFullscreenChange);
        return () => {
            document.removeEventListener("fullscreenchange", onFullscreenChange);
            observer?.disconnect();
        };
    }, [ contentRef ]);
}

/**
 * Whether a click on the title row expands or collapses the embed: one outside its buttons and
 * link, in content that no text editor holds. In an editor, the click selects the embed.
 */
function isTogglingClick(e: MouseEvent) {
    return e.target instanceof Element && !e.target.closest("a, button")
        && e.currentTarget instanceof HTMLElement && !findTextEditorAround(e.currentTarget);
}

/** Opens the menu of the note at `notePath` from an origin. */
function getNoteMenu(notePath: string, viewScope?: ViewScope) {
    return (origin: LinkMenuOrigin) => {
        void linkContextMenu.openContextMenu(notePath, origin, viewScope);
    };
}

/**
 * Opens `openMenu` for a right click on the title row of the embed. The title link is left to the
 * handler of every link, which opens the same menu, or a quick edit with Ctrl.
 */
function openMenuOnRightClick(
    e: MouseEvent, openMenu: ((origin: LinkMenuOrigin) => void) | undefined
) {
    if (!openMenu || (e.target instanceof Element && e.target.closest("a"))) {
        return;
    }

    e.preventDefault();
    e.stopPropagation();
    openMenu(e);
}

/**
 * Opens `openMenu` at the pointer for a right click on the content of the embed. The menu reads
 * the embed from its origin, so the origin targets the `.include-note` around the content.
 */
function openEmbedMenuOnRightClick(e: MouseEvent, openMenu: (origin: LinkMenuOrigin) => void) {
    const embed = e.currentTarget instanceof Element
        ? e.currentTarget.closest(".include-note")
        : null;
    if (!embed) return;

    e.preventDefault();
    e.stopPropagation();
    openMenu({ pageX: e.pageX, pageY: e.pageY, target: embed });
}

function MoreActionsButton({ openMenu }: { openMenu: (origin: LinkMenuOrigin) => void }) {
    return (
        <ActionButton
            className="include-note-menu"
            icon="bx bx-dots-vertical-rounded"
            text={t("common.more_actions")}
            onClick={(e) => {
                e.stopPropagation();
                openMenu(linkContextMenu.getOriginBelow(e.currentTarget));
            }}
        />
    );
}
