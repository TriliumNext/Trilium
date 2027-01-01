/** The Mermaid themes a page can ask for through its `--mermaid-theme` CSS variable. */
export type MermaidTheme = "default" | "base" | "dark" | "forest" | "neutral";

const MERMAID_THEMES: ReadonlySet<string> = new Set<MermaidTheme>([ "default", "base", "dark", "forest", "neutral" ]);

/**
 * The names Mermaid 13 gives the themes that Mermaid 12 called `default` and `dark`. Its own
 * `default` and `dark` are new themes with other colors and shapes.
 */
const RENAMED_THEMES = { default: "classic", dark: "classic-dark" } as const;

/**
 * The Mermaid configuration every render path shares: the editor, read-only notes, Mermaid notes
 * and the share theme. Typed without Mermaid's own types so that commons need not depend on it;
 * the client returns it as `MermaidConfig`, which checks the shape.
 */
export function getMermaidConfig(theme: MermaidTheme) {
    return {
        theme: theme === "default" || theme === "dark" ? RENAMED_THEMES[theme] : theme,
        securityLevel: "strict",
        // Draws the `<img>` tags of labels, which are shown as text otherwise.
        imageLabels: true,
        // Writes plain colors instead of CSS variables and `color-mix()`, which image viewers and
        // editors cannot read in a saved or exported SVG.
        output: { cssVariables: false },
        // Mermaid 13 draws flowchart edges with right angles by default; `basis` keeps the curves
        // that diagrams already stored in notes were written with. Front matter overrides it.
        flowchart: { useMaxWidth: false, curve: "basis" },
        sequence: { useMaxWidth: false },
        gantt: { useMaxWidth: false },
        class: { useMaxWidth: false },
        state: { useMaxWidth: false },
        pie: { useMaxWidth: true },
        journey: { useMaxWidth: false },
        gitGraph: { useMaxWidth: false }
    } as const;
}

/** Reads a `--mermaid-theme` value, falling back to `default` when it is empty or unknown. */
export function parseMermaidTheme(value: string): MermaidTheme {
    const theme = value.trim();
    return MERMAID_THEMES.has(theme) ? theme as MermaidTheme : "default";
}
