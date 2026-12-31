import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@triliumnext/plugin-sdk/test";

const SCRIPT = readFileSync(new URL("../migration/convert-trilium-drawio.js", import.meta.url), "utf8");

/** A diagram as draw.io saves it, with a newline and a `&` that the SVG escapes as `&#10;` and `&amp;amp;`. */
const DIAGRAM = `<mxfile host="embed.diagrams.net">
<diagram id="d1" name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
    + `<mxCell id="2" value="Legacy &amp; cell" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">`
    + `<mxGeometry x="40" y="40" width="160" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

/** The editable SVG that the trilium-drawio widget saves: the picture, with the diagram in `content`. */
const LEGACY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="162px" height="62px" viewBox="-0.5 -0.5 162 62" `
    + `content="${escapeAttribute(DIAGRAM)}"><defs/><g><rect x="1" y="1" width="160" height="60" fill="#ffffff" stroke="#000000"/>`
    + `<text x="81" y="35" text-anchor="middle">Legacy &amp; cell</text></g></svg>`;

const PLAIN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>`;

// Trilium runs backend scripts only where its configuration allows them, which the test instance
// takes from the environment of `pnpm test`.
test.skip(process.env.TRILIUM_SECURITY_BACKEND_SCRIPTING_ENABLED !== "true",
    "Needs backend scripts: run with TRILIUM_SECURITY_BACKEND_SCRIPTING_ENABLED=true.");

test("the migration script turns the diagrams of the trilium-drawio widget into Draw.io notes", async ({ trilium, page, request }) => {
    const createNote = async (data: object) => {
        const response = await request.post("/etapi/create-note", { data: { parentNoteId: "root", ...data } });
        expect(response.status(), await response.text()).toBe(201);
        return (await response.json() as { note: { noteId: string } }).note.noteId;
    };
    const getNote = async (noteId: string) => (await request.get(`/etapi/notes/${noteId}`)).json() as Promise<{ title: string, type: string, mime: string }>;
    const getContent = async (noteId: string) => (await request.get(`/etapi/notes/${noteId}/content`)).text();

    const legacy = await createNote({ title: "Legacy.drawio.svg", type: "image", mime: "image/svg+xml", content: LEGACY_SVG });
    const plain = await createNote({ title: "Plain picture", type: "image", mime: "image/svg+xml", content: PLAIN_SVG });
    const script = await createNote({ title: "Convert", type: "code", mime: "application/javascript;env=backend", content: SCRIPT });

    // A dry run changes nothing.
    await page.goto("/");
    await runScript(page, script);
    expect(await getNote(legacy)).toMatchObject({ title: "Legacy.drawio.svg", type: "image", mime: "image/svg+xml" });
    expect(await getContent(legacy)).toBe(LEGACY_SVG);

    const update = await request.put(`/etapi/notes/${script}/content`, {
        headers: { "Content-Type": "text/plain" },
        data: SCRIPT.replace("const DRY_RUN = true;", "const DRY_RUN = false;")
    });
    expect(update.status()).toBe(204);
    await runScript(page, script);

    expect(await getNote(legacy)).toMatchObject({ title: "Legacy", type: "plugin", mime: "application/vnd.jgraph.mxfile" });
    expect(await getContent(legacy)).toBe(DIAGRAM);
    const attachments = await (await request.get(`/etapi/notes/${legacy}/attachments`)).json() as { attachmentId: string, title: string, role: string }[];
    expect(attachments).toEqual([ expect.objectContaining({ title: "plugin-export.svg", role: "image" }) ]);
    expect(await (await request.get(`/etapi/attachments/${attachments[0]?.attachmentId}/content`)).text()).toBe(LEGACY_SVG);
    // An image of the note in a text note shows the picture that the SVG was.
    expect(await (await request.get(`/api/images/${legacy}/Legacy.svg`)).text()).toBe(LEGACY_SVG);

    const revisions = await (await request.get(`/etapi/notes/${legacy}/revisions`)).json() as { revisionId: string, type: string, mime: string }[];
    expect(revisions).toEqual([ expect.objectContaining({ type: "image", mime: "image/svg+xml" }) ]);
    expect(await (await request.get(`/etapi/revisions/${revisions[0]?.revisionId}/content`)).text()).toBe(LEGACY_SVG);

    expect(await getNote(plain)).toMatchObject({ type: "image", mime: "image/svg+xml" });
    expect(await getContent(plain)).toBe(PLAIN_SVG);

    // The editor opens the converted diagram, in a page loaded after the conversion.
    await page.goto("about:blank");
    await trilium.openNote({ noteId: legacy, title: "Legacy" });
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geDiagramContainer").getByText("Legacy & cell")).toBeVisible();
});

/** Runs a backend script note as its Execute button does. The internal API wants the CSRF token of the page. */
async function runScript(page: Page, noteId: string) {
    const result = await page.evaluate(async (noteId) => {
        const { csrfToken } = (window as unknown as { glob: { csrfToken: string } }).glob;
        const response = await fetch(`api/script/run/${noteId}`, { method: "POST", headers: { "x-csrf-token": csrfToken } });
        return { status: response.status, body: await response.text() };
    }, noteId);
    expect(result.status, result.body).toBe(200);
}

function escapeAttribute(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;")
        .replaceAll("\n", "&#10;");
}
