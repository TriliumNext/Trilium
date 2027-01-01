import type { ContentEmbedCodeView } from "@triliumnext/ckeditor5";
import type VanillaCodeMirror from "@triliumnext/codemirror";
import { getMimeTypeFromCKEditorLanguage } from "@triliumnext/commons/src/lib/mime_type.js";
import leftIndentIcon from "boxicons/svg/regular/bx-left-indent.svg?raw";
import moveVerticalIcon from "boxicons/svg/regular/bx-move-vertical.svg?raw";
import rightIndentIcon from "boxicons/svg/regular/bx-right-indent.svg?raw";
import clsx from "clsx";
import { createPortal, type RefObject } from "preact";
import { lazy, Suspense, useSyncExternalStore } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import type FAttachment from "../../../entities/fattachment";
import FNote from "../../../entities/fnote";
import type { MenuItem } from "../../../menus/context_menu";
import { copyTextWithToast } from "../../../services/clipboard_ext";
import type { CodePreviewLines } from "../../../services/code_note_preview";
import type { ContentEditor } from "../../../services/content_renderer";
import { t } from "../../../services/i18n";
import { PLAIN_TEXT_MIME } from "../../../services/mime_types";
import type { SourceEmbedProps } from "../../../services/source_embeds";
import { isMobile, loadOnce } from "../../../services/utils";
import {
    type CodeSettings, type CodeText, getLineNumbersMenu, getWordWrapMenu, useCodeLanguageMenu,
    useNoteCodeSettings, useTabWidthMenu
} from "../../layout/code_menus";
import { SaveStateBadge } from "../../layout/NoteBadges";
import { isIndentedWithTabs } from "../../layout/reindentation";
import ActionButton from "../../react/ActionButton";
import { useTriliumEvent } from "../../react/hooks/events";
import { useWhenShown } from "../../react/hooks/dom";
import { useNoteBlob, useNoteLabelOptionalBool } from "../../react/hooks/note";
import { useTriliumOptionBool, useTriliumOptionInt } from "../../react/hooks/options";
import { CODE_BLOCK_OPTIONS, type CodeOptions } from "../constants";
import { type ContentEmbedCommand, useContentEmbedMenus } from "../text/content_embed_menus";
import {
    type ContentEmbedToolbarItem, useContentEmbedAttribute, useContentEmbedFlag
} from "../text/content_embed_tools";
import {
    CaretNavigationContext, findTextEditorAround, useEditableEmbed, useEmbedBadgeSlot
} from "../text/editable_embed";
import CodeLanguageBadge from "./CodeLanguageBadge";

/** Loads the editor of the code, which brings in CodeMirror. */
export const loadCodeEmbedEditor = loadOnce(() => import("./CodeEmbedEditor"));
const CodeEmbedEditor = lazy(loadCodeEmbedEditor);

/** The items that the toolbar of an extended code block leaves to the menu of its embed. */
const EXTENDED_CODE_BLOCK_HIDDEN_ITEMS: readonly ContentEmbedToolbarItem[] = [
    "contentEmbedBoxSizeDropdown", "contentEmbedPositionDropdown", "toggleContentEmbedEditable"
];

interface CodeEmbedProps {
    entity: FNote | FAttachment;
    /** Saves the changes to `entity`, or `undefined` where the content is read-only. */
    editor: ContentEditor | undefined;
    /** The content shown first. */
    content: string;
    /**
     * The MIME type that highlights the content: the language of a note, or that of the name of
     * a file. A note follows its own `mime` as it changes.
     */
    mime: string;
    /** The language that the embed of a file sets, as a MIME type, in place of `mime`. */
    codeLanguage?: string;
    /** The line wrapping that the embed of a file sets, in place of the option. */
    isCodeWrapped?: boolean;
    /** Whether the embed shows line numbers, in place of the option. */
    hasCodeLineNumbers?: boolean;
}

/**
 * A code note or a code file in an embed, shown in a read-only CodeMirror, which edits the content
 * while the Editable toggle of its embed is on.
 */
export default function CodeEmbed({
    entity, editor, content: initialContent, mime: initialMime, codeLanguage, isCodeWrapped,
    hasCodeLineNumbers
}: CodeEmbedProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const note = entity instanceof FNote ? entity : null;
    const noteSettings = useNoteCodeSettings(note);
    const fileSettings = useFileCodeSettings(rootRef, initialMime, codeLanguage);
    const settings = note ? noteSettings : fileSettings;
    const [ content, setContent ] = useState(initialContent);
    useSavedContent(entity, editor, setContent, rootRef);

    return (
        <CodeEmbedContent
            rootRef={rootRef}
            note={note}
            ownerNote={entity instanceof FNote ? entity : entity.getNote()}
            editor={editor}
            content={content}
            onContentChange={setContent}
            settings={settings}
            mime={settings.mime ?? initialMime}
            initialLines={{ isWrapped: isCodeWrapped, hasLineNumbers: hasCodeLineNumbers }}
            hasSaveStatus
        />
    );
}

/**
 * An extended code block: code kept inline in a text note, shown in a read-only CodeMirror, which
 * edits it while the Editable toggle of its embed is on. The language is the `data-language`
 * attribute of the embed, and the indentation and the lines its `data-code-*` attributes.
 */
export function InlineCodeEmbed({ content: savedContent, editor, language }: SourceEmbedProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const settings = useInlineCodeSettings(rootRef, language, savedContent);
    const [ content, setContent ] = useState(savedContent);

    // Code written elsewhere, or undone, replaces the shown code unless it has unsaved edits.
    useEffect(() => {
        if (editor?.getUnsavedContent() === undefined) {
            setContent(savedContent);
        }
    }, [ savedContent ]);

    return (
        <CodeEmbedContent
            rootRef={rootRef}
            note={null}
            ownerNote={null}
            editor={editor}
            content={content}
            onContentChange={setContent}
            settings={settings}
            mime={settings.mime}
            codeOptions={CODE_BLOCK_OPTIONS}
            toolbarTitle={t("block_handle_menu.types.code_block")}
            hasLanguageBadge
            hasCopyButton
            hiddenToolbarItems={EXTENDED_CODE_BLOCK_HIDDEN_ITEMS}
            hasPositions
            hasTabWidthInMenu
            hasIndentButtons={isMobile()}
            hasCodeBlockKeys
            hasLanguageService={false}
        />
    );
}

interface CodeEmbedContentProps {
    /** The root of the content. The parent reads the settings of the embed through it. */
    rootRef: RefObject<HTMLDivElement | null>;
    note: FNote | null;
    /** The note that holds an attachment, which images upload to and new notes go under. */
    ownerNote: FNote | null;
    editor: ContentEditor | undefined;
    content: string;
    /** Receives the content when it changes in the embed. */
    onContentChange: (content: string) => void;
    settings: CodeSettings;
    /** The MIME type that highlights the content. */
    mime: string;
    /** The options that set what the embed leaves out. Defaults to those of code notes. */
    codeOptions?: CodeOptions;
    /** The name that the mobile formatting toolbar gives the buttons of the embed. */
    toolbarTitle?: string;
    /** How the lines show until the content is in the embed. */
    initialLines?: CodePreviewLines;
    /** Whether the title row shows the save state while the content is edited. */
    hasSaveStatus?: boolean;
    /**
     * Whether a badge in the corner shows the name of the language while the content is edited.
     * The badge opens the menu that changes the language.
     */
    hasLanguageBadge?: boolean;
    /**
     * Whether a button in the corner copies the content while it is not edited, as on a code
     * block of a read-only text note.
     */
    hasCopyButton?: boolean;
    /** The items of the embed toolbar to hide. The menu of the embed still offers them. */
    hiddenToolbarItems?: readonly ContentEmbedToolbarItem[];
    /** Whether the embed can be placed in the text, at the left, the right or wrapped in it. */
    hasPositions?: boolean;
    /** Whether the menu of the embed offers the tab width, in place of a toolbar button. */
    hasTabWidthInMenu?: boolean;
    /** Whether buttons change the indentation while the content is edited, without a Tab key. */
    hasIndentButtons?: boolean;
    /**
     * Whether Enter and Backspace act as in a code block: Enter past blank lines at an edge of
     * the code starts a paragraph beside it, and Backspace in an empty block turns it into one.
     * While the content is not edited, the arrow keys scroll it.
     */
    hasCodeBlockKeys?: boolean;
    /** Whether a script gets the completions and diagnostics of TypeScript. Defaults to true. */
    hasLanguageService?: boolean;
}

/** CodeMirror over the code of an embed, and the tools of the embed toolbar for it. */
function CodeEmbedContent({
    rootRef, note, ownerNote, editor, content, onContentChange, settings, mime, codeOptions,
    toolbarTitle, initialLines, hasSaveStatus, hasLanguageBadge, hasCopyButton, hiddenToolbarItems,
    hasPositions, hasTabWidthInMenu, hasIndentButtons, hasCodeBlockKeys, hasLanguageService
}: CodeEmbedContentProps) {
    const viewRef = useRef<VanillaCodeMirror>(null);
    // The toolbar buttons come from `CodeTools`, with the Editable toggle.
    const { canEdit, isEditing } = useEditableEmbed(rootRef, {
        editor, note, tools: null, focusTarget: ".cm-content"
    });
    const lines = useEmbedLines(rootRef, note, initialLines);
    const language = useCodeLanguageMenu<CommandNames>(settings);
    const isCopyButtonShown = hasCopyButton && !isEditing;
    // The editor while the content is edited, otherwise the content with the unsaved changes of any
    // embed of it, which a change saves.
    const getCodeText = (): CodeText => (isEditing ? viewRef.current : null) ?? {
        getText: () => editor?.getUnsavedContent() ?? content,
        setText: (text) => {
            // Through the read-only editor, the change is a step of the shared undo history.
            const view = viewRef.current;
            const unsavedContent = editor?.getUnsavedContent() ?? content;
            if (view && view.getText() !== unsavedContent) {
                view.loadText(unsavedContent);
            }
            view?.setText(text);
            editor?.scheduleSave(() => text);
            onContentChange(text);
        }
    };

    return (
        <>
            <div
                ref={rootRef}
                className={clsx("code-embed-content", isCopyButtonShown && "has-copy-button")}
            >
                <CaretNavigationContext.Provider value={isEditing ? rootRef : null}>
                    <Suspense fallback={null}>
                        <CodeEmbedEditor
                            note={note}
                            ownerNote={ownerNote}
                            editor={isEditing ? editor : undefined}
                            history={editor?.history}
                            content={content}
                            mime={mime}
                            codeOptions={codeOptions}
                            tabWidth={settings.tabWidth}
                            useTabs={settings.useTabs ?? settings.defaultIndentation?.useTabs}
                            wrapLines={lines.wrapLines}
                            hasLineNumbers={lines.hasLineNumbers}
                            viewRef={viewRef}
                            onClose={onContentChange}
                            hasCodeBlockKeys={hasCodeBlockKeys}
                            hasLanguageService={hasLanguageService}
                        >
                            {hasLanguageBadge && isEditing && (
                                <CodeLanguageBadge
                                    menu={language.menu}
                                    focusCode={() => viewRef.current?.focus()}
                                />
                            )}
                        </CodeEmbedEditor>
                    </Suspense>
                </CaretNavigationContext.Provider>
                {isCopyButtonShown && (
                    <ActionButton
                        className="tn-tool-button copy-button"
                        icon="bx bx-copy"
                        text={t("code_block.copy_title")}
                        onClick={(e) => {
                            e.stopPropagation();
                            copyTextWithToast(getCodeText().getText());
                        }}
                    />
                )}
            </div>
            {hasSaveStatus && editor && (
                <SaveStatus rootRef={rootRef} editor={editor} isShown={isEditing} />
            )}
            <CodeTools
                rootRef={rootRef}
                settings={settings}
                language={language}
                canEdit={canEdit}
                menuItems={lines.menuItems}
                getCodeText={getCodeText}
                changeIndent={hasIndentButtons && isEditing
                    ? (change) => viewRef.current?.changeIndent(change)
                    : undefined}
                toolbarTitle={toolbarTitle}
                hiddenToolbarItems={hiddenToolbarItems}
                hasPositions={hasPositions}
                hasTabWidthInMenu={hasTabWidthInMenu}
            />
        </>
    );
}

/** How a code editor in an embed, and its preview, show their lines. */
export interface EmbedLines {
    /** Whether to wrap the lines, or `undefined` to follow the global option. */
    wrapLines: boolean | undefined;
    /** Whether to show the line numbers, or `undefined` to follow the global option. */
    hasLineNumbers: boolean | undefined;
    /** The "Word wrap" and "Line numbers" submenus, for the menu of the embed. */
    menuItems: MenuItem<CommandNames>[];
}

/**
 * How the code editor in the embed around `rootRef` shows its lines. The line wrapping of `note`
 * is its `#wrapLines` label. The embed keeps the line numbers, and the line wrapping of content
 * other than a note, in `data-code-*` attributes. `initial` applies until the content is in the
 * embed.
 */
export function useEmbedLines(
    rootRef: RefObject<HTMLElement | null>,
    note: FNote | null,
    initial: CodePreviewLines = {}
): EmbedLines {
    const [ noteWrapLines, setNoteWrapLines ] = useNoteLabelOptionalBool(note, "wrapLines");
    const embedWrapLines = useContentEmbedFlag(rootRef, "data-code-wrap-lines", initial.isWrapped);
    const lineNumbers = useContentEmbedFlag(
        rootRef, "data-code-line-numbers", initial.hasLineNumbers
    );
    const wrapLines = note ? noteWrapLines : embedWrapLines;
    const setWrapLines = (value: boolean | null) => {
        if (note) {
            setNoteWrapLines(value);
        } else {
            setCodeView(rootRef.current, { wrapLines: value });
        }
    };

    return {
        wrapLines,
        hasLineNumbers: lineNumbers,
        menuItems: [
            getWordWrapMenu(wrapLines, setWrapLines),
            getLineNumbersMenu(lineNumbers, (value) => {
                setCodeView(rootRef.current, { lineNumbers: value });
            })
        ]
    };
}

/**
 * The code settings of a file, which its embed keeps in `data-code-*` attributes: a language that
 * replaces `fileMime`, the language of its name, and the indentation. `initialLanguage` is the
 * language until the content is in the embed.
 */
function useFileCodeSettings(
    rootRef: RefObject<HTMLElement | null>,
    fileMime: string,
    initialLanguage: string | undefined
): CodeSettings {
    const language = useContentEmbedAttribute(rootRef, "data-code-language", initialLanguage ?? null);

    return {
        ...useEmbedIndentation(rootRef),
        mime: language ?? fileMime,
        setMime: (mime) => {
            setCodeView(rootRef.current, { language: mime === fileMime ? null : mime });
        }
    };
}

/**
 * The code settings of an extended code block: the language, from the `data-language` attribute
 * of its embed, and the indentation, which `code` sets by default. `initialLanguage` is the
 * language until the content is in the embed. Both languages are CKEditor code block languages. A
 * language that this version does not know shows as plain text.
 */
function useInlineCodeSettings(
    rootRef: RefObject<HTMLElement | null>,
    initialLanguage: string | undefined,
    code: string
): CodeSettings & { mime: string } {
    const language = useContentEmbedAttribute(rootRef, "data-language", initialLanguage ?? null);
    const [ tabWidth ] = useTriliumOptionInt(CODE_BLOCK_OPTIONS.tabWidth);
    const [ codeNoteIndentWithTabs ] = useTriliumOptionBool("codeNoteIndentWithTabs");
    const hasTabs = useMemo(() => isIndentedWithTabs(code), [ code ]);

    return {
        ...useEmbedIndentation(rootRef),
        defaultIndentation: {
            tabWidth: tabWidth || 4,
            useTabs: hasTabs ?? codeNoteIndentWithTabs
        },
        mime: (language && getMimeTypeFromCKEditorLanguage(language)) || PLAIN_TEXT_MIME,
        setMime: (mime) => setCodeView(rootRef.current, { language: mime })
    };
}

/** The indentation, from the `data-code-*` attributes of the embed around `rootRef`. */
function useEmbedIndentation(
    rootRef: RefObject<HTMLElement | null>
): Pick<CodeSettings, "tabWidth" | "useTabs" | "setIndentation"> {
    const tabWidth = useContentEmbedAttribute(rootRef, "data-code-tab-width");
    const useTabs = useContentEmbedAttribute(rootRef, "data-code-indent-with-tabs");

    return {
        tabWidth: tabWidth ? parseInt(tabWidth, 10) || undefined : undefined,
        useTabs: useTabs === null ? undefined : useTabs === "true",
        setIndentation: (indentation) => setCodeView(rootRef.current, {
            tabWidth: indentation.tabWidth,
            indentWithTabs: indentation.useTabs
        })
    };
}

/** Sets how the embed around `root` shows its code, through the text editor that holds it. */
function setCodeView(root: HTMLElement | null, codeView: ContentEmbedCodeView) {
    const editor = findTextEditorAround(root);
    if (!root || !editor?.plugins.get("ContentEmbed").selectEmbedAt(root)) return;

    editor.execute("setContentEmbedCodeView", codeView);
}

interface CodeToolsProps {
    rootRef: RefObject<HTMLElement | null>;
    settings: CodeSettings;
    /** The menu that changes the language, and the dialog that it opens. */
    language: ReturnType<typeof useCodeLanguageMenu<CommandNames>>;
    /** Whether the content can be edited, which offers the menus and the Editable toggle. */
    canEdit: boolean;
    /** The items of the menu of the embed. */
    menuItems: MenuItem<CommandNames>[];
    /** The text that the re-indent items of the tab width menu convert. */
    getCodeText: () => CodeText;
    /** Changes the indentation of the selected lines, which two buttons of the toolbar do. */
    changeIndent?: (change: "more" | "less") => void;
    /** The name that the mobile formatting toolbar gives the buttons of the embed. */
    toolbarTitle?: string;
    /** The items of the embed toolbar to hide. The menu of the embed still offers them. */
    hiddenToolbarItems?: readonly ContentEmbedToolbarItem[];
    /** Whether the embed can be placed in the text. */
    hasPositions?: boolean;
    /** Whether the menu of the embed offers the tab width after `menuItems`, not the toolbar. */
    hasTabWidthInMenu?: boolean;
}

/**
 * The box size of the embed around `rootRef` as an icon of its toolbar, and while `canEdit`, the
 * "Change language mode" and "Change tab width" menus of the status bar as buttons of the toolbar
 * and `menuItems` in the menu of the embed. With `hasTabWidthInMenu`, the tab width menu is a
 * submenu of the menu of the embed instead.
 */
function CodeTools({
    rootRef, settings, language, canEdit, menuItems, getCodeText, changeIndent, toolbarTitle,
    hiddenToolbarItems, hasPositions, hasTabWidthInMenu
}: CodeToolsProps) {
    const commands: ContentEmbedCommand[] = changeIndent ? [
        {
            id: "outdent",
            title: t("code_block.decrease_indent"),
            icon: leftIndentIcon,
            run: () => changeIndent("less")
        },
        {
            id: "indent",
            title: t("code_block.increase_indent"),
            icon: rightIndentIcon,
            run: () => changeIndent("more")
        }
    ] : [];
    const tabWidth = useTabWidthMenu<CommandNames>(settings, async () => getCodeText());
    const tabWidthItem: MenuItem<CommandNames> = {
        title: t("link_context_menu.tab_width"),
        uiIcon: tabWidth.icon,
        items: tabWidth.items
    };
    useContentEmbedMenus(rootRef, canEdit ? [
        { id: "codeLanguage", ...language.menu },
        ...(hasTabWidthInMenu ? [] : [ { id: "tabWidth", ...tabWidth } ])
    ] : [], canEdit ? [ ...menuItems, ...(hasTabWidthInMenu ? [ tabWidthItem ] : []) ] : [], {
        commands,
        toolbarTitle,
        hasEditableFlag: canEdit,
        boxSizeIcon: moveVerticalIcon,
        hiddenToolbarItems,
        hasPositions,
        acceptsText: true
    });

    return canEdit ? language.modal : null;
}

interface SaveStatusProps {
    rootRef: RefObject<HTMLElement | null>;
    editor: ContentEditor;
    isShown: boolean;
}

/**
 * The save state of `editor` in the title row of the embed around `rootRef`, while `isShown`, for
 * content that saves on its own.
 */
export function SaveStatus({ rootRef, editor, isShown }: SaveStatusProps) {
    const slot = useEmbedBadgeSlot(rootRef, isShown);
    const state = useSyncExternalStore(
        editor.subscribeSaveState ?? subscribeToNothing,
        () => editor.getSaveState?.()
    );

    return slot && createPortal(<SaveStateBadge state={state} />, slot);
}

/**
 * Shows the content of `entity` after each save, also one made by another embed of it, once
 * `shownRef` is shown, and tells `editor` the version that it shows. Unsaved changes made in the
 * embed are kept, and replace that content when they save.
 */
export function useSavedContent(
    entity: FNote | FAttachment,
    editor: ContentEditor | undefined,
    setContent: (content: string) => void,
    shownRef: RefObject<Element | null>
) {
    const noteBlob = useNoteBlob(entity instanceof FNote ? entity : null, undefined, { shownRef });
    const [ attachmentContent, setAttachmentContent ] = useState<string>();
    const requestIdRef = useRef(0);
    const whenShown = useWhenShown(shownRef);
    const content = entity instanceof FNote ? noteBlob?.content : attachmentContent;

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (entity instanceof FNote) return;
        const rows = loadResults.getAttachmentRows();
        if (rows.some((row) => row.attachmentId === entity.attachmentId)) {
            const requestId = ++requestIdRef.current;
            void entity.getBlob().then((blob) => {
                if (requestId !== requestIdRef.current) return;
                whenShown(() => {
                    if (requestId === requestIdRef.current) {
                        setAttachmentContent(blob?.content);
                    }
                });
            });
        }
    });

    useEffect(() => {
        if (content !== undefined && editor?.getUnsavedContent() === undefined) {
            setContent(content);
            if (noteBlob) {
                editor?.setLoadedVersion?.(noteBlob.blobId, content);
            }
        }
    }, [ content ]);
}

function subscribeToNothing() {
    return () => {};
}
