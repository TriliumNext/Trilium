import { describe, expect, it, vi } from "vitest";

import math, { isTrustedCommand, renderFormulas, renderMathInElement } from "./math";

// KaTeX checks for standards mode when it loads, and happy-dom has no `document.compatMode`.
vi.hoisted(() => {
    Object.defineProperty(document, "compatMode", { value: "CSS1Compat", configurable: true });
});

describe("math", () => {
    it("renders formulas as HTML without MathML, labelled with their TeX", () => {
        const container = document.createElement("div");
        container.innerHTML = '<p><span class="math-tex">\\(x^2\\)</span> and '
            + '<span class="math-tex">\\[\\frac{a}{b}\\]</span></p>';
        const formula = document.createElement("span");
        formula.className = "math-tex";
        formula.textContent = "\\(z\\)";
        const element = document.createElement("span");

        renderMathInElement(container);
        renderMathInElement(formula);
        math.render("y_1", element, { displayMode: true });

        for (const root of [ container, formula, element ]) {
            expect(root.querySelector(".katex-html")).not.toBeNull();
            expect(root.querySelector("math")).toBeNull();
        }
        expect(labels(container)).toEqual([ "img x^2", "img \\frac{a}{b}" ]);
        expect(labels(formula)).toEqual([ "img z" ]);
        expect(labels(element)).toEqual([ "img y_1" ]);

        renderMathInElement(container);
        expect(labels(container)).toEqual([ "img x^2", "img \\frac{a}{b}" ]);
    });

    it("renders the formulas of note content with Trilium's macros, and an invalid one as an error", () => {
        const container = document.createElement("div");
        container.innerHTML = '<p><span class="math-tex">\\(\\differentialD x\\)</span> '
            + '<span class="math-tex">\\(\\frac{a}\\)</span></p>';

        renderFormulas(container);
        const [ macro, invalid ] = container.querySelectorAll("span.math-tex");
        // Without the macro, KaTeX shows the unknown command itself, in red.
        expect(macro.querySelector(".katex-html")?.textContent).toBe("dx");
        expect(invalid.querySelector(".katex-error")).not.toBeNull();
    });

    it("keeps the styling and links of a formula, but nothing that runs script or acts on the app", () => {
        const kept = renderTex(
            "\\htmlClass{a}{x} \\htmlStyle{color: red}{y} \\htmlData{note=1}{z} \\htmlId{b}{w}"
            + " \\href{https://example.com/}{l} \\includegraphics{https://example.com/a.png}");
        expect(kept.querySelector(".a")).not.toBeNull();
        expect(kept.querySelector<HTMLElement>("[style*=red]")).not.toBeNull();
        expect(kept.querySelector("[data-note='1']")).not.toBeNull();
        expect(kept.querySelector("#b")).not.toBeNull();
        expect(kept.querySelector("a")?.getAttribute("href")).toBe("https://example.com/");
        expect(kept.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.png");

        const refused = renderTex(
            "\\href{javascript:alert(1)}{l} \\url{JavaScript:alert(1)}"
            + " \\includegraphics{javascript:alert(1)}"
            + " \\htmlStyle{position: fixed; inset: 0}{y} \\htmlData{trigger-command=logout}{z}");
        expect(refused.querySelector(".katex")).not.toBeNull();
        expect(refused.querySelector("a, img, [data-trigger-command], [style*=fixed]")).toBeNull();
        // A command that a later version of KaTeX adds.
        expect(isTrustedCommand({ command: "\\unknown" } as never)).toBe(false);
    });
});

/** Renders `tex` as the formula of a note. */
function renderTex(tex: string) {
    const container = document.createElement("div");
    const formula = document.createElement("span");
    formula.className = "math-tex";
    formula.textContent = `\\(${tex}\\)`;
    container.append(formula);
    renderFormulas(container);
    return container;
}

function labels(root: Element) {
    return [ ...root.querySelectorAll(".katex") ]
        .map((formula) => `${formula.getAttribute("role")} ${formula.getAttribute("aria-label")}`);
}
