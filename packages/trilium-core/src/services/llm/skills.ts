/**
 * The skill sheets: instruction sets an LLM loads on demand when a question
 * needs knowledge the system prompt has no room for (search syntax, the
 * scripting APIs, how a dashboard is put together).
 *
 * The sheets themselves are markdown under `src/assets/llm/skills`, and how a
 * host gets at them differs by runtime — the server reads them off disk, the
 * browser build has them inlined by its bundler — so this module carries only
 * the catalog and the seam. Kept apart from {@link ../tools/skill_tools.js} so
 * that registering a reader costs a host nothing but this file: the tool module
 * reaches the AI SDK through the tool registry, which the standalone build goes
 * to some length to keep out of its startup path.
 */

interface SkillDefinition {
    name: string;
    /** Long description shown in the load_skill tool's listing. */
    description: string;
    /** Short noun phrase for inline use in the system prompt. */
    summary: string;
    /** Markdown file under `src/assets/llm/skills`, which is what a reader is asked for. */
    file: string;
    /**
     * Markdown file under `src/assets/llm/skills` that `readSkill()` appends to the sheet: the API
     * reference `pnpm edit-docs:sync-docs` generates from `script_api.ts`.
     */
    reference?: string;
}

export const SKILLS: SkillDefinition[] = [
    {
        name: "search_syntax",
        description: "Trilium search query syntax reference — labels, relations, note properties, boolean logic, ordering, and more.",
        summary: "Trilium search query syntax",
        file: "search_syntax.md"
    },
    {
        name: "backend_scripting",
        description: "Backend (Node.js) scripting API — creating notes, handling events, accessing entities, database operations, and automation.",
        summary: "the backend Node.js scripting API",
        file: "backend_scripting.md",
        reference: "backend_scripting_api.md"
    },
    {
        name: "frontend_scripting",
        description: "Frontend (browser) scripting API — UI widgets, navigation, dialogs, editor access, Preact/JSX components, and keyboard shortcuts.",
        summary: "the frontend browser scripting API",
        file: "frontend_scripting.md",
        reference: "frontend_scripting_api.md"
    },
    {
        name: "dashboards",
        description: "Dashboard collections — creating a dashboard note, adding widgets (text, diagrams, web views), and building interactive widgets with Preact render notes.",
        summary: "creating dashboard collections and their widgets",
        file: "dashboards.md"
    },
    {
        name: "presentations",
        description: "Presentation collections — creating a slide deck from notes, slide types, vertical slides, themes, backgrounds, and how to write good slides.",
        summary: "creating presentations (slide decks)",
        file: "presentations.md"
    },
    {
        name: "reminders",
        description: "Reminders: creating them at a date or for a calendar event, finding them by "
            + "date, answering the pending ones, and how a reminder differs from moving an event.",
        summary: "creating, finding and answering reminders",
        file: "reminders.md"
    },
    {
        name: "spreadsheets",
        description: "Spreadsheet notes: sheet discovery, A1 range reads and version-checked range writes.",
        summary: "reading and editing spreadsheet notes",
        file: "spreadsheets.md"
    }
];

/** Host-provided reader for the sheets. See {@link registerSkillReader}. */
let skillReader: ((file: string) => string | null) | null = null;

/**
 * Register the host's reader for skill sheets, keyed by the file name in
 * {@link SKILLS}.
 *
 * Must answer synchronously, because a tool's `execute` does — so a host that
 * cannot read on demand (no filesystem) inlines or preloads the sheets and
 * answers from memory.
 */
export function registerSkillReader(reader: (file: string) => string | null) {
    skillReader = reader;
}

/**
 * The sheet's markdown, followed by its API reference when it has one, or null
 * when the skill is unknown to the catalog or the host cannot produce the sheet.
 */
export function readSkill(name: string): string | null {
    const skill = SKILLS.find((s) => s.name === name);
    if (!skill || !skillReader) {
        return null;
    }

    const sheet = skillReader(skill.file);
    const reference = skill.reference ? skillReader(skill.reference) : null;
    return sheet && reference ? `${sheet.trimEnd()}\n\n${reference}` : sheet;
}

/**
 * Returns an inline-prose summary of available skills for the system prompt.
 * Deliberately NOT a bulleted list — bullets with `- name: description` look
 * like a tool catalog to some models (notably Gemini), which then hallucinate
 * calls to the skill names as if they were tools.
 */
export function getSkillsSummary(): string {
    return SKILLS.map((s) => `"${s.name}" for ${s.summary}`).join(", ");
}
