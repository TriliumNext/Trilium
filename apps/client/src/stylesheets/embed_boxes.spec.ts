import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

describe("embed boxes", () => {
    afterEach(() => {
        document.head.innerHTML = "";
        document.body.innerHTML = "";
    });

    it("lets an extended code block, and no other embed, sit beside a wrapped box", () => {
        const styles = readFileSync(join(__dirname, "style.css"), "utf8");
        document.head.innerHTML = `<style>${styles}</style>`;
        document.body.innerHTML = `
            <figure class="include-note" data-box-size="full"></figure>
            <figure class="include-note extended-code-block" data-box-size="full"></figure>
            <figure class="include-note extended-code-block" data-box-size="resizable"
                data-position="right"></figure>`;

        const looks = [ ...document.querySelectorAll("figure") ].map((figure) => {
            const { clear, minWidth } = getComputedStyle(figure);
            return [ clear, minWidth ];
        });

        const besideWrappedBox = [ "none", "min(100%, 200px)" ];
        expect(looks).toEqual([ [ "both", "" ], besideWrappedBox, besideWrappedBox ]);
    });

    it("only shows bracket highlights in the focused, editable code embed", () => {
        const styles = readFileSync(join(__dirname, "style.css"), "utf8");
        document.head.innerHTML = `<style>
            .cm-matchingBracket, .cm-nonmatchingBracket {
                background-color: red;
                outline: 1px solid red;
                box-shadow: 0 0 2px red;
            }
            ${styles}
        </style>`;
        const marks = '<span class="cm-matchingBracket">(</span><span class="cm-nonmatchingBracket">]</span>';
        document.body.innerHTML = `
            <pre class="code-embed-editor"><div class="cm-editor">${marks}</div></pre>
            <pre class="code-embed-editor"><div class="cm-editor cm-focused">${marks}</div></pre>
            <pre class="code-embed-editor read-only"><div class="cm-editor cm-focused">${marks}</div></pre>`;

        const highlights = [ ...document.querySelectorAll("span") ].map((mark) => {
            const { backgroundColor, outlineStyle, boxShadow } = getComputedStyle(mark);
            return [ backgroundColor, outlineStyle, boxShadow ];
        });

        const hidden = [ "transparent", "none", "none" ];
        const visible = [ "red", "solid", "0 0 2px red" ];
        expect(highlights).toEqual([ hidden, hidden, visible, visible, hidden, hidden ]);
    });
});
