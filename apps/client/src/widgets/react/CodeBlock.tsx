import "@triliumnext/codemirror/src/code_preview.css";
import "./CodeBlock.css";

import clsx from "clsx";
import { useLayoutEffect, useRef } from "preact/hooks";

import { copyTextWithToast } from "../../services/clipboard_ext";
import { t } from "../../services/i18n";
import { PLAIN_TEXT_MIME } from "../../services/mime_types";
import { showCodeBlock } from "../../services/syntax_highlight";
import ActionButton from "./ActionButton";

interface CodeBlockProps {
    /** The code to display. Rendered verbatim — never interpreted as HTML. */
    code: string;
    /** The MIME type that colors the code, such as `application/json`. Plain when left out. */
    mimeType?: string;
    /**
     * A literal in `code` that the user is meant to substitute, e.g. `your-etapi-token`.
     * Every occurrence is marked so it reads as a blank to fill in rather than as part of
     * the snippet. Matched verbatim, not as a pattern.
     */
    placeholder?: string;
    /** Shows a copy-to-clipboard button in the corner. */
    copyable?: boolean;
    /** Wraps long lines instead of scrolling horizontally. */
    wrap?: boolean;
    className?: string;
}

/**
 * A read-only code block for code that the UI renders directly (options screens, dialogs, file
 * notes). It shows the code as the code blocks of notes do, in the same theme, without line
 * numbers.
 */
export default function CodeBlock({
    code, mimeType = PLAIN_TEXT_MIME, placeholder, copyable = true, wrap = false, className
}: CodeBlockProps) {
    const codeRef = useRef<HTMLElement>(null);

    // Preact does not manage the content of the `<code>`, which `showCodeBlock()` replaces. The
    // first frame shows the plain code.
    useLayoutEffect(() => {
        const element = codeRef.current;
        if (!element) return;

        const onShown = () => markPlaceholder(element, placeholder);
        element.textContent = code;
        onShown();
        void showCodeBlock(element, {
            mime: mimeType, lines: { isWrapped: wrap, hasLineNumbers: false }, onShown
        });
    }, [ code, mimeType, placeholder, wrap ]);

    return (
        <pre
            // With the classes of the preview, the plain code takes the same place.
            className={clsx(
                "code-block code-preview code-block-preview code-preview-no-line-numbers",
                wrap && "code-preview-wrap", copyable && "copyable", className
            )}
        >
            <code ref={codeRef} className="code-preview-content" />
            {copyable && (
                <ActionButton
                    className="code-block-copy"
                    icon="bx bx-copy"
                    text={t("code_block.copy_title")}
                    onClick={(e) => {
                        e.stopPropagation();
                        copyTextWithToast(code);
                    }}
                />
            )}
        </pre>
    );
}

/**
 * Wraps every verbatim occurrence of `placeholder` in a marker span.
 *
 * Runs over the rendered DOM rather than the source string because it has to work on the
 * colored code too, where the text is already split across the token
 * spans. An occurrence straddling two of those spans is left unmarked — that only costs
 * the visual hint, so it degrades quietly instead of mangling the snippet.
 */
function markPlaceholder(root: HTMLElement, placeholder: string | undefined) {
    if (!placeholder) {
        return;
    }

    // Collected up front: splitting text nodes while the walker is still traversing them
    // would have it revisit the pieces it just created.
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const candidates: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent?.includes(placeholder)) {
            candidates.push(node as Text);
        }
    }

    for (const candidate of candidates) {
        let remainder: Text | null = candidate;
        while (remainder) {
            const index = remainder.data.indexOf(placeholder);
            if (index < 0) {
                break;
            }
            const match: Text = remainder.splitText(index);
            remainder = match.splitText(placeholder.length);

            const marker = document.createElement("span");
            marker.className = "code-block-placeholder";
            match.replaceWith(marker);
            marker.appendChild(match);
        }
    }
}
