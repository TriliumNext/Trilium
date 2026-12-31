import type { InlineEmbedSource } from "@triliumnext/ckeditor5";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ renderMermaidSvg: vi.fn<(source: string) => Promise<string>>() }));

vi.mock("./mermaid", () => ({ renderMermaidSvg: mocks.renderMermaidSvg }));
vi.mock("../widgets/type_widgets/mermaid/MermaidDiagram", () => ({ default: function MermaidDiagram() { return null; } }));

import MermaidDiagram from "../widgets/type_widgets/mermaid/MermaidDiagram";
import { InlineCodeEmbed } from "../widgets/type_widgets/code/CodeEmbed";
import { getInlineEmbedType, getSourceEmbedTypeByContentType, getSourceEmbedTypeByLanguage } from "./source_embeds";

describe("getInlineEmbedType", () => {
    it("is the source embed type of a diagram language, else an extended code block", async () => {
        expect(getInlineEmbedType("mermaid")).toBe(getSourceEmbedTypeByLanguage("mermaid"));

        const codeBlock = getInlineEmbedType("text-x-python");
        expect(codeBlock.contentType).toBe("extendedCodeBlock");
        expect(await codeBlock.load()).toBe(InlineCodeEmbed);
    });

    it("has a placeholder for the code editor only, which a note can hold many of", async () => {
        const source: InlineEmbedSource = {
            language: "text-x-python",
            getSource: () => "pass",
            setSource: () => {},
            subscribe: () => () => {},
            isReadOnly: () => false
        };
        const embed = document.createElement("figure");
        const placeholder = await getInlineEmbedType(source.language)
            .renderPlaceholder?.(source, embed);
        expect(placeholder?.querySelector("pre .cm-content")?.textContent).toBe("pass\n");
        expect(getInlineEmbedType("mermaid").renderPlaceholder).toBeUndefined();
    });
});

describe("Mermaid source embed", () => {
    it("is found by content type and loads the diagram component", async () => {
        const mermaid = getSourceEmbedTypeByContentType("mermaidDiagram");
        expect(mermaid).toBe(getSourceEmbedTypeByLanguage("mermaid"));
        expect(getSourceEmbedTypeByContentType("unknown")).toBeUndefined();
        expect(await mermaid?.load()).toBe(MermaidDiagram);
    });

    it("renders a preview as SVG, or the error's message when rendering fails", async () => {
        const mermaid = getSourceEmbedTypeByContentType("mermaidDiagram");
        const container = document.createElement("div");

        mocks.renderMermaidSvg.mockResolvedValueOnce("<svg class=\"diagram\"></svg>");
        await mermaid?.renderPreview("graph TD", container, { mermaidTheme: "dark" });
        expect(mocks.renderMermaidSvg).toHaveBeenCalledWith("graph TD", "dark");
        expect(container.querySelector("svg.diagram")).not.toBeNull();

        mocks.renderMermaidSvg.mockRejectedValueOnce(new Error("parse error"));
        await mermaid?.renderPreview("bad", container);
        expect(container.querySelector("svg")).toBeNull();
        expect(container.textContent).toBe("parse error");

        mocks.renderMermaidSvg.mockRejectedValueOnce(null);
        await mermaid?.renderPreview("bad", container);
        expect(container.textContent).toBe("null");
    });
});
