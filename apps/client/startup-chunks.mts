import { basename, dirname, extname, join } from "node:path";

import { normalizePath } from "vite";

/**
 * The parts of the app that an `import()` loads while the app starts, each with the modules that
 * `import()` names. Paths are relative to `src`.
 */
export const STARTUP_AREAS = {
    // The handlers and components that `desktop.ts` starts after the first render of the layout.
    "startup": [ "desktop_startup.ts" ],
    // In place of `tree` for a user who turned on the experimental feature `preact-note-tree`.
    "preact-tree": [ "widgets/preact_note_tree.tsx" ],
    "tree": [ "widgets/fancytree_note_tree.ts" ],
    "status-bar": [
        "widgets/layout/StatusBarPanels.tsx",
        "widgets/layout/StatusBarAttributes.tsx",
        "widgets/layout/StatusBarCode.tsx",
        "widgets/sidebar/Backlinks.tsx",
        "widgets/sidebar/NotePaths.tsx"
    ],
    "launch-bar": [
        "widgets/quick_search.tsx",
        "widgets/launch_bar/RecordMeetingButton.tsx",
        "widgets/launch_bar/CustomWidget.tsx",
        "widgets/launch_bar/LauncherDropTarget.tsx",
        "widgets/launch_bar/CalendarDropdown.tsx",
        "widgets/launch_bar/BookmarkMenu.tsx"
    ],
    "right-pane": [ "widgets/sidebar/RightPaneContent.tsx" ],
    // A text note as it is first shown, with the parts of the title area that load with it.
    "note": [
        "widgets/type_widgets/text/ReadOnlyText.tsx",
        "widgets/layout/NoteTypeSwitcher.tsx",
        "widgets/PromotedAttributes.tsx"
    ],
    "script-api": [ "services/frontend_script_api.ts" ],
    "editor": [ "widgets/type_widgets/text/EditableText.tsx" ]
} satisfies Record<string, string[]>;

export type StartupArea = keyof typeof STARTUP_AREAS;

/**
 * The areas a page loads only for some users or notes: the script API for a user with `#widget` or
 * startup scripts, and the new note tree. The areas after one cannot count on its modules.
 */
export const OPTIONAL_AREAS: ReadonlySet<StartupArea> = new Set<StartupArea>([
    "preact-tree", "script-api"
]);

export interface StartupPage {
    /** The module `importEntry()` in `index.ts` loads for the page. Its imports are the page's `shell`. */
    entry: string;
    /** The areas the page loads after its shell, in that order. */
    areas: StartupArea[];
}

/** The pages `index.ts` chooses between. */
export const STARTUP_PAGES: Record<string, StartupPage> = {
    desktop: {
        entry: "desktop.ts",
        areas: [
            "startup", "preact-tree", "tree", "status-bar", "launch-bar", "right-pane", "note",
            "script-api", "editor"
        ]
    },
    mobile: { entry: "mobile.ts", areas: [ "launch-bar" ] },
    login: { entry: "login.tsx", areas: [] },
    setup: { entry: "setup.tsx", areas: [] },
    set_password: { entry: "set_password.tsx", areas: [] },
    print: { entry: "print.tsx", areas: [] }
};

/** What {@link assignStartupChunks} reads of a module; a subset of the bundler's `ModuleInfo`. */
export interface ModuleLinks {
    importedIds: readonly string[];
    dynamicallyImportedIds: readonly string[];
    importers: readonly string[];
    dynamicImporters: readonly string[];
    /** Whether the module is an input of the build. */
    isEntry: boolean;
}

interface Step {
    name: string;
    /** The absolute IDs of the modules the step loads from. */
    entries: string[];
    /** Whether the page can skip the step, so that a later step loads what it shares with this one. */
    optional?: boolean;
}

export interface StartupChunkOptions {
    /** The absolute ID of the build input that loads the pages. Its imports are the `entry` step. */
    entry: string;
    /** The modules that the input loads with `import()` on every page, before the page's shell. */
    entryImports?: readonly string[];
    /** The steps of each page in the order the page loads them: its shell, then its areas. */
    pages: Record<string, Step[]>;
    /** The links of a module, or nothing for a module outside the build. */
    getModule: (id: string) => ModuleLinks | null | undefined;
    /**
     * The modules of another input whose `import()` loads a view of the app, which sets up the
     * app's globals first, so that what it loads can share chunks with the app.
     */
    appLoaders?: readonly string[];
}

/**
 * Names the chunk of the modules that the pages load while they start.
 *
 * A step of a page takes the modules its entries import statically that no earlier step of that
 * page has loaded. Modules that every page loads in the same steps, or not at all, share a chunk,
 * so a page downloads few files for a step and none of the code that only other pages use. Such a
 * chunk is named after its steps and, unless every page loads it, their pages: `shell`,
 * `shell.desktop.mobile`, `startup.desktop_shell.print`.
 *
 * A page can skip an optional step, so its modules do not count as loaded for the steps after it.
 * A module that a later step imports too gets a chunk named after both steps, `script-api+editor`,
 * which keeps the rest of the optional step away from a page that skipped it.
 *
 * Every other input of the build counts as a page whose shell is its own imports, which keeps the
 * chunks of the app out of it. Unless it is one of the pages, it also gets an optional step for
 * each module it loads with `import()` without the app, which leaves out what `appLoaders` load:
 * a chunk it loads that way then holds none of the app's other code, as the share theme draws a
 * diagram with mermaid, which imports DOMPurify, without the app's globals.
 *
 * A module keeps the chunk the bundler gives it when a step loads from it, or when no lazily loaded
 * module imports it, or when only the lazy steps of another input load it: the code of one page then stays in that page's own chunk, away
 * from the code that a lazily loaded module can make any page download.
 */
export function assignStartupChunks(
    { entry, entryImports = [], pages, getModule, appLoaders = [] }: StartupChunkOptions
) {
    const modules = collectLinkedModules(entry, getModule);
    const stepsByPage = new Map<string, Step[]>();
    const pageEntries = new Set<string>(entryImports);
    const areaEntries = new Set<string>();
    for (const [ page, [ shell, ...areas ] ] of Object.entries(pages)) {
        stepsByPage.set(page, [ { name: "entry", entries: [ entry, ...entryImports ] }, shell, ...areas ]);
        for (const id of shell.entries) {
            pageEntries.add(id);
        }
        for (const id of areas.flatMap((area) => area.entries)) {
            areaEntries.add(id);
        }
    }
    const inputs = [ ...modules ].filter(([ id, module ]) => module.isEntry && id !== entry);
    for (const [ id ] of inputs) {
        pageEntries.add(id);
    }
    const loaders = new Set(appLoaders);
    for (const [ id ] of inputs) {
        const page = getInputName(id);
        const lazySteps = page in pages ? [] : [ ...collectLazyTargets(id, pageEntries, loaders, modules) ]
            .map((target) => ({ name: `${LAZY_STEP_PREFIX}${target}`, entries: [ target ], optional: true }));
        stepsByPage.set(page, [ { name: "shell", entries: [ id ] }, ...lazySteps ]);
    }

    const stepsByModule = new Map<string, Map<string, string>>();
    for (const [ page, steps ] of stepsByPage) {
        const loaded = new Set<string>();
        for (const step of steps) {
            for (const id of collectImports(step.entries, loaded, modules)) {
                if (!step.optional) {
                    loaded.add(id);
                }
                const stepsOfModule = stepsByModule.get(id) ?? new Map<string, string>();
                const optionalSteps = stepsOfModule.get(page);
                stepsOfModule.set(page, optionalSteps ? `${optionalSteps}+${step.name}` : step.name);
                stepsByModule.set(id, stepsOfModule);
            }
        }
    }

    const lazyEntries = new Set<string>();
    for (const module of modules.values()) {
        for (const id of module.dynamicallyImportedIds) {
            if (!pageEntries.has(id)) {
                lazyEntries.add(id);
            }
        }
    }
    const lazilyLoaded = collectImports([ ...lazyEntries ], new Set(), modules);

    const chunks = new Map<string, string>();
    for (const [ id, stepsOfModule ] of stepsByModule) {
        const loadedAtStartup = [ ...stepsOfModule.values() ]
            .some((steps) => steps.split("+").some((step) => !step.startsWith(LAZY_STEP_PREFIX)));
        if (lazilyLoaded.has(id) && !areaEntries.has(id) && loadedAtStartup) {
            chunks.set(id, getChunkName(stepsOfModule, stepsByPage.size));
        }
    }
    return chunks;
}

/** Starts the name of a step that another input of the build loads with `import()`. */
const LAZY_STEP_PREFIX = "lazy:";

/**
 * The modules that `import()` expressions load from `input`, directly or through other modules it
 * loads, leaving out the entries of the app's pages and what the modules in `appLoaders` load.
 */
function collectLazyTargets(input: string, pageEntries: ReadonlySet<string>,
    appLoaders: ReadonlySet<string>, modules: Map<string, ModuleLinks>) {
    const targets = new Set<string>();
    const visited = new Set<string>();
    const pending = [ input ];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
        const module = modules.get(id);
        if (!module || visited.has(id)) continue;
        visited.add(id);
        pending.push(...module.importedIds);
        if (appLoaders.has(id)) continue;
        for (const target of module.dynamicallyImportedIds) {
            if (!pageEntries.has(target)) {
                targets.add(target);
                pending.push(target);
            }
        }
    }
    return targets;
}

/**
 * A group for `output.codeSplitting.groups` that puts the modules of {@link STARTUP_PAGES} into the
 * chunks {@link assignStartupChunks} names. It needs `includeDependenciesRecursively: false`, or
 * each chunk would also take the imports of its modules from the chunks of earlier steps.
 */
export function startupChunkGroup(rootDir: string, {
    entry = join(rootDir, "index.html"), entryImports = [], appLoaders = []
}: Partial<Pick<StartupChunkOptions, "entry" | "entryImports" | "appLoaders">> = {}) {
    const toId = (file: string) => normalizePath(join(rootDir, "src", file));
    let chunks: Map<string, string> | undefined;

    return {
        debugName: "startup",
        name(id: string, ctx: { getModuleInfo(id: string): ModuleLinks | null }) {
            chunks ??= assignStartupChunks({
                entry: normalizePath(entry),
                entryImports: entryImports.map((id) => normalizePath(id)),
                pages: Object.fromEntries(Object.entries(STARTUP_PAGES).map(([ page, { entry, areas } ]) => [ page, [
                    { name: "shell", entries: [ toId(entry) ] },
                    ...areas.map((area) => ({
                        name: area,
                        entries: STARTUP_AREAS[area].map(toId),
                        optional: OPTIONAL_AREAS.has(area)
                    }))
                ] ])),
                getModule: (moduleId) => ctx.getModuleInfo(moduleId),
                appLoaders: appLoaders.map((id) => normalizePath(id))
            });
            return chunks.get(id) ?? null;
        }
    };
}

/**
 * A group for `output.codeSplitting.groups` that puts the parsers of Mermaid's diagram types into
 * one chunk. `mermaid()` of `packages/codemirror` loads all of them together.
 */
export const MERMAID_HIGHLIGHTING_GROUP = {
    name: "mermaid-highlighting",
    test: /@mermaid-js[\\/]language-service-codemirror[\\/]/
};

/** The modules of the build that import `entry` or that it imports, directly or not. */
function collectLinkedModules(entry: string, getModule: StartupChunkOptions["getModule"]) {
    const modules = new Map<string, ModuleLinks>();
    const pending = [ entry ];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
        const module = modules.has(id) ? undefined : getModule(id);
        if (!module) continue;
        modules.set(id, module);
        pending.push(
            ...module.importedIds, ...module.dynamicallyImportedIds,
            ...module.importers, ...module.dynamicImporters
        );
    }
    return modules;
}

/** The modules that `entries` import statically, directly or not, leaving out those in `loaded`. */
function collectImports(entries: string[], loaded: ReadonlySet<string>, modules: Map<string, ModuleLinks>) {
    const imports = new Set<string>();
    const pending = [ ...entries ];
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
        const module = modules.get(id);
        if (!module || imports.has(id) || loaded.has(id)) continue;
        imports.add(id);
        pending.push(...module.importedIds);
    }
    return imports;
}

/** Names the page of a build input: its file, or its package for an `index` or a `src/index`. */
function getInputName(id: string) {
    const name = basename(id, extname(id));
    if (name !== "index") {
        return name;
    }
    const dir = dirname(id);
    return basename(basename(dir) === "src" ? dirname(dir) : dir);
}

function getChunkName(stepsOfModule: Map<string, string>, pageCount: number) {
    const pagesByStep = new Map<string, string[]>();
    for (const [ page, steps ] of stepsOfModule) {
        const step = shortenLazySteps(steps);
        pagesByStep.set(step, [ ...pagesByStep.get(step) ?? [], page ]);
    }
    return [ ...pagesByStep ]
        .map(([ step, pages ]) => (pages.length === pageCount ? step : [ step, ...pages ].join(".")))
        .join("_");
}

/**
 * Replaces the lazily loaded steps among `steps` (`shell+lazy:…+lazy:…`) by one `lazy-<hash>` of
 * them all, since a module can be loaded by more of them than a file name holds.
 */
function shortenLazySteps(steps: string) {
    const parts = steps.split("+");
    const lazy = parts.filter((part) => part.startsWith(LAZY_STEP_PREFIX)).sort();
    if (!lazy.length) {
        return steps;
    }
    let hash = 0x811c9dc5;
    for (const char of lazy.join("\n")) {
        hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
    }
    const name = `lazy-${(hash >>> 0).toString(36)}`;
    return [ ...parts.filter((part) => !part.startsWith(LAZY_STEP_PREFIX)), name ].join("+");
}
