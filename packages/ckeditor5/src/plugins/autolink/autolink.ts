/**
 * Derived from `AutoLink` in `@ckeditor/ckeditor5-link` 49.2.1.
 * Copyright (c) 2003-2026, CKSource Holding sp. z o.o. All rights reserved.
 * Used under the GPL-2.0-or-later arm of CKEditor 5's dual license; see
 * https://ckeditor.com/legal/ckeditor-licensing-options.
 *
 * Modified by the Trilium Notes contributors: the URL pattern is built per editor and also matches
 * `<scheme>:` URLs for every scheme in `link.allowedProtocols`, which keep their own scheme instead
 * of receiving `link.defaultProtocol`.
 */
import {
    _hasLinkProtocol, addLinkProtocolIfApplicable, type ClipboardPipeline, Delete, type Editor,
    findAttributeRange, getLastTextLine, LinkEditing, type Model, type ModelPosition, type ModelRange,
    type ModelWriter, Plugin, TextWatcher
} from "ckeditor5";

const MIN_LINK_LENGTH_WITH_SPACE_AT_END = 4;
const URL_GROUP_IN_MATCH = 2;

/** Upstream's pattern for web addresses, bare `www.` hosts and e-mail addresses. */
const WEB_URL_PATTERN = "((?:(?:(?:https?|ftp):)?\\/\\/)(?:\\S+(?::\\S*)?@)?(?:(?:[1-9]\\d?|1\\d\\d|2[01]\\d|22[0-3])(?:\\.(?:1?\\d{1,2}|2[0-4]\\d|25[0-5])){2}(?:\\.(?:[1-9]\\d?|1\\d\\d|2[0-4]\\d|25[0-4]))|(((?!www\\.)|(www\\.))(?![-_])(?:[-_a-z0-9\\u00a1-\\uffff]{1,63}\\.)+(?:[a-z\\u00a1-\\uffff]{2,63}))|localhost)(?::\\d{2,5})?(?:[/?#]\\S*)?)|((www.|(\\S+@))((?![-_])(?:[-_a-z0-9\\u00a1-\\uffff]{1,63}\\.))+(?:[a-z\\u00a1-\\uffff]{2,63}))";

/** Schemes that {@link WEB_URL_PATTERN} already matches, with a host check of its own. */
const WEB_SCHEMES = new Set([ "http", "https", "ftp" ]);

/**
 * Turns a URL typed or pasted into a text note into a link: on a space after it, on Enter or
 * Shift+Enter, and on pasting it over selected text. Backspace right after the link undoes it.
 *
 * Replaces CKEditor's `AutoLink`, whose pattern knows only `http(s)`, `ftp`, `www.` and e-mail
 * addresses. This one also links `<scheme>:<something>` for every scheme of
 * `link.allowedProtocols`, so `gemini://…`, `obsidian://…` or `tel:…` link too.
 */
export default class AutoLink extends Plugin {
    /** Matches a linkable URL at the end of a text; group 2 holds the URL. */
    private readonly urlRegExp: RegExp;
    /** Matches a whole `<scheme>:` URL of `link.allowedProtocols`; `null` without any. */
    private readonly schemeRegExp: RegExp | null;

    static get requires() {
        return [ Delete, LinkEditing ] as const;
    }

    static get pluginName() {
        return "AutoLink" as const;
    }

    constructor(editor: Editor) {
        super(editor);
        const schemes = getExtraSchemes(editor);
        const schemePattern = schemes.length
            ? `(?:${schemes.map(escapeRegExp).join("|")}):\\/*[^\\s/]\\S*`
            : null;
        this.urlRegExp = new RegExp(
            `(^|\\s)(${schemePattern ? `${schemePattern}|` : ""}${WEB_URL_PATTERN})$`, "i");
        this.schemeRegExp = schemePattern ? new RegExp(`^(?:${schemePattern})$`, "i") : null;
    }

    init() {
        const selection = this.editor.model.document.selection;
        selection.on("change:range", () => {
            this.isEnabled = !selection.anchor?.parent.is("element", "codeBlock");
        });
        this.enableTypingHandling();
    }

    afterInit() {
        this.enableEnterHandling();
        this.enableShiftEnterHandling();
        this.enablePasteLinking();
    }

    /** Returns the range of the whole link that contains `position`, or `null` outside a link. */
    private expandLinkRange(model: Model, position: ModelPosition): ModelRange | null {
        const href = position.textNode?.getAttribute("linkHref");
        return href ? findAttributeRange(position, "linkHref", href, model) : null;
    }

    /** Extends the document selection to every link that intersects `selectedRange`. */
    private selectEntireLinks(writer: ModelWriter, selectedRange: ModelRange) {
        const model = this.editor.model;
        const { start: selStart, end: selEnd } = selectedRange;

        let updatedSelection = selectedRange.getJoined(
            this.expandLinkRange(model, selStart) ?? selectedRange);
        /* v8 ignore else -- a link around a position of `selectedRange` always intersects it */
        if (updatedSelection) {
            updatedSelection = updatedSelection.getJoined(
                this.expandLinkRange(model, selEnd) ?? selectedRange);
        }
        if (updatedSelection
            && (updatedSelection.start.isBefore(selStart) || updatedSelection.end.isAfter(selEnd))) {
            writer.setSelection(updatedSelection);
        }
    }

    private enablePasteLinking() {
        const editor = this.editor;
        const model = editor.model;
        const selection = model.document.selection;
        const clipboardPipeline: ClipboardPipeline = editor.plugins.get("ClipboardPipeline");
        const linkCommand = editor.commands.get("link");
        /* v8 ignore next -- `LinkEditing`, a required plugin, registers the link command */
        if (!linkCommand) return;

        clipboardPipeline.on("inputTransformation", (evt, data) => {
            if (!this.isEnabled || !linkCommand.isEnabled || selection.isCollapsed
                || data.method !== "paste" || selection.rangeCount > 1) {
                return;
            }
            const selectedRange = selection.getFirstRange();
            const newLink = data.dataTransfer.getData("text/plain");
            if (!selectedRange || !newLink) return;

            const matches = newLink.match(this.urlRegExp);
            if (matches?.[URL_GROUP_IN_MATCH] === newLink) {
                model.change((writer) => {
                    this.selectEntireLinks(writer, selectedRange);
                    linkCommand.execute(newLink);
                });
                evt.stop();
            }
        }, { priority: "high" });
    }

    private enableTypingHandling() {
        const editor = this.editor;
        const watcher = new TextWatcher(editor.model, (text) => {
            if (!isSingleSpaceAtTheEnd(text)) return;
            let mappedText = text.slice(0, -1);
            if ("!.:,;?".includes(mappedText[mappedText.length - 1])) {
                mappedText = mappedText.slice(0, -1);
            }
            const url = this.getUrlAtTextEnd(mappedText);
            if (url) {
                return { url, removedTrailingCharacters: text.length - mappedText.length };
            }
        });

        watcher.on("matched:data", (_evt, data) => {
            const { batch, range, url, removedTrailingCharacters } = data;
            if (!batch.isTyping) return;
            const linkEnd = range.end.getShiftedBy(-removedTrailingCharacters);
            const linkStart = linkEnd.getShiftedBy(-url.length);
            this.applyAutoLink(url, editor.model.createRange(linkStart, linkEnd));
        });
        watcher.bind("isEnabled").to(this);
    }

    private enableEnterHandling() {
        const model = this.editor.model;
        const enterCommand = this.editor.commands.get("enter");
        if (!enterCommand) return;

        enterCommand.on("execute", () => {
            const position = model.document.selection.getFirstPosition();
            /* v8 ignore next -- the enter command always leaves the selection in a block */
            if (!position?.parent) return;
            const previous = position.parent.previousSibling;
            /* v8 ignore else -- the enter command puts the selection after the block it split */
            if (previous?.is("element")) {
                this.checkAndApplyAutoLinkOnRange(model.createRangeIn(previous));
            } else {
                this.checkAndApplyAutoLinkOnRange(
                    model.createRange(model.createPositionAt(position.parent, 0), position));
            }
        });
    }

    private enableShiftEnterHandling() {
        const model = this.editor.model;
        const shiftEnterCommand = this.editor.commands.get("shiftEnter");
        if (!shiftEnterCommand) return;

        shiftEnterCommand.on("execute", () => {
            const position = model.document.selection.getFirstPosition();
            /* v8 ignore next -- the shift+enter command always leaves the selection in a block */
            if (!position?.parent) return;
            const rangeToCheck = model.createRange(
                model.createPositionAt(position.parent, 0), position.getShiftedBy(-1));
            this.checkAndApplyAutoLinkOnRange(rangeToCheck);
        });
    }

    private checkAndApplyAutoLinkOnRange(rangeToCheck: ModelRange) {
        const model = this.editor.model;
        const { text, range } = getLastTextLine(rangeToCheck, model);
        const url = this.getUrlAtTextEnd(text);
        if (url) {
            this.applyAutoLink(url, model.createRange(range.end.getShiftedBy(-url.length), range.end));
        }
    }

    private applyAutoLink(url: string, range: ModelRange) {
        const model = this.editor.model;
        const hasOwnScheme = this.schemeRegExp?.test(url) ?? false;
        const fullUrl = hasOwnScheme
            ? url
            : addLinkProtocolIfApplicable(url, this.editor.config.get("link.defaultProtocol"));
        if (!this.isEnabled || !isLinkAllowedOnRange(range, model)
            || (!hasOwnScheme && !_hasLinkProtocol(fullUrl)) || linkIsAlreadySet(range)) {
            return;
        }

        const deletePlugin = this.editor.plugins.get(Delete);
        model.enqueueChange((writer) => {
            writer.setAttribute("linkHref", fullUrl, range);
            model.enqueueChange(() => {
                deletePlugin.requestUndoOnBackspace();
            });
        });
    }

    private getUrlAtTextEnd(text: string) {
        return this.urlRegExp.exec(text)?.[URL_GROUP_IN_MATCH] ?? null;
    }
}

/** The schemes of `link.allowedProtocols` that {@link WEB_URL_PATTERN} does not cover. */
function getExtraSchemes(editor: Editor) {
    const allowed = editor.config.get("link.allowedProtocols") ?? [];
    return allowed
        .map((scheme) => scheme.toLowerCase())
        .filter((scheme) => /^[a-z][a-z0-9+.-]*$/.test(scheme) && !WEB_SCHEMES.has(scheme));
}

function escapeRegExp(value: string) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSingleSpaceAtTheEnd(text: string) {
    return text.length > MIN_LINK_LENGTH_WITH_SPACE_AT_END
        && text[text.length - 1] === " "
        && text[text.length - 2] !== " ";
}

function isLinkAllowedOnRange(range: ModelRange, model: Model) {
    return model.schema.checkAttributeInSelection(model.createSelection(range), "linkHref");
}

function linkIsAlreadySet(range: ModelRange) {
    const item = range.start.nodeAfter;
    return !!item && item.hasAttribute("linkHref");
}
