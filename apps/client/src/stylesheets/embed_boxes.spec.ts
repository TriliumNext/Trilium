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

    it("stacks consecutive embeds, except extended code blocks", () => {
        // happy-dom ignores a rule with a line break inside `:has()`.
        const styles = readFileSync(join(__dirname, "style.css"), "utf8").replace(/\s+/g, " ");
        const embed = `<figure class="include-note"></figure>`;
        const codeBlock = `<figure class="include-note extended-code-block"></figure>`;
        document.head.innerHTML = `<style>${styles}</style>`;
        document.body.innerHTML = embed + embed + codeBlock + codeBlock + embed + embed;

        const looks = [ ...document.querySelectorAll("figure") ].map((figure) => {
            const style = getComputedStyle(figure);
            return [
                style.getPropertyValue("--_include-note-top-border-radius"),
                style.getPropertyValue("--_include-note-bottom-border-radius"),
                style.marginBottom
            ];
        });

        const firstOfStack = [ "", "0px", "3px" ];
        const lastOfStack = [ "0px", "", "10px" ];
        const standalone = [ "", "", "10px" ];
        expect(looks).toEqual([
            firstOfStack, lastOfStack, standalone, standalone, firstOfStack, lastOfStack
        ]);
    });
});
