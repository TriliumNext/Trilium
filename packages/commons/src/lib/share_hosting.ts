import type { ShareThemeManifest } from "./shared_types.js";

/**
 * The view types of the collections a shared page shows with the app's own view. The app build
 * checks that each has a `view:<viewType>` group in the share theme's manifest.
 */
export const SHARE_HOSTED_VIEW_TYPES: readonly string[] = [
    "board", "calendar", "dashboard", "geoMap", "presentation", "table"
];

/**
 * The note types a shared page shows with the app's own widget, or with a viewer of the share
 * theme. The app build checks that each has a `type:<noteType>` group in the share theme's
 * manifest.
 */
export const SHARE_HOSTED_NOTE_TYPES: readonly string[] = [
    "canvas", "image", "mermaid", "mindMap", "noteMap", "plugin", "relationMap", "render", "spreadsheet"
];

/**
 * The CodeMirror themes of the code notes and the code blocks on a shared page, one per share
 * theme mode. `key` is the prefix of the class names of the tokens, `scope` the selector the CSS of
 * the theme is under.
 */
export const SHARE_CODE_PREVIEW_THEMES: readonly { id: string; key: string; scope: string }[] = [
    { id: "vs-code-light", key: "l", scope: ":where(html.theme-light)" },
    { id: "vs-code-dark", key: "d", scope: ":where(html.theme-dark)" }
];

/**
 * Returns `names` and every group they require in `requires`, directly or through the groups
 * they require, each once.
 */
export function resolveShareThemeGroups(
    requires: Record<string, string[]>,
    names: Iterable<string>
) {
    const resolved = new Set<string>();
    const pending = [ ...names ];
    for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
        if (!resolved.has(name)) {
            resolved.add(name);
            pending.push(...requires[name] ?? []);
        }
    }
    return [ ...resolved ];
}

/**
 * Returns the key of a note map request, the same for the same root, view, depth and relation
 * filters in any order, under which the static export indexes the map it computed for that request.
 * Only the key of the link map (`rootLinks`) holds the depth, as the other views do not follow
 * relations.
 */
export function getNoteMapDataKey(
    mapRootNoteId: string,
    mapType: "rootLinks" | "link" | "tree",
    filters: { excludeRelations: string[]; includeRelations: string[]; depth?: number }
) {
    const params = new URLSearchParams([
        ...[ ...filters.excludeRelations ].sort().map((name) => [ "exclude", name ]),
        ...[ ...filters.includeRelations ].sort().map((name) => [ "include", name ]),
        ...(mapType === "rootLinks" ? [ [ "depth", String(filters.depth) ] ] : [])
    ]);
    return `${mapRootNoteId}/${mapType}?${params}`;
}

/** Returns the files of `manifest`'s groups `names` and of the groups they require, each once. */
export function getShareThemeGroupFiles(manifest: ShareThemeManifest, names: Iterable<string>) {
    const groups = resolveShareThemeGroups(manifest.requires, names);
    return [ ...new Set(groups.flatMap((name) => manifest.lazy[name] ?? [])) ];
}
