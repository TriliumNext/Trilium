import { Suspense } from "preact/compat";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { isHtmlEmpty } from "../../../services/utils";
import { findTextEditorIn } from "../../type_widgets/text/editable_embed";
import TextEmbedEditor from "../../type_widgets/text/TextEmbedEditor";

/** How long the editor can take to load before it is shown anyway. */
const READY_TIMEOUT = 3000;
/** How long the editor can take to be shown after it is ready, after which it is not focused. */
const FOCUS_TIMEOUT = 1000;

interface SlideEditorProps {
    note: FNote;
    /** Called once the editor holds the slide's content and can replace the rendered slide. */
    onReady(): void;
    onFinish(): void;
    /** Receives the content of the editor as it goes away, and the save of what is left. */
    onClose(content: string, save: Promise<boolean>): void;
}

/**
 * Edits a text slide in place, inside the slide's frame in the shadow root, so that the slide's
 * theme styles the text being edited. Escape finishes editing, unless the editor already handled
 * it.
 */
export default function SlideEditor({ note, onReady, onFinish, onClose }: SlideEditorProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const onReadyRef = useRef(onReady);
    onReadyRef.current = onReady;

    // A layout effect, so the editor's styles are in the shadow root before the editor paints.
    useLayoutEffect(() => {
        const root = rootRef.current?.getRootNode();
        if (root instanceof ShadowRoot) return adoptEditorStyleSheet(root);
    }, []);

    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        return whenEditorHoldsContent(root, note, () => onReadyRef.current());
    }, [ note ]);

    return (
        <div
            ref={rootRef}
            className="slide-editor-root"
            onKeyDown={(e) => {
                if (e.key === "Escape" && !e.defaultPrevented) {
                    e.preventDefault();
                    onFinish();
                }
            }}
        >
            <Suspense fallback={null}>
                <TextEmbedEditor note={note} hasFixedToolbar={false} onClose={onClose} />
            </Suspense>
        </div>
    );
}

/**
 * Calls `onReady` once the text editor inside `root` holds the content of `note`, then focuses the
 * editor, which could not take the focus while hidden. An editor with no content is ready once
 * it exists, if the note is empty too. Returns the function that stops waiting.
 */
export function whenEditorHoldsContent(root: HTMLElement, note: FNote, onReady: () => void) {
    let isNoteEmpty: boolean | undefined;
    let isReady = false;
    let isStopped = false;
    let focusFrame: number | undefined;

    const check = () => {
        if (isReady || !findTextEditorIn(root) || isNoteEmpty === undefined) return;
        if (!isNoteEmpty && isHtmlEmpty(findTextEditorIn(root)?.getData() ?? "")) return;
        finish();
    };
    const finish = () => {
        isReady = true;
        observer.disconnect();
        clearTimeout(timeout);
        onReady();
        focusWhenShown(performance.now() + FOCUS_TIMEOUT);
    };
    // The slides render in an effect after `onReady`, and a hidden editor cannot take the focus.
    const focusWhenShown = (deadline: number) => {
        const editor = findTextEditorIn(root);
        const editable = editor?.editing.view.getDomRoot();
        if (isStopped || !editor || !editable) return;
        if (getComputedStyle(editable).visibility !== "hidden") {
            editor.editing.view.focus();
        } else if (performance.now() < deadline) {
            focusFrame = requestAnimationFrame(() => focusWhenShown(deadline));
        }
    };

    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const timeout = setTimeout(finish, READY_TIMEOUT);
    void note.getContent().then((content) => {
        isNoteEmpty = isHtmlEmpty(content ?? "");
        check();
    });

    return () => {
        isStopped = true;
        isReady = true;
        observer.disconnect();
        clearTimeout(timeout);
        if (focusFrame !== undefined) cancelAnimationFrame(focusFrame);
    };
}

/**
 * Adds the editor's styles to `root` and returns the function that removes them. Each stylesheet
 * of the document becomes one adopted stylesheet, built on the first edit that sees it and shared
 * by every later one. Stylesheets that load while an editor is open, such as those of an embed's
 * lazy component, are added to every open editor.
 *
 * The rules go in a cascade layer, which the theme's unlayered rules outrank whatever their
 * specificity, so the slide keeps the theme's spacing where both set it. The margins CKEditor
 * gives the first and last block of an inline editor are reverted, so the edited slide is as tall
 * as the rendered one.
 */
export function adoptEditorStyleSheet(root: ShadowRoot) {
    adoptedSheetsByRoot.set(root, []);
    updateAdoptedSheets();
    stopWatchingStyleSheets ??= watchDocumentStyleSheets(updateAdoptedSheets);

    return () => {
        const adopted = adoptedSheetsByRoot.get(root) ?? [];
        adoptedSheetsByRoot.delete(root);
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => !adopted.includes(sheet));
        if (!adoptedSheetsByRoot.size) {
            stopWatchingStyleSheets?.();
            stopWatchingStyleSheets = undefined;
        }
    };
}

/** The sheets each open editor's shadow root adopted from {@link adoptEditorStyleSheet}. */
const adoptedSheetsByRoot = new Map<ShadowRoot, CSSStyleSheet[]>();
/** The adopted stylesheet built from each stylesheet of the document, `null` for one with no rules to copy. */
const convertedSheets = new WeakMap<CSSStyleSheet, CSSStyleSheet | null>();
let edgeMarginSheet: CSSStyleSheet | undefined;
let stopWatchingStyleSheets: (() => void) | undefined;

function updateAdoptedSheets() {
    const sheets = getEditorStyleSheets();
    for (const [ root, adopted ] of adoptedSheetsByRoot) {
        root.adoptedStyleSheets = [
            ...root.adoptedStyleSheets.filter((sheet) => !adopted.includes(sheet)),
            ...sheets
        ];
        adoptedSheetsByRoot.set(root, sheets);
    }
}

function getEditorStyleSheets() {
    const sheets: CSSStyleSheet[] = [];
    for (const documentSheet of document.styleSheets) {
        let sheet = convertedSheets.get(documentSheet);
        if (sheet === undefined) {
            const css = buildEditorCss(documentSheet);
            sheet = css ? new CSSStyleSheet() : null;
            sheet?.replaceSync(css);
            convertedSheets.set(documentSheet, sheet);
        }
        if (sheet) sheets.push(sheet);
    }

    if (!edgeMarginSheet) {
        edgeMarginSheet = new CSSStyleSheet();
        edgeMarginSheet.replaceSync(`@layer slide-editor {
.ck.ck-editor__editable_inline > :first-child { margin-top: revert-layer; }
.ck.ck-editor__editable_inline > :last-child { margin-bottom: revert-layer; }
}`);
    }
    sheets.push(edgeMarginSheet);
    return sheets;
}

/**
 * The CSS that styles the editor in a slide from `sheet`: the editor's UI rules, and every rule
 * scoped to the boxes of embeds, whose title row, layout and controls are app UI rather than slide
 * content.
 */
function buildEditorCss(sheet: CSSStyleSheet) {
    const editorCss = collectEditorStylesheet([ sheet ]);
    const embedCss = collectEmbedStylesheet([ sheet ]);
    if (!editorCss && !embedCss) return "";

    return `@layer slide-editor {
${editorCss}
${embedCss && `@scope (.include-note) {\n${embedCss}\n}`}
}`;
}

/**
 * Calls `onChange` when a stylesheet is added to or removed from the document, or one finishes
 * loading. Returns the function that stops watching.
 */
function watchDocumentStyleSheets(onChange: () => void) {
    let isPending = false;
    const scheduleChange = () => {
        if (isPending) return;
        isPending = true;
        queueMicrotask(() => {
            isPending = false;
            onChange();
        });
    };

    const observer = new MutationObserver(scheduleChange);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    // A `load` event does not bubble, but reaches a listener in the capture phase.
    document.head.addEventListener("load", scheduleChange, true);
    return () => {
        observer.disconnect();
        document.head.removeEventListener("load", scheduleChange, true);
    };
}

/**
 * Copies the document's rules for the editor UI, which CKEditor mounts in the shadow root along
 * with its balloons and toolbars, where the document's stylesheets do not apply. A rule is copied
 * when its selector names a CKEditor class other than `.ck-content`, so the rules that style the
 * content stay out and the slide's theme styles the text. `@keyframes` are copied for the editor's
 * animations.
 */
export function collectEditorStylesheet(styleSheets: Iterable<CSSStyleSheet> = document.styleSheets) {
    return collectStylesheets(styleSheets, { isCopied: isEditorSelector, hasKeyframes: true });
}

/**
 * Copies every style rule of the document, for the boxes of embeds in the slide, which
 * {@link buildEditorCss} scopes to them.
 */
export function collectEmbedStylesheet(styleSheets: Iterable<CSSStyleSheet> = document.styleSheets) {
    return collectStylesheets(styleSheets, { isCopied: () => true, hasKeyframes: false });
}

interface RuleFilter {
    /** Whether a style rule with the given selector is copied. */
    isCopied(selector: string): boolean;
    hasKeyframes: boolean;
}

function collectStylesheets(styleSheets: Iterable<CSSStyleSheet>, filter: RuleFilter) {
    const css: string[] = [];
    for (const sheet of styleSheets) {
        let rules: CSSRuleList;
        try {
            rules = sheet.cssRules;
        } catch {
            // A cross-origin stylesheet does not expose its rules.
            continue;
        }
        collectRules(rules, css, filter);
    }
    return css.join("\n");
}

function collectRules(rules: CSSRuleList, css: string[], filter: RuleFilter) {
    for (const rule of rules) {
        if (rule instanceof CSSStyleRule) {
            if (filter.isCopied(rule.selectorText)) css.push(rule.cssText);
        } else if (rule instanceof CSSKeyframesRule) {
            if (filter.hasKeyframes) css.push(rule.cssText);
        } else if (isLayerBlockRule(rule)) {
            // The copies already go in a layer of their own.
            collectRules(rule.cssRules, css, filter);
        } else {
            const condition = getConditionPrelude(rule);
            if (!condition) continue;
            const inner: string[] = [];
            collectRules((rule as CSSConditionRule).cssRules, inner, filter);
            if (inner.length) {
                css.push(`${condition} {\n${inner.join("\n")}\n}`);
            }
        }
    }
}

/** The prelude of a conditional group rule (`@media`, `@supports`, `@container`), else `null`. */
function getConditionPrelude(rule: CSSRule) {
    if (rule instanceof CSSMediaRule) return `@media ${rule.conditionText}`;
    if (rule instanceof CSSSupportsRule) return `@supports ${rule.conditionText}`;
    if (typeof CSSContainerRule !== "undefined" && rule instanceof CSSContainerRule) {
        return `@container ${rule.containerName} ${rule.containerQuery}`;
    }
    return null;
}

function isLayerBlockRule(rule: CSSRule): rule is CSSLayerBlockRule {
    return typeof CSSLayerBlockRule !== "undefined" && rule instanceof CSSLayerBlockRule;
}

function isEditorSelector(selector: string) {
    return selector.match(/\.ck[\w-]*/g)?.some((className) => className !== ".ck-content") ?? false;
}
