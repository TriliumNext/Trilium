import { type ComponentProps, render } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../services/options";
import CodeBlock from "./CodeBlock";

vi.mock("../../services/clipboard_ext", () => ({ copyTextWithToast: vi.fn() }));

// ActionButton drags in tooltips and command wiring that are irrelevant here.
vi.mock("./ActionButton", () => ({ default: () => <button class="code-block-copy" /> }));

let container: HTMLDivElement;

beforeEach(() => {
    options.load({
        codeBlockTheme: "default:vs-code-light", codeBlockTabWidth: "4",
        codeBlockLineNumbers: "true"
    });
    container = document.createElement("div");
    document.body.appendChild(container);
});

afterEach(() => {
    render(null, container);
    container.remove();
});

describe("CodeBlock", () => {
    it("shows the code as text, never as markup", async () => {
        const code = "<img src=x onerror=alert(1)>\n<b>";
        render(<CodeBlock code={code} />, container);
        expect(getCode().textContent).toBe(code);

        await waitForPreview();
        expect(getCode().textContent).toBe(code);
        expect(getTokens()).toEqual([]);
        expect(container.querySelector("img, b")).toBeNull();
    });

    it("colors the code of a MIME type, in the lines that the plain code takes", async () => {
        render(<CodeBlock code={"{\"a\": 1}"} mimeType="application/json" />, container);
        const { className } = getPre();
        expect(className).toBe("code-block code-preview code-block-preview"
            + " code-preview-no-line-numbers copyable");

        await waitForPreview();
        expect(getTokens()).toEqual(expect.arrayContaining([ "\"a\"", "1" ]));
        expect([ ...getPre().classList ].sort()).toEqual(className.split(" ").sort());
    });

    it("colors the sections, keys and values of an INI file", async () => {
        const code = "[Security]\nenabled=true";
        render(<CodeBlock code={code} mimeType="text/x-ini" />, container);
        await waitForPreview();
        expect(getTokens()).toEqual([ "[Security]", "enabled", "true" ]);
    });

    it("wraps the lines and offers to copy the code as its props ask", async () => {
        const update = async (props: Partial<ComponentProps<typeof CodeBlock>>) => {
            render(<CodeBlock code="x" {...props} />, container);
            await waitForPreview();
            const { classList } = getPre();
            return {
                isWrapped: classList.contains("code-preview-wrap"),
                isCopyable: classList.contains("copyable"),
                hasButton: !!container.querySelector("button.code-block-copy"),
                isPreview: classList.contains("code-block-preview")
            };
        };

        expect(await update({}))
            .toEqual({ isWrapped: false, isCopyable: true, hasButton: true, isPreview: true });
        const wrapped = { isWrapped: true, isCopyable: false, hasButton: false, isPreview: true };
        expect(await update({ wrap: true, copyable: false })).toEqual(wrapped);
        // Another class alone shows no new preview.
        expect(await update({ wrap: true, copyable: false, className: "other" })).toEqual(wrapped);
        expect(getPre().classList).toContain("other");
    });

    it("marks every occurrence of the placeholder, also in the colored code", async () => {
        const code = "{\"a\": \"TOKEN b TOKEN\"}";
        render(
            <CodeBlock code={code} mimeType="application/json" placeholder="TOKEN" />,
            container
        );
        const marks = () => [ ...container.querySelectorAll(".code-block-placeholder") ]
            .map((mark) => mark.textContent);
        expect(marks()).toEqual([ "TOKEN", "TOKEN" ]);

        await waitForPreview();
        expect(marks()).toEqual([ "TOKEN", "TOKEN" ]);
        expect(container.querySelector("[class^=t] > .code-block-placeholder")).not.toBeNull();
        expect(getCode().textContent).toBe(code);
    });

    it("shows other code once its props change", async () => {
        render(<CodeBlock code="first" />, container);
        await waitForPreview();
        render(<CodeBlock code="second" />, container);
        expect(getCode().textContent).toBe("second");

        await waitForPreview();
        expect(getCode().textContent).toBe("second");
    });
});

function getPre() {
    const pre = container.querySelector("pre");
    if (!pre) throw new Error("Expected a <pre>.");
    return pre;
}

function getCode() {
    const code = container.querySelector("pre > code");
    if (!code) throw new Error("Expected a <code>.");
    return code;
}

/** Waits until the preview has replaced the plain code, which has no element per line. */
async function waitForPreview() {
    await vi.waitFor(() => {
        expect(getCode().querySelector(".code-preview-line")).not.toBeNull();
    }, { timeout: 5000 });
}

/** The texts in the code that the theme gives a color of their own. */
function getTokens() {
    return [ ...container.querySelectorAll(".code-preview-line span") ]
        .map((token) => token.textContent);
}
