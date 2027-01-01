import { trimIndentation } from "@triliumnext/commons/src/lib/test-utils.js";
import { describe, expect, it, vi } from "vitest";

const mermaidMock = vi.hoisted(() => ({
    initialize: vi.fn(),
    registerIconPacks: vi.fn((_packs: IconPack[]) => {}),
    render: vi.fn(async (_id: string, _source: string) => ({ svg: "<svg><br>&nbsp;</svg>" }))
}));
vi.mock("@mermaid-js/mermaid-max", () => ({ default: mermaidMock }));

import {
    getMermaidConfig, getMermaidTheme, postprocessMermaidSvg, renderMermaidSvg
} from "./mermaid.js";

interface IconPack {
    name: string;
    loader: () => Promise<{ icons: Record<string, unknown> }>;
}

describe("Mermaid", () => {
    it("converts <br> properly", () => {
        const before = trimIndentation`\
            <g transform="translate(-55.71875, -24)" style="color:black !important" class="label">
            <rect></rect>
            <foreignObject height="48" width="111.4375">
                <div xmlns="http://www.w3.org/1999/xhtml"
                style="color: black !important; display: table-cell; white-space: nowrap; line-height: 1.5; max-width: 200px; text-align: center;">
                <span class="nodeLabel" style="color:black !important">
                    <p>Verify Output<br>Against<BR > Criteria</p>
                </span>
                </div>
            </foreignObject>
            </g>
        `;
        const after = trimIndentation`\
            <g transform="translate(-55.71875, -24)" style="color:black !important" class="label">
            <rect></rect>
            <foreignObject height="48" width="111.4375">
                <div xmlns="http://www.w3.org/1999/xhtml"
                style="color: black !important; display: table-cell; white-space: nowrap; line-height: 1.5; max-width: 200px; text-align: center;">
                <span class="nodeLabel" style="color:black !important">
                    <p>Verify Output<br/>Against<br/> Criteria</p>
                </span>
                </div>
            </foreignObject>
            </g>
        `;
        expect(postprocessMermaidSvg(before)).toBe(after);
    });

    it("replaces &nbsp; with numeric entity for valid XML", () => {
        expect(postprocessMermaidSvg("<text>a&nbsp;b&nbsp;&nbsp;c</text>"))
            .toBe("<text>a&#160;b&#160;&#160;c</text>");
    });
});

describe("getMermaidConfig", () => {
    it("reads the --mermaid-theme CSS variable (trimmed) and keeps the static options", () => {
        document.documentElement.style.setProperty("--mermaid-theme", "  dark  ");

        const config = getMermaidConfig();

        expect(config.theme).toBe("classic-dark");
        expect(config.securityLevel).toBe("strict");
        expect(config.flowchart).toEqual({ useMaxWidth: false, curve: "basis" });
        expect(config.sequence).toEqual({ useMaxWidth: false });
        expect(config.gantt).toEqual({ useMaxWidth: false });
        expect(config.class).toEqual({ useMaxWidth: false });
        expect(config.state).toEqual({ useMaxWidth: false });
        expect(config.pie).toEqual({ useMaxWidth: true });
        expect(config.journey).toEqual({ useMaxWidth: false });
        expect(config.gitGraph).toEqual({ useMaxWidth: false });

        document.documentElement.style.removeProperty("--mermaid-theme");
    });

    it("takes a theme given to it over the --mermaid-theme of the page", () => {
        document.documentElement.style.setProperty("--mermaid-theme", "default");
        expect(getMermaidConfig("dark").theme).toBe("classic-dark");
        document.documentElement.style.removeProperty("--mermaid-theme");
    });
});

describe("getMermaidTheme", () => {
    it("reads --mermaid-theme where an element is, and from the page for a detached one", () => {
        document.documentElement.style.setProperty("--mermaid-theme", "dark");
        const host = document.createElement("div");
        host.style.setProperty("--mermaid-theme", "neutral");
        document.body.append(host);

        expect(getMermaidTheme(host)).toBe("neutral");
        expect(getMermaidTheme(document.createElement("div"))).toBe("dark");

        host.remove();
        document.documentElement.style.removeProperty("--mermaid-theme");
    });
});

describe("renderMermaidSvg", () => {
    it("renders nothing for blank source without loading Mermaid", async () => {
        expect(await renderMermaidSvg("  \n ")).toBe("");
        expect(mermaidMock.render).not.toHaveBeenCalled();
    });

    it("renders under a fresh id each time and post-processes the SVG", async () => {
        expect(await renderMermaidSvg("graph TD; A-->B")).toBe("<svg><br/>&#160;</svg>");
        await renderMermaidSvg("graph TD; B-->C");

        expect(mermaidMock.initialize).toHaveBeenCalledWith(
            expect.objectContaining({ startOnLoad: false, theme: "classic" }));
        const [ firstId, firstSource ] = mermaidMock.render.mock.calls[0];
        const [ secondId ] = mermaidMock.render.mock.calls[1];
        expect(firstSource).toBe("graph TD; A-->B");
        expect(firstId).toMatch(/^mermaid-graph-\d+$/);
        expect(secondId).not.toBe(firstId);
    });

    it("registers the Font Awesome icons that labels name", async () => {
        await renderMermaidSvg("graph TD; A[fa:fa-car]");
        const packs = mermaidMock.registerIconPacks.mock.lastCall?.[0] ?? [];
        expect(packs.map(({ name }) => name)).toEqual([ "fa", "fas" ]);
        for (const { loader } of packs) {
            expect((await loader()).icons).toHaveProperty("car");
        }
    });

    it("renders in the theme given to it", async () => {
        document.documentElement.style.setProperty("--mermaid-theme", "default");
        mermaidMock.initialize.mockClear();
        await renderMermaidSvg("graph TD; A-->B", "dark");
        document.documentElement.style.removeProperty("--mermaid-theme");
        expect(mermaidMock.initialize)
            .toHaveBeenCalledWith(expect.objectContaining({ theme: "classic-dark" }));
    });
});
