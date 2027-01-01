import { describe, expect, it } from "vitest";

import { getMermaidConfig, parseMermaidTheme } from "./mermaid_config.js";

describe("getMermaidConfig", () => {
    it("keeps the colors and the edges that diagrams had before Mermaid 13", () => {
        expect(getMermaidConfig("default").theme).toBe("classic");
        expect(getMermaidConfig("dark").theme).toBe("classic-dark");
        expect(getMermaidConfig("forest").theme).toBe("forest");

        const config = getMermaidConfig("dark");
        expect(config.securityLevel).toBe("strict");
        expect(config.imageLabels).toBe(true);
        expect(config.output).toEqual({ cssVariables: false });
        expect(config.flowchart).toEqual({ useMaxWidth: false, curve: "basis" });
        expect(config.pie).toEqual({ useMaxWidth: true });
    });
});

describe("parseMermaidTheme", () => {
    it("trims a known theme and falls back to default for an empty or unknown one", () => {
        expect(parseMermaidTheme("  dark  ")).toBe("dark");
        expect(parseMermaidTheme("neutral")).toBe("neutral");
        expect(parseMermaidTheme("")).toBe("default");
        expect(parseMermaidTheme("midnight")).toBe("default");
    });
});
