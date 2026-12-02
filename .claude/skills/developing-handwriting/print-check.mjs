#!/usr/bin/env node
/**
 * Prints a handwriting note the way the print page does, in headless Chromium, and reports what
 * the PDFs hold. It renders the note with the real `renderHandwritingPrint()` (through a throwaway
 * Vitest spec under jsdom, deleted afterwards), then prints the SVG in three ways:
 *
 *   browser-own  the browser path: `@page` sized by the report, laid out in a 642 × 1 viewport,
 *                as the hidden print iframe is
 *   browser-a4   a browser that prints on A4 with 2 cm margins instead of the reported size
 *   electron     the page options `getPdfPageOptions()` computes from the reported size
 *
 * The body holds the elements `index.html` puts before the print page's wrapper, which a rule
 * that is too broad can stretch into a page of their own.
 *
 * For each, it prints the page count, the MediaBox, and how many images and patterns the PDF
 * holds (Chromium stores an SVG <pattern> as a bitmap), and writes a PNG of the first page.
 *
 * Usage, from the repository root:
 *   node .claude/skills/developing-handwriting/print-check.mjs --sample tall-ruled
 *   node .claude/skills/developing-handwriting/print-check.mjs --content note.json [--out dir]
 *
 * Samples: tall-ruled (a dense note, a stroke on every rule), small-grid, wide-dots, text-box.
 * `--content` takes the saved content of a handwriting note, as its blob holds it.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const clientDir = join(root, "apps/client");
const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
};
const out = resolve(option("--out") ?? join(tmpdir(), "handwriting-print-check"));
const contentFile = option("--content");
const sample = option("--sample") ?? (contentFile ? undefined : "tall-ruled");
mkdirSync(out, { recursive: true });

const input = contentFile ? { content: readFileSync(resolve(contentFile), "utf8") } : { sample };
writeFileSync(join(out, "input.json"), JSON.stringify(input));

// 1. Render with the real renderer, under jsdom as its spec does.
const specDir = join(clientDir, "src/__print_check__");
mkdirSync(specDir, { recursive: true });
writeFileSync(join(specDir, "dump.spec.ts"), DUMP_SPEC());
try {
    const result = spawnSync("pnpm", [ "exec", "vitest", "run", "src/__print_check__/dump.spec.ts" ], {
        cwd: clientDir, shell: true, encoding: "utf8", env: { ...process.env, PRINT_CHECK_OUT: out }
    });
    if (result.status !== 0) {
        console.error(result.stdout, result.stderr);
        throw new Error("Rendering the note failed; see the Vitest output above.");
    }
} finally {
    rmSync(specDir, { recursive: true, force: true });
}

const rendered = JSON.parse(readFileSync(join(out, "rendered.json"), "utf8"));
if (rendered.drawn === false) {
    console.log("Not drawn: the note is laid out in pages, which prints as its thumbnail.");
    process.exit(0);
}
if (!rendered.drawn.pageSize) {
    console.log("Drawn without a page size: the canvas is empty and prints on the chosen paper.");
    process.exit(0);
}
const { width, height } = rendered.drawn.pageSize;
console.log(`Reported page size: ${width} × ${height} CSS px`);

// 2. Print it three ways.
const require = createRequire(join(root, "package.json"));
const { chromium } = require("playwright");
const css = readFileSync(join(clientDir, "src/widgets/type_widgets/handwriting/handwriting_print.css"), "utf8");
const page = (rules) => `<!doctype html><html><head><style>html, body { margin: 0; width: 100%; height: 100%; }
${css}</style>${rules}</head><body><div id="context-menu-cover"></div>
<div id="background-color-tracker" style="position: absolute; visibility: hidden;"></div>
<div><main>${rendered.html}</main></div></body></html>`;
const toInches = (pixels) => Math.floor(pixels * 0.75) / 72;
const cases = {
    "browser-own": {
        html: page(`<style>@page { margin: 2cm; }</style><style>@page { size: ${width}px ${height}px; margin: 0; }</style>`),
        pdf: { preferCSSPageSize: true }
    },
    "browser-a4": {
        html: page(`<style>@page { size: A4; margin: 2cm; }</style>`),
        pdf: { preferCSSPageSize: true }
    },
    electron: {
        html: page(""),
        pdf: {
            width: `${toInches(width)}in`, height: `${toInches(height)}in`,
            margin: { top: 0, right: 0, bottom: 0, left: 0 }
        }
    }
};

const browser = await chromium.launch();
try {
    const tab = await browser.newPage({ viewport: { width: 642, height: 1 } });
    const rows = [];
    for (const [ name, { html, pdf } ] of Object.entries(cases)) {
        await tab.setContent(html);
        const buffer = await tab.pdf({ printBackground: true, ...pdf });
        writeFileSync(join(out, `${name}.pdf`), buffer);
        rows.push({ case: name, ...inspectPdf(buffer) });
        writeFileSync(join(out, `${name}.png`), await rasterize(browser, buffer));
    }
    console.table(rows);
    console.log(`PDFs and PNGs of their first page: ${out}`);
} finally {
    await browser.close();
}

/** The page count, the MediaBox of each page, and the images and patterns `buffer` holds. */
function inspectPdf(buffer) {
    const text = buffer.toString("latin1");
    return {
        pages: (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length,
        mediaBox: [ ...new Set([ ...text.matchAll(/\/MediaBox\s*\[([^\]]*)\]/g) ].map((m) => m[1].trim())) ].join(" | "),
        images: (text.match(/\/Subtype\s*\/Image/g) ?? []).length,
        patterns: (text.match(/\/PatternType/g) ?? []).length
    };
}

/** Draws the first page of `buffer` with the repository's pdf.js, inside Chromium. */
async function rasterize(browser, buffer) {
    const pdfjs = readFileSync(require.resolve("pdfjs-dist/build/pdf.mjs"), "utf8");
    const worker = readFileSync(require.resolve("pdfjs-dist/build/pdf.worker.min.mjs"), "utf8");
    const tab = await browser.newPage();
    try {
        await tab.route("http://print-check/**", (route) => {
            const url = route.request().url();
            if (url.endsWith("/pdf.mjs")) return route.fulfill({ body: pdfjs, contentType: "text/javascript" });
            if (url.endsWith("/worker.mjs")) return route.fulfill({ body: worker, contentType: "text/javascript" });
            return route.fulfill({ body: "<!doctype html><body></body>", contentType: "text/html" });
        });
        await tab.goto("http://print-check/");
        const dataUrl = await tab.evaluate(async (base64) => {
            const lib = await import("http://print-check/pdf.mjs");
            lib.GlobalWorkerOptions.workerSrc = "http://print-check/worker.mjs";
            const doc = await lib.getDocument({ data: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)) }).promise;
            const first = await doc.getPage(1);
            const base = first.getViewport({ scale: 1 });
            const viewport = first.getViewport({ scale: Math.min(1, 1200 / Math.max(base.width, base.height)) });
            const canvas = document.createElement("canvas");
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const context = canvas.getContext("2d");
            // A grey backdrop shows where the page's own white ends.
            context.fillStyle = "#ccc";
            context.fillRect(0, 0, canvas.width, canvas.height);
            await first.render({ canvasContext: context, viewport }).promise;
            return canvas.toDataURL("image/png");
        }, buffer.toString("base64"));
        return Buffer.from(dataUrl.split(",")[1], "base64");
    } finally {
        await tab.close();
    }
}

/** The throwaway spec that renders the note with `renderHandwritingPrint()` and writes the result. */
function DUMP_SPEC() {
    return `// @vitest-environment jsdom
import { readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { it } from "vitest";

import { renderHandwritingPrint } from "../widgets/type_widgets/handwriting/handwriting_print";
import { createStroke, serializeInkDocument, type Stroke } from "../widgets/type_widgets/handwriting/ink_document";

const out = process.env.PRINT_CHECK_OUT ?? "";

function stroke(id: string, points: number[], size = 3): Stroke {
    return createStroke({ id, order: 0, tool: "pen", color: "auto", size, simulatePressure: false, points });
}

function sampleContent(name: string) {
    if (name === "tall-ruled") {
        const strokes: Stroke[] = [];
        for (let row = 1; row < 94; row++) {
            const points: number[] = [];
            for (let i = 0; i <= 20; i++) points.push(100 + i * 35, row * 32 - Math.abs(Math.sin(i / 2)) * 20, 0.5);
            strokes.push(stroke("s" + row, points));
        }
        return serializeInkDocument({ paper: "ruled", layout: "infinite", strokes });
    }
    const wave = (width: number) => {
        const points: number[] = [];
        for (let i = 0; i <= 40; i++) points.push(i * width / 40, 150 + Math.sin(i / 3) * 120, 0.5);
        return points;
    };
    if (name === "small-grid") return serializeInkDocument({ paper: "grid", layout: "infinite", strokes: [ stroke("s", wave(400), 5) ] });
    if (name === "wide-dots") return serializeInkDocument({ paper: "dots", layout: "infinite", strokes: [ stroke("s", wave(6000), 8) ] });
    if (name === "text-box") {
        return serializeInkDocument({
            paper: "ruled", layout: "infinite", strokes: [ stroke("s", wave(600), 4) ],
            texts: [ { id: "t", order: 1, x: 40, y: 320, width: 320, html: "<p>Text box <strong>bold</strong></p><ul><li>item</li></ul>" } ]
        });
    }
    throw new Error("Unknown sample " + name);
}

it("renders the note for printing", async () => {
    (document as any).fonts = { ready: Promise.resolve() };
    const input = JSON.parse(readFileSync(join(out, "input.json"), "utf8"));
    const content = input.content ?? sampleContent(input.sample);
    const main = document.createElement("main");
    document.body.append(main);
    const printing = renderHandwritingPrint(content, main);
    // jsdom loads no pictures, so each image reports \`load\` once it is in the page.
    await new Promise((resolve) => setTimeout(resolve));
    for (const image of main.querySelectorAll("image")) image.dispatchEvent(new Event("load"));
    const drawn = await printing;
    writeFileSync(join(out, "rendered.json"), JSON.stringify({ drawn, html: main.innerHTML }));
});
`;
}
