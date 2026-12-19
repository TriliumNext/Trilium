/**
 * Builds the draw.io editor that the plugin ships, from the web application that draw.io
 * publishes (`draw.war`), into `vendor/dist/drawio.zip`, which the manifest names.
 *
 * The archive is reproducible: the compressed data of each kept file is copied from the WAR
 * unchanged, the one file that is changed is stored uncompressed, and the entries are sorted and
 * dated 1980-01-01. The result depends only on the WAR and on the rules below, so its SHA-256 is
 * recorded in `drawio.json` and checked on every build.
 *
 *     node vendor/build.ts            builds the archive and checks its SHA-256
 *     node vendor/build.ts --update   builds it and records its SHA-256
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";

const vendorDir = dirname(fileURLToPath(import.meta.url));
const configPath = join(vendorDir, "drawio.json");

/**
 * The languages of Trilium's interface, by their code in draw.io. Its English is `dia.txt`.
 * Hindi is left out: the WAR has `dia_hi.txt`, but `mxLanguageMap` does not list it, so the
 * editor never loads it.
 */
const LANGUAGES = [
    "ar", "cs", "da", "de", "es", "fa", "fr", "id", "it", "ja", "ko", "pl", "pt", "pt-br", "ro", "ru", "tr", "uk", "vi",
    "zh", "zh-tw"
];

/**
 * What happens to each file of the WAR, by the first rule that matches its path. A file that no
 * rule matches stops the build, so that a new release cannot add one unnoticed.
 */
const RULES: [ RegExp, "keep" | "drop" | "language" ][] = [
    // The Java server of draw.io.
    [ /^(WEB-INF|META-INF)\//, "drop" ],
    // Bundles for other hosts: Confluence and Jira, and the viewer that exported HTML loads from draw.io.
    [ /^js\/(integrate|viewer|viewer-static)\.min\.js$/, "drop" ],
    // The unminified sources, which only `dev=1` loads.
    [ /^(js\/diagramly|js\/grapheditor|mxgraph\/src)\//, "drop" ],
    // The offline cache of the website, source maps, and pages for other hosts.
    [ /\.map$|^service-worker\.js$|^workbox-[^/]+\.js$/, "drop" ],
    [ /^connect\/|^(teams|onedrive3|clear|export3|vsdxImporter)\.html$|^monday-app-association\.json$/, "drop" ],
    [ /^resources\/dia(_[a-z0-9-]+)?\.txt$/, "language" ],
    [ /^resources\/[A-Z]+\.md$/, "drop" ],
    [ /^(index|open)\.html$|^(favicon\.ico|shortcuts\.svg|export-fonts\.css)$/, "keep" ],
    [ /^(js|styles|mxgraph|math4|images|img|templates|shapes|stencils|plugins)\//, "keep" ]
];

const PRE_CONFIG = "js/PreConfig.js";

/**
 * Added to `PreConfig.js`, which runs before the code of the editor reads its settings. Trilium
 * serves the editor as a sandboxed page, which has no `localStorage`, so the editor kept no
 * setting. This store takes its place: the plugin passes `{ items, language }` as the name of
 * the frame, and each change is posted to the plugin, which saves it as an option of the plugin.
 *
 * `language`, given while the user has picked none, becomes `window.mxLanguage`, which the
 * editor takes when it is set. The `lang` parameter would do the same, but embed mode hides the
 * Language menu while the URL has it.
 */
const STORAGE = `// Added by Trilium: settings kept by the plugin, as the sandboxed page has no localStorage.
(function () {
    var data = {};
    try { data = JSON.parse(window.name) || {}; } catch (e) { data = {}; }
    window.name = "";
    var items = data.items || {};
    if (typeof data.language === "string") window.mxLanguage = data.language;
    function createStorage(report) {
        var store = {};
        var storage = {
            getItem: function (key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
            setItem: function (key, value) {
                key = String(key); value = String(value);
                if (store[key] === value) return;
                store[key] = value;
                if (report) report(key, value);
            },
            removeItem: function (key) {
                key = String(key);
                if (!Object.prototype.hasOwnProperty.call(store, key)) return;
                delete store[key];
                if (report) report(key, null);
            },
            clear: function () { Object.keys(store).forEach(storage.removeItem); },
            key: function (index) { var keys = Object.keys(store); return index < keys.length ? keys[index] : null; }
        };
        Object.defineProperty(storage, "length", { get: function () { return Object.keys(store).length; } });
        return { storage: storage, store: store };
    }
    var local = createStorage(function (key, value) {
        parent.postMessage(JSON.stringify({ event: "trilium-storage", key: key, value: value }), "*");
    });
    Object.keys(items).forEach(function (key) { local.store[key] = String(items[key]); });
    Object.defineProperty(window, "localStorage", { value: local.storage, configurable: true });
    Object.defineProperty(window, "sessionStorage", { value: createStorage(null).storage, configurable: true });
    isLocalStorage = true;
})();
`;
/**
 * Added to `PreConfig.js` after {@link STORAGE}. The plugin posts the colors and the font of
 * Trilium's theme as CSS, with the font files that the page cannot load (Trilium's own fonts), as
 * an object rather than the JSON text of the editor's own messages, which the editor therefore
 * ignores. The style goes last in `<head>` on each message, after the stylesheets that the editor
 * adds when its interface changes. The files are registered from their bytes, which loads nothing,
 * and replace the ones registered before once they are in.
 */
const THEME = `// Added by Trilium: the colors and the font of Trilium's theme, which the plugin posts.
(function () {
    var style = document.createElement("style");
    style.id = "trilium-theme";
    var faces = [];
    var generation = 0;
    function registerFaces(list) {
        var current = ++generation;
        Promise.all(list.map(function (face) {
            if (face === null || typeof face !== "object" || typeof face.family !== "string"
                || !(face.data instanceof Blob)) return null;
            var descriptors = {};
            ["style", "weight", "stretch", "unicodeRange"].forEach(function (key) {
                if (typeof face[key] === "string") descriptors[key] = face[key];
            });
            return face.data.arrayBuffer().then(function (data) {
                return new FontFace(face.family, data, descriptors).load();
            }).catch(function () { return null; });
        })).then(function (loaded) {
            if (current !== generation) return;
            var added = loaded.filter(function (face) { return face !== null; });
            added.forEach(function (face) { document.fonts.add(face); });
            faces.forEach(function (face) { document.fonts.delete(face); });
            faces = added;
        });
    }
    window.addEventListener("message", function (event) {
        var data = event.data;
        if (event.source !== window.parent || data === null || typeof data !== "object"
            || data.trilium !== "theme" || typeof data.css !== "string") return;
        style.textContent = data.css;
        document.head.appendChild(style);
        if (Array.isArray(data.faces)) registerFaces(data.faces);
    });
})();
`;
/**
 * Added to `PreConfig.js`. The sandboxed page cannot use service workers: Firefox rejects
 * `navigator.serviceWorker.ready`, which `App.main()` waits on outside its `try`. Every use in the
 * editor first checks `"serviceWorker" in navigator`, so removing the property skips them all.
 */
const SERVICE_WORKER = `// Added by Trilium: no service worker, which the sandboxed page cannot register.
delete Navigator.prototype.serviceWorker;
`;
/**
 * Added to `PreConfig.js`. The print dialog of the editor writes its pages into a window that
 * `mxPrintPreview.prototype.open()` opens with `window.open()`, and prints that window, neither of
 * which the sandboxed page can do. A frame of the page would not do either: in a sandbox without
 * `allow-same-origin`, each new frame has an origin of its own. While `open()` runs,
 * `window.open()` without arguments returns a stand-in window around a document without a
 * browsing context, which keeps what is written to it until a property of the document is read,
 * and then parses it. Once the dialog closes that document, or prints the stand-in, the pages go to
 * the plugin: one per sheet, with what the stylesheets of the document did to them written into
 * their `style` attributes, as Trilium prints no stylesheet of a plugin. Preview and Print both end
 * there, as Trilium's print dialog shows its own preview. `mxPrintPreview` comes with the code of
 * the editor, after this file, so it is wrapped on `load`.
 */
const PRINT = `// Added by Trilium: the print dialog hands its pages to the plugin, as the sandboxed page cannot print.
(function () {
    var nativeOpen = window.open;
    var opening = false;
    function createPrintWindow() {
        var doc = document.implementation.createHTMLDocument("");
        var written = [];
        var pending = [];
        var parsed = false;
        var inBody = false;
        var sent = false;
        function flush() {
            if (!pending.length) return;
            (inBody ? doc.body : doc.head).insertAdjacentHTML("beforeend", pending.join("\\n"));
            pending = [];
        }
        function parse() {
            if (parsed) {
                flush();
                return;
            }
            parsed = true;
            var html = written.join("\\n");
            inBody = /<body[\\s>]/i.test(html);
            var parsedDoc = new DOMParser().parseFromString(html, "text/html");
            doc.replaceChild(doc.importNode(parsedDoc.documentElement, true), doc.documentElement);
        }
        function write(text) {
            text = String(text);
            if (!parsed) {
                written.push(text);
                return;
            }
            var body = /<body[^>]*>/i.exec(text);
            if (body) {
                flush();
                inBody = true;
                text = text.slice(body.index + body[0].length);
            }
            text = text.replace(/<\\/?(html|head|body)[^>]*>/gi, "");
            if (text.trim()) pending.push(text);
        }
        var standIn = new Proxy(doc, {
            get: function (target, key) {
                if (key === "write" || key === "writeln") return write;
                if (key === "open") return function () { return standIn; };
                if (key === "close") return function () {
                    parse();
                    // closeDocument() adds the last of the styles after it closes the document.
                    setTimeout(send, 0);
                };
                if (key === "readyState") return "complete";
                parse();
                var value = target[key];
                return typeof value === "function" ? value.bind(target) : value;
            }
        });
        function send() {
            if (sent) return;
            sent = true;
            parse();
            var css = "";
            var styles = doc.querySelectorAll("style");
            for (var i = 0; i < styles.length; i++) css += styles[i].textContent + "\\n";
            var size = /size:\\s*([\\d.]+)in\\s+([\\d.]+)in/.exec(css);
            var border = />\\s*svg\\s*\\{\\s*margin:\\s*([\\d.]+)in/.exec(css);
            var withoutShadows = css.indexOf('g[style*="filter: drop-shadow("]') >= 0;
            var pageSize = size ? { width: parseFloat(size[1]) * 96, height: parseFloat(size[2]) * 96 } : null;
            var pages = [];
            var sheets = doc.body.children;
            for (var j = 0; j < sheets.length; j++) {
                var sheet = sheets[j];
                if (sheet.localName !== "div") continue;
                // A sheet without a page format of the stylesheet has its size in its own style.
                if (!pageSize) pageSize = { width: parseFloat(sheet.style.width), height: parseFloat(sheet.style.height) };
                sheet.removeAttribute("class");
                sheet.removeAttribute("id");
                sheet.style.width = "100%";
                sheet.style.height = "100%";
                sheet.style.boxSizing = "border-box";
                sheet.style.breakAfter = "";
                sheet.style.touchAction = "";
                var svg = sheet.querySelector(":scope > svg");
                if (svg && border) svg.style.margin = border[1] + "in";
                if (withoutShadows) {
                    var shadows = sheet.querySelectorAll('g[style*="drop-shadow("]');
                    for (var k = 0; k < shadows.length; k++) shadows[k].style.filter = "";
                }
                pages.push(sheet.outerHTML);
            }
            parent.postMessage(JSON.stringify({ event: "trilium-print", pages: pages, pageSize: pageSize }), "*");
        }
        return {
            document: standIn,
            closed: false,
            focus: function () {},
            close: function () { this.closed = true; },
            print: send,
            addEventListener: function () {},
            removeEventListener: function () {}
        };
    }
    window.open = function () {
        if (opening && arguments.length === 0) return createPrintWindow();
        return nativeOpen.apply(window, arguments);
    };
    window.addEventListener("load", function () {
        if (typeof mxPrintPreview !== "function") return;
        var open = mxPrintPreview.prototype.open;
        mxPrintPreview.prototype.open = function () {
            opening = true;
            try {
                return open.apply(this, arguments);
            } finally {
                opening = false;
            }
        };
    });
})();
`;
const NOTICE = "TRILIUM-NOTICE.txt";
const LICENSE = "LICENSE.txt";

const config = JSON.parse(readFileSync(configPath, "utf8")) as {
    version: string;
    url: string;
    sha256: string;
    archiveSha256: string;
};
const war = await getWar();
const entries = readZip(war);

const kept: ZipEntry[] = [];
const unmatched: string[] = [];
for (const entry of entries) {
    if (entry.name.endsWith("/")) continue;
    const rule = RULES.find(([ pattern ]) => pattern.test(entry.name));
    if (!rule) {
        unmatched.push(entry.name);
    } else if (rule[1] === "keep" || (rule[1] === "language" && isKeptLanguage(entry.name))) {
        kept.push(entry);
    }
}
if (unmatched.length) {
    throw new Error(`No rule says what to do with these files of the WAR:\n${unmatched.join("\n")}`);
}

const files: OutputFile[] = kept.map((entry) => (entry.name === PRE_CONFIG
    ? storedFile(entry.name, `${entryText(war, entry)}\n${languageMap(war, entries)}\n${STORAGE}\n${THEME}\n${SERVICE_WORKER}\n${PRINT}`)
    : copiedFile(war, entry)));
files.push(storedFile(LICENSE, readFileSync(join(vendorDir, "LICENSE.txt"), "utf8")));
files.push(storedFile(NOTICE, notice()));
files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const archive = writeZip(files);
const sha256 = createHash("sha256").update(archive).digest("hex");
const outputPath = join(vendorDir, "dist", "drawio.zip");
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, archive);
console.log(`${outputPath}\n${files.length} files, ${(archive.length / 1048576).toFixed(2)} MiB, SHA-256 ${sha256}`);

if (process.argv.includes("--update")) {
    writeFileSync(configPath, `${JSON.stringify({ ...config, archiveSha256: sha256 }, null, 4)}\n`);
} else if (sha256 !== config.archiveSha256) {
    throw new Error(`The archive does not match drawio.json (${config.archiveSha256 || "none recorded"}). `
        + "Run with --update after a change to the WAR or to the rules.");
}

interface ZipEntry {
    name: string;
    method: number;
    crc: number;
    compressedSize: number;
    size: number;
    dataOffset: number;
}

interface OutputFile {
    name: string;
    method: number;
    crc: number;
    size: number;
    data: Buffer;
}

/** The WAR, from the cache or downloaded, once its SHA-256 matches `drawio.json`. */
async function getWar() {
    const cachePath = join(vendorDir, ".cache", `draw-${config.version}.war`);
    let data = existsSync(cachePath) ? readFileSync(cachePath) : undefined;
    if (!data) {
        console.log(`Downloading ${config.url}`);
        const response = await fetch(config.url);
        if (!response.ok) throw new Error(`The download failed: ${response.status} ${response.statusText}`);
        data = Buffer.from(await response.arrayBuffer());
    }
    const actual = createHash("sha256").update(data).digest("hex");
    if (actual !== config.sha256) {
        throw new Error(`The WAR has the SHA-256 ${actual}, where drawio.json expects ${config.sha256}.`);
    }
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, data);
    return data;
}

function isKeptLanguage(name: string) {
    const code = /^resources\/dia(?:_([a-z0-9-]+))?\.txt$/.exec(name)?.[1];
    return code === undefined || LANGUAGES.includes(code);
}

/**
 * The Language menu of the editor lists `window.mxLanguageMap`, which `PreConfig.js` runs before
 * the editor sets its own, so the menu offers only the languages kept. The names are draw.io's.
 */
function languageMap(war: Buffer, entries: ZipEntry[]) {
    const app = entries.find((entry) => entry.name === "js/app.min.js");
    if (!app) throw new Error("The WAR has no js/app.min.js.");
    const source = entryText(war, app);
    const start = source.indexOf("mxLanguageMap=window.mxLanguageMap||{");
    if (start < 0) throw new Error("js/app.min.js no longer defines mxLanguageMap as expected.");
    const body = source.slice(source.indexOf("{", start) + 1, source.indexOf("}", start));
    const names = new Map<string, string>();
    for (const [ , key, name ] of body.matchAll(/"?([a-z-]+|i18n)"?:"([^"]*)"/g)) names.set(key, name);
    const map: Record<string, string> = {};
    for (const [ key, name ] of names) {
        if (key === "en" || LANGUAGES.includes(key)) map[key] = name;
    }
    const missing = LANGUAGES.filter((code) => !(code in map));
    if (missing.length || !("en" in map)) throw new Error(`draw.io has no name for: ${missing.join(", ") || "en"}`);
    return `// Added by Trilium: the languages that this copy of the editor contains.\nwindow.mxLanguageMap = ${JSON.stringify(map)};`;
}

function notice() {
    return [
        `This is draw.io ${config.version}, the web application published at`,
        config.url,
        `(SHA-256 ${config.sha256}).`,
        "",
        `Its code is under the Apache License 2.0, in ${LICENSE}. Some of its files are under other`,
        "terms, which are kept next to them:",
        "- the icon sets and stencil libraries, in shapes/, stencils/ and img/, may not be used in",
        "  Atlassian products, or distributed for use with them, without written permission, as",
        "  shapes/LICENSE, stencils/LICENSE and img/LICENSE say;",
        "- the diagram templates, in templates/, are under the Creative Commons Attribution 4.0",
        "  license, in templates/LICENSE;",
        "- the third-party libraries that it bundles are under their own licenses, such as libavoid,",
        "  under the GNU LGPL 2.1 in js/libavoid-js/LICENSE.",
        "",
        "Trilium changed it as follows, with vendor/build.ts of its draw.io plugin:",
        "- removed the files that the editor does not load when it is embedded: the Java server",
        "  (WEB-INF, META-INF), the bundles and pages for other hosts, the unminified sources,",
        "  source maps and the service worker;",
        `- removed the translations other than English and ${LANGUAGES.join(", ")};`,
        `- added to ${PRE_CONFIG} the list of those languages, for the Language menu, and a`,
        "  replacement for localStorage, which keeps the settings of the editor in Trilium, and a",
        "  listener that applies the colors and the font of Trilium's theme, which the plugin posts,",
        "  and removed navigator.serviceWorker, which the sandboxed page cannot use, and had the print",
        "  dialog hand its pages to the plugin, as the sandboxed page cannot open a window or print;",
        `- added ${LICENSE} and this notice.`,
        ""
    ].join("\n");
}

function readZip(data: Buffer): ZipEntry[] {
    const end = data.lastIndexOf(Buffer.from([ 0x50, 0x4b, 0x05, 0x06 ]));
    if (end < 0) throw new Error("The WAR is not a ZIP archive.");
    const count = data.readUInt16LE(end + 10);
    let offset = data.readUInt32LE(end + 16);
    const result: ZipEntry[] = [];
    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(offset) !== 0x02014b50) throw new Error("The central directory of the WAR is damaged.");
        const flags = data.readUInt16LE(offset + 8);
        const method = data.readUInt16LE(offset + 10);
        const nameLength = data.readUInt16LE(offset + 28);
        const extraLength = data.readUInt16LE(offset + 30);
        const commentLength = data.readUInt16LE(offset + 32);
        const localOffset = data.readUInt32LE(offset + 42);
        const name = data.toString("utf8", offset + 46, offset + 46 + nameLength);
        if (flags & 1) throw new Error(`${name} is encrypted.`);
        if (method !== 0 && method !== 8) throw new Error(`${name} uses the compression method ${method}.`);
        const localNameLength = data.readUInt16LE(localOffset + 26);
        const localExtraLength = data.readUInt16LE(localOffset + 28);
        result.push({
            name,
            method,
            crc: data.readUInt32LE(offset + 16),
            compressedSize: data.readUInt32LE(offset + 20),
            size: data.readUInt32LE(offset + 24),
            dataOffset: localOffset + 30 + localNameLength + localExtraLength
        });
        offset += 46 + nameLength + extraLength + commentLength;
    }
    return result;
}

function entryData(war: Buffer, entry: ZipEntry) {
    return war.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
}

function entryText(war: Buffer, entry: ZipEntry) {
    const data = entryData(war, entry);
    const content = entry.method === 8 ? inflateRawSync(data) : data;
    if (crc32(content) !== entry.crc) throw new Error(`${entry.name} does not match its CRC.`);
    return content.toString("utf8");
}

function copiedFile(war: Buffer, entry: ZipEntry): OutputFile {
    return { name: entry.name, method: entry.method, crc: entry.crc, size: entry.size, data: entryData(war, entry) };
}

function storedFile(name: string, text: string): OutputFile {
    const data = Buffer.from(text, "utf8");
    return { name, method: 0, crc: crc32(data), size: data.length, data };
}

/** A ZIP archive of `files`, in their order, with no timestamps, attributes or extra fields. */
function writeZip(files: OutputFile[]) {
    const DOS_DATE_1980_01_01 = 0x21;
    const parts: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    for (const file of files) {
        const name = Buffer.from(file.name, "utf8");
        const version = file.method === 8 ? 20 : 10;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(version, 4);
        local.writeUInt16LE(file.method, 8);
        local.writeUInt16LE(DOS_DATE_1980_01_01, 12);
        local.writeUInt32LE(file.crc, 14);
        local.writeUInt32LE(file.data.length, 18);
        local.writeUInt32LE(file.size, 22);
        local.writeUInt16LE(name.length, 26);
        parts.push(local, name, file.data);

        const header = Buffer.alloc(46);
        header.writeUInt32LE(0x02014b50, 0);
        header.writeUInt16LE(version, 4);
        header.writeUInt16LE(version, 6);
        header.writeUInt16LE(file.method, 10);
        header.writeUInt16LE(DOS_DATE_1980_01_01, 14);
        header.writeUInt32LE(file.crc, 16);
        header.writeUInt32LE(file.data.length, 20);
        header.writeUInt32LE(file.size, 24);
        header.writeUInt16LE(name.length, 28);
        header.writeUInt32LE(offset, 42);
        central.push(header, name);
        offset += local.length + name.length + file.data.length;
    }
    const centralSize = central.reduce((size, part) => size + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([ ...parts, ...central, end ]);
}
