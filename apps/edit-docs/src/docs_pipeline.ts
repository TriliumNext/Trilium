/**
 * The import/export half of edit-docs, with no Electron dependency: `edit-docs.ts` runs it
 * behind a window, `sync-docs.ts` runs it headless.
 */
import { BackupService, initializeCore, type MessagingProvider, type NoteMeta, type NoteMetaFile } from "@triliumnext/core";
import AsyncLocalStorageExecutionContext from "@triliumnext/server/src/cls_provider.js";
import NodejsCryptoProvider from "@triliumnext/server/src/crypto_provider.js";
import ServerPlatformProvider from "@triliumnext/server/src/platform_provider.js";
import { serverImageProvider } from "@triliumnext/server/src/services/image_provider.js";
import BetterSqlite3Provider from "@triliumnext/server/src/sql_provider.js";
import NodejsZipProvider from "@triliumnext/server/src/zip_provider.js";
import { type Archiver, ZipArchive } from "archiver";
import { createHash } from "crypto";
import { createWriteStream, readFileSync, type WriteStream } from "fs";
import fs from "fs/promises";
import { load } from "js-yaml";
import path from "path";

import { deferred } from "../../../packages/commons/src/index.js";
import { buildHelpBundle } from "./help_bundle_generator.js";
import { buildHelpMeta, serializeHelpMeta, stripAppVersion } from "./help_meta_generator.js";
import { type OpenApiSpec,openApiToMarkdown } from "./openapi_markdown.js";
import {
    runTypeDoc, type TypeDocMarkdownOptions, typeDocToDeclarations, typeDocToMarkdown
} from "./typedoc_markdown.js";

export interface NoteMapping {
    rootNoteId: string;
    path: string;
    format: "markdown";
    ignoredFiles?: string[];
    exportOnly?: boolean;
    /**
     * Where to write the in-app help tree derived from this mapping's export, if it is the one
     * backing the User Guide. Relative to the configuration file.
     */
    helpMeta?: string;
    /** Where to write the rendered content of that tree. Relative to the configuration file. */
    helpContent?: string;
    /**
     * Localized variants of this guide: a markdown export directory per language, from which the
     * per-language in-app help artifacts (`help_meta.<locale>.json`, `help_content.<locale>.json`)
     * are built. Paths relative to the configuration file. The notes must carry the same IDs as
     * this mapping's export, so a localized page replaces the default language's page for the
     * users on that locale.
     */
    helpLocales?: Record<string, HelpLocaleMapping>;
    /** Pages whose Markdown is generated from an OpenAPI document before every import. */
    openApiPages?: OpenApiPage[];
    /** Pages whose Markdown is generated from TypeScript declarations before every import. */
    typeDocPages?: TypeDocPage[];
}

export interface HelpLocaleMapping {
    /** The localized markdown export directory. Relative to the configuration file. */
    path: string;
    /** Where to write the localized help tree. Relative to the configuration file. */
    helpMeta: string;
    /** Where to write the localized rendered content. Relative to the configuration file. */
    helpContent: string;
}

export interface OpenApiPage {
    /** A text note of this mapping with a Markdown data file. */
    noteId: string;
    /** The OpenAPI document in YAML. Relative to the configuration file. */
    spec: string;
}

export interface TypeDocPage extends TypeDocMarkdownOptions {
    /** A text note of this mapping with a Markdown data file. */
    noteId: string;
    /** The module whose exports the page documents. Relative to the configuration file. */
    entryPoint: string;
    /** The tsconfig that compiles it. Relative to the configuration file. */
    tsconfig: string;
    /**
     * Where to also write the declarations as compact TypeScript, for the LLM skill sheets that
     * `load_skill` serves. Relative to the configuration file.
     */
    skillReference?: string;
}

export interface Config {
    baseUrl: string;
    noteMappings: NoteMapping[];
}

/**
 * Reads `edit-docs-config.yaml`: the given path, else the current directory, else the repository
 * root. Mapping paths resolve against the config file's directory.
 */
export async function loadConfig(configPath?: string): Promise<Config> {
    let resolvedPath = configPath
        ? path.resolve(configPath)
        : path.join(process.cwd(), "edit-docs-config.yaml");

    const exists = await fs.access(resolvedPath).then(() => true).catch(() => false);
    if (!exists && !configPath) {
        resolvedPath = path.join(__dirname, "../../../edit-docs-config.yaml");
    }

    const config = load(await fs.readFile(resolvedPath, "utf-8")) as Config;
    const configDir = path.dirname(resolvedPath);
    return {
        baseUrl: config.baseUrl,
        noteMappings: config.noteMappings.map((mapping) => ({
            ...mapping,
            path: path.resolve(configDir, mapping.path),
            helpMeta: mapping.helpMeta ? path.resolve(configDir, mapping.helpMeta) : undefined,
            helpContent: mapping.helpContent ? path.resolve(configDir, mapping.helpContent) : undefined,
            helpLocales: mapping.helpLocales ? Object.fromEntries(
                Object.entries(mapping.helpLocales).map(([ locale, localeMapping ]) => [ locale, {
                    path: path.resolve(configDir, localeMapping.path),
                    helpMeta: path.resolve(configDir, localeMapping.helpMeta),
                    helpContent: path.resolve(configDir, localeMapping.helpContent)
                } ])
            ) : undefined,
            openApiPages: mapping.openApiPages?.map((page) => ({ ...page, spec: path.resolve(configDir, page.spec) })),
            typeDocPages: mapping.typeDocPages?.map((page) => ({
                ...page,
                entryPoint: path.resolve(configDir, page.entryPoint),
                tsconfig: path.resolve(configDir, page.tsconfig),
                skillReference: page.skillReference ? path.resolve(configDir, page.skillReference) : undefined
            }))
        }))
    };
}

// Stub backup service (not used in edit-docs, but required by initializeCore)
class StubBackupService extends BackupService {
    constructor() {
        super({ getOption: () => "", getOptionOrNull: () => null, getOptionBool: () => false, setOption: () => {} });
    }
    scheduleBackups(): void {}
    async backupNow(_name: string): Promise<string> {
        throw new Error("Backup not supported in edit-docs");
    }
    async getExistingBackups() {
        return [];
    }
    async getBackupContent(_filePath: string): Promise<Uint8Array | null> {
        return null;
    }
}

/**
 * Initializes core against an in-memory database. `messaging` is the IPC provider when a window
 * is attached; headless runs pass none.
 */
export async function initializeDocsCore(messaging?: MessagingProvider) {
    const dbProvider = new BetterSqlite3Provider();
    dbProvider.loadFromMemory();

    const { serverZipExportProviderFactory } = await import("@triliumnext/server/src/services/export/zip/factory.js");

    await initializeCore({
        dbConfig: {
            provider: dbProvider,
            isReadOnly: false,
            async onTransactionCommit() {
                if (!messaging) {
                    return;
                }
                const { ws } = await import("@triliumnext/core");
                ws.sendTransactionEntityChangesToAllClients();
            },
            onTransactionRollback: () => {}
        },
        crypto: new NodejsCryptoProvider(),
        zip: new NodejsZipProvider(),
        zipExportProviderFactory: serverZipExportProviderFactory,
        executionContext: new AsyncLocalStorageExecutionContext(),
        platform: new ServerPlatformProvider(),
        schema: readFileSync(require.resolve("@triliumnext/core/src/assets/schema.sql"), "utf-8"),
        translations: (await import("@triliumnext/server/src/services/i18n.js")).initializeTranslationsWithParams,
        messaging,
        getDemoArchive: async () => null,
        backup: new StubBackupService(),
        image: serverImageProvider
    });
}

export async function importData(dirPath: string, excludeDirs: string[] = []) {
    const buffer = await createImportZip(dirPath, excludeDirs);
    const { zipImportService, TaskContext, becca } = (await import("@triliumnext/core"));
    const context = new TaskContext("no-progress-reporting", "importNotes", null);

    const rootNote = becca.getRoot();
    if (!rootNote) {
        throw new Error("Missing root note for import.");
    }
    await zipImportService.importZip(context, buffer, rootNote, {
        preserveIds: true
    });
}

/** Imports every mapping that is not `exportOnly`, in config order. */
export async function importMappings(mappings: NoteMapping[]) {
    for (const mapping of mappings) {
        if (!mapping.exportOnly) {
            await writeGeneratedPages(mapping);
            const translations = Object.values(mapping.helpLocales ?? {}).map(l => l.path);
            await importData(mapping.path, translations);
        }
    }
}

/** Exports every mapping, in config order, replacing each target directory. */
export async function exportMappings(mappings: NoteMapping[], baseUrl: string) {
    for (const mapping of mappings) {
        await exportData(mapping, baseUrl);
    }
}

/**
 * Regenerates the Markdown of the mapping's `openApiPages` and `typeDocPages` from their sources,
 * and the skill references of the `typeDocPages` that name one.
 */
async function writeGeneratedPages(mapping: NoteMapping) {
    const pages = [
        ...(mapping.openApiPages ?? []).map((page) => ({
            noteId: page.noteId,
            render: async () => openApiToMarkdown(load(await fs.readFile(page.spec, "utf-8")) as OpenApiSpec)
        })),
        ...(mapping.typeDocPages ?? []).map((page) => ({
            noteId: page.noteId,
            render: async () => {
                const project = await runTypeDoc(page.entryPoint, page.tsconfig);
                if (page.skillReference) {
                    await writeArtifact(page.skillReference, renderSkillReference(project, page));
                }
                return typeDocToMarkdown(project, page);
            }
        }))
    ];
    if (!pages.length) {
        return;
    }

    const meta = JSON.parse(await fs.readFile(path.join(mapping.path, "!!!meta.json"), "utf-8")) as NoteMetaFile;
    for (const page of pages) {
        const found = findDataFile(meta.files, page.noteId);
        if (!found?.dataFile.endsWith(".md")) {
            throw new Error(`Generated page ${page.noteId} needs a Markdown data file in ${mapping.path}.`);
        }

        const markdown = await toExportedMarkdown(await page.render(), found.note.title ?? "");
        await fs.writeFile(path.join(mapping.path, found.dataFile), markdown);
    }
}

/** The skill reference of a TypeDoc page: its declarations under a heading `readSkill()` appends. */
function renderSkillReference(project: Awaited<ReturnType<typeof runTypeDoc>>, page: TypeDocPage) {
    return `${[
        `<!-- Generated from ${path.basename(page.entryPoint)} by \`pnpm edit-docs:sync-docs\`. Do not edit. -->`,
        "## API reference",
        "Every member of `api` and of the objects it returns, as TypeScript declarations, each under the first sentence of its description.",
        `\`\`\`ts\n${typeDocToDeclarations(project, page)}\n\`\`\``
    ].join("\n\n")  }\n`;
}

/**
 * Converts generated Markdown to the form `MarkdownExportProvider` writes, so an import that no
 * export follows leaves the page unchanged on disk.
 */
async function toExportedMarkdown(markdown: string, title: string) {
    const { markdownImportService, markdownExportService } = await import("@triliumnext/core");
    const html = markdownImportService.renderToHtml(markdown, title);
    const exported = markdownExportService.toMarkdown(html);
    return exported.startsWith("# ") ? exported : `# ${title}\n${exported}`;
}

/** A note's meta and the path of its data file relative to the export root. */
function findDataFile(
    notes: NoteMeta[], noteId: string, dir = ""
): { note: NoteMeta; dataFile: string } | undefined {
    for (const note of notes) {
        if (note.noteId === noteId) {
            return note.dataFileName
                ? { note, dataFile: path.join(dir, note.dataFileName) }
                : undefined;
        }

        const found = findDataFile(note.children ?? [], noteId, path.join(dir, note.dirFileName ?? ""));
        if (found) {
            return found;
        }
    }

    return undefined;
}

export async function exportData(mapping: NoteMapping, baseUrl: string) {
    const { path: outputPath, ignoredFiles: ignoredFileNames } = mapping;
    const ignoredFiles = ignoredFileNames ? new Set(ignoredFileNames) : undefined;
    const zipFilePath = "output.zip";

    try {
        const translations = Object.values(mapping.helpLocales ?? {}).map(l => l.path);
        await cleanExportDir(outputPath, translations);
        await fs.mkdir(outputPath, { recursive: true });

        // First export as zip.
        const { zipExportService } = (await import("@triliumnext/core"));

        await zipExportService.exportToZipFile(mapping.rootNoteId, mapping.format, zipFilePath, {});
        await extractZip(zipFilePath, outputPath, ignoredFiles);
    } finally {
        await fs.rm(zipFilePath, { force: true });
    }

    await cleanUpMeta(outputPath, mapping, baseUrl);

    // Localized help: each locale's export directory yields its own pair of help artifacts.
    if (mapping.helpLocales) {
        const generatedNoteIds = [
            ...(mapping.openApiPages ?? []).map((p) => p.noteId),
            ...(mapping.typeDocPages ?? []).map((p) => p.noteId)
        ];
        for (const [ locale, localeMapping ] of Object.entries(mapping.helpLocales)) {
            await syncGeneratedPagesToLocale(outputPath, localeMapping.path, generatedNoteIds);
            console.log(`Building in-app help for locale '${locale}'...`);
            await writeHelpArtifacts(
                localeMapping.path, localeMapping.helpMeta, localeMapping.helpContent,
                baseUrl, outputPath, locale
            );
        }
        await writeHelpLocalesIndex(mapping);
    }
}

/** Clears `outputPath` before re-export while preserving nested localized help directories. */
async function cleanExportDir(outputPath: string, preserveDirs: string[]) {
    const resolvedOut = path.resolve(outputPath);
    const preserved = preserveDirs.map(d => path.resolve(d))
        .filter(d => d.startsWith(resolvedOut + path.sep));
    if (preserved.length === 0) {
        await fs.rm(outputPath, { recursive: true, force: true });
        return;
    }
    let entries: string[];
    try {
        entries = await fs.readdir(resolvedOut);
    } catch {
        return;
    }
    for (const entry of entries) {
        const full = path.join(resolvedOut, entry);
        const keep = preserved.some((p) => p === full || p.startsWith(full + path.sep));
        if (!keep) {
            await fs.rm(full, { recursive: true, force: true });
        }
    }
}

/** The languages with an in-app help bundle, default English included. */
async function writeHelpLocalesIndex(mapping: NoteMapping) {
    const locales = [ "en", ...Object.keys(mapping.helpLocales ?? {}) ];
    const target = mapping.helpContent
        ? path.join(path.dirname(mapping.helpContent), "help_locales.json")
        : null;
    if (target) {
        await writeArtifact(target, JSON.stringify(locales, null, 4));
    }
}

/**
 * Normalizes the freshly exported `!!!meta.json` so it doesn't churn between runs, and — for the
 * mapping backing the User Guide — derives the in-app help tree and its rendered content.
 */
async function cleanUpMeta(outputPath: string, mapping: NoteMapping, baseUrl: string) {
    const metaPath = path.join(outputPath, "!!!meta.json");
    const meta = JSON.parse(await fs.readFile(metaPath, "utf-8")) as NoteMetaFile;
    for (const file of meta.files) {
        file.notePosition = 1;
        traverse(file);
    }

    function traverse(el: NoteMeta) {
        for (const child of el.children || []) {
            traverse(child);
        }

        el.isExpanded = false;
    }

    await fs.writeFile(metaPath, JSON.stringify(stripAppVersion(meta), null, 4));

    if (!mapping.helpMeta && !mapping.helpContent) {
        return;
    }

    await writeHelpArtifacts(outputPath, mapping.helpMeta, mapping.helpContent, baseUrl);
}

/**
 * Derives the in-app help tree and its rendered content from a markdown export directory
 * (the freshly exported User Guide, or one of its localized variants).
 */
export async function writeHelpArtifacts(
    exportDir: string,
    helpMetaPath?: string,
    helpContentPath?: string,
    baseUrl?: string,
    englishDir?: string,
    locale = "en"
) {
    const metaFile = path.join(exportDir, "!!!meta.json");
    const meta = JSON.parse(await fs.readFile(metaFile, "utf-8")) as NoteMetaFile;
    const { meta: helpMeta, sources } = buildHelpMeta(meta, baseUrl);

    if (helpMetaPath) {
        await writeArtifact(helpMetaPath, serializeHelpMeta(helpMeta));
    }

    if (helpContentPath) {
        const { markdownImportService } = await import("@triliumnext/core");
        const bundle = buildHelpBundle(
            helpMeta,
            sources,
            (source) => {
                try {
                    return readFileSync(path.join(exportDir, source), "utf-8");
                } catch {
                    return null;
                }
            },
            (markdown, title) => markdownImportService.renderToHtml(markdown, title)
        );

        if (englishDir) {
            await markOutdatedTranslations(
                bundle, helpMeta, sources, exportDir, englishDir, locale
            );
        }

        // One page per line: the bundle is a flat map from note ID to HTML.
        await writeArtifact(helpContentPath, JSON.stringify(bundle, null, 4));
    }
}

/**
 * Prepends a per-page warning banner with an in-app English switch link when the English
 * source file has changed since the translation hash recorded in `.translation-hashes.json`.
 */
async function markOutdatedTranslations(
    bundle: Record<string, string>,
    items: ReturnType<typeof buildHelpMeta>["meta"],
    sources: ReturnType<typeof buildHelpMeta>["sources"],
    exportDir: string,
    englishDir: string,
    locale: string
) {
    let savedHashes: Record<string, string>;
    try {
        const hashFile = path.join(exportDir, ".translation-hashes.json");
        savedHashes = JSON.parse(await fs.readFile(hashFile, "utf-8"));
    } catch {
        return;
    }

    const { title: bannerTitle, link: bannerLink } = await loadOutdatedBannerStrings(locale);

    const typesById = new Map<string, string>();
    const collectTypes = (nodes: typeof items) => {
        for (const node of nodes) {
            typesById.set(node.id, node.type);
            if (node.children) collectTypes(node.children);
        }
    };
    collectTypes(items);

    for (const [ itemId, { source } ] of Object.entries(sources)) {
        if (!source || typesById.get(itemId) === "code" || !(itemId in bundle)) {
            continue;
        }
        const key = source.replaceAll("\\", "/");
        const expectedHash = savedHashes[key];
        if (!expectedHash) {
            continue;
        }
        let currentHash: string;
        try {
            const content = readFileSync(path.join(englishDir, source), "utf-8");
            const raw = content.replaceAll("\r\n", "\n");
            currentHash = createHash("sha256").update(raw, "utf-8").digest("hex");
        } catch {
            continue;
        }
        if (currentHash !== expectedHash) {
            bundle[itemId] = '<blockquote class="help-outdated-banner"><p>'
                + `<strong>${bannerTitle}</strong> `
                + `<a href="#help-locale:${itemId}:en">${bannerLink}</a></p></blockquote>\n`
                + bundle[itemId];
        }
    }
}

async function loadOutdatedBannerStrings(locale: string): Promise<{ title: string; link: string }> {
    const fallback = {
        title: "This page may be outdated.",
        link: "View the up-to-date English version"
    };
    for (const loc of [ locale, "en" ]) {
        try {
            const p = path.resolve(
                import.meta.dirname, "../../server/src/assets/translations", loc, "server.json"
            );
            const data = JSON.parse(await fs.readFile(p, "utf-8")) as {
                "hidden-subtree"?: {
                    "help-outdated-title"?: string;
                    "help-outdated-link"?: string;
                };
            };
            const title = data["hidden-subtree"]?.["help-outdated-title"];
            const link = data["hidden-subtree"]?.["help-outdated-link"];
            if (title && link) return { title, link };
        } catch {
            // Try next locale fallback.
        }
    }
    return fallback;
}

/** Writes a generated help artifact, creating its directory if needed. */
async function writeArtifact(filePath: string, content: string) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, content);
}

/** Copies freshly generated OpenAPI/TypeDoc pages from the English export into a localized tree. */
async function syncGeneratedPagesToLocale(
    englishDir: string, localeDir: string, noteIds: string[]
) {
    if (noteIds.length === 0) return;
    let meta: NoteMetaFile;
    try {
        const metaFile = path.join(englishDir, "!!!meta.json");
        meta = JSON.parse(await fs.readFile(metaFile, "utf-8")) as NoteMetaFile;
    } catch {
        return;
    }
    for (const noteId of noteIds) {
        const found = findDataFile(meta.files, noteId, englishDir);
        if (!found) continue;
        const rel = path.relative(englishDir, found.dataFile);
        const dest = path.join(localeDir, rel);
        try {
            await fs.mkdir(path.dirname(dest), { recursive: true });
            await fs.copyFile(found.dataFile, dest);
        } catch {
            // Skip if the English generated page is missing.
        }
    }
}

async function createImportZip(dirPath: string, excludeDirs: string[] = []) {
    const inputFile = "input.zip";
    const archive = new ZipArchive({
        zlib: { level: 0 }
    });

    const resolvedDir = path.resolve(dirPath);
    const excludedPrefixes = excludeDirs
        .map((d) => path.resolve(d))
        .filter((d) => d.startsWith(resolvedDir + path.sep))
        .map((d) => path.relative(resolvedDir, d).replaceAll("\\", "/"));

    if (excludedPrefixes.length === 0) {
        archive.directory(dirPath, "/");
    } else {
        const entries = await fs.readdir(resolvedDir, { withFileTypes: true, recursive: true });
        for (const entry of entries) {
            const fullPath = path.join(entry.parentPath, entry.name);
            const rel = path.relative(resolvedDir, fullPath).replaceAll("\\", "/");
            if (excludedPrefixes.some((p) => rel === p || rel.startsWith(`${p}/`))) {
                continue;
            }
            if (entry.isDirectory()) {
                archive.append("", { name: `${rel}/` });
            } else if (entry.isFile()) {
                archive.file(fullPath, { name: rel });
            }
        }
    }

    const outputStream = createWriteStream(inputFile);
    archive.pipe(outputStream);
    await waitForEnd(archive, outputStream);

    try {
        return await fs.readFile(inputFile);
    } finally {
        await fs.rm(inputFile);
    }
}

function waitForEnd(archive: Archiver, stream: WriteStream) {
    return new Promise<void>((res, rej) => {
        stream.on("finish", res);
        stream.on("error", rej);
        archive.on("error", rej);
        archive.finalize().catch(rej);
    });
}

export async function createZipFromDirectory(dirPath: string, zipPath: string) {
    const archive = new ZipArchive({ zlib: { level: 5 } });
    const outputStream = createWriteStream(zipPath);
    archive.directory(dirPath, false);
    archive.pipe(outputStream);
    await waitForEnd(archive, outputStream);
}

export async function extractZip(zipFilePath: string, outputPath: string, ignoredFiles?: Set<string>) {
    const promise = deferred<void>();
    setTimeout(async () => {
        const { getZipProvider } = (await import("@triliumnext/core"));
        const zipProvider = getZipProvider();
        const buffer = await fs.readFile(zipFilePath);
        await zipProvider.readZipFile(buffer, async (entry, readContent) => {
            // We ignore directories since they can appear out of order anyway.
            if (!entry.fileName.endsWith("/") && !ignoredFiles?.has(entry.fileName)) {
                const destPath = path.join(outputPath, entry.fileName);
                const fileContent = await readContent();

                await fs.mkdir(path.dirname(destPath), { recursive: true });
                await fs.writeFile(destPath, normalizeLineEndings(fileContent));
            }
        });
        promise.resolve();
    }, 1000);
    await promise;
}

/**
 * Rewrites CRLF line endings to LF, so that `extractZip` writes the same bytes on Windows as it
 * does elsewhere. The exported trees (`docs/`, the demo) are stored with LF, and
 * Git only hides the difference once a file is staged.
 *
 * Binary entries such as images keep their bytes. They are detected the way Git detects them: a
 * NUL byte within the first {@link BINARY_DETECTION_LENGTH} bytes marks the content as binary.
 */
export function normalizeLineEndings(content: Uint8Array): Uint8Array {
    if (isBinary(content)) {
        return content;
    }

    const normalized = new Uint8Array(content.length);
    let length = 0;
    for (const [index, byte] of content.entries()) {
        if (byte === CARRIAGE_RETURN && content[index + 1] === LINE_FEED) {
            continue;
        }

        normalized[length++] = byte;
    }

    return length === content.length ? content : normalized.subarray(0, length);
}

const NUL = 0x00;
const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const BINARY_DETECTION_LENGTH = 8000;

function isBinary(content: Uint8Array) {
    const end = Math.min(content.length, BINARY_DETECTION_LENGTH);
    for (let index = 0; index < end; index++) {
        if (content[index] === NUL) {
            return true;
        }
    }

    return false;
}
