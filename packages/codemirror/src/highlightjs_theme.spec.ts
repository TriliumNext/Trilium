import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { describe, expect, it } from "vitest";

import ColorThemes from "./color_themes.js";
import { buildHighlightJsCss } from "./highlightjs_theme.js";
import { readPreviewTheme } from "./preview_theme.js";

describe("buildHighlightJsCss", () => {
    it("gives code the colors of each theme, for the scopes that most languages have", async () => {
        const scopes = [ "comment", "keyword", "number", "string", "title", "subst" ];
        for (const { id, load } of ColorThemes) {
            const rules = buildHighlightJsCss(readPreviewTheme(id, await load())).split("\n");
            expect(rules[0], id).toMatch(new RegExp(
                String.raw`^\.hljs, \.ck-content pre\.hljs \{ color: \S.*; `
                + String.raw`background: var\(--code-block-background-${id}, .+\); \}$`
            ));
            const colored = rules.filter((rule) => / color: \S/.test(rule));
            const missing = scopes.filter((scope) =>
                !colored.some((rule) => rule.startsWith(`.hljs-${scope}`)));
            expect(missing, id).toEqual([]);
        }
    });

    it("colors a scope as the first of its tags that the theme styles, or not at all", () => {
        const theme = readPreviewTheme("custom", syntaxHighlighting(HighlightStyle.define([
            { tag: tags.keyword, class: "keyword", color: "red", fontWeight: "bold" },
            { tag: tags.bool, color: "blue" },
            { tag: tags.className, color: "green" }
        ])));

        expect(buildHighlightJsCss(theme).split("\n")).toEqual([
            ".hljs, .ck-content pre.hljs {  }",
            ".hljs-keyword, .hljs-template-tag { color: red; font-weight: bold; }",
            ".hljs-literal { color: blue; }",
            ".hljs-symbol { color: red; font-weight: bold; }",
            ".hljs-title.class_ { color: green; }",
            ".hljs-variable.language_ { color: red; font-weight: bold; }",
            ".hljs-selector-class, .hljs-selector-pseudo { color: green; }",
            ".hljs-selector-id { color: green; }",
            ".hljs-meta { color: red; font-weight: bold; }",
            ".hljs-bullet { color: red; font-weight: bold; }"
        ]);
    });
});
