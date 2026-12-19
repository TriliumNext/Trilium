/**
 * Converts the diagrams of the trilium-drawio widget (https://github.com/SiriusXT/trilium-drawio)
 * into notes of the Draw.io plugin. Paste it into a note of type "JS backend" and run it.
 *
 * The widget keeps a diagram as an SVG image note, with the draw.io file in the `content` attribute
 * of its `<svg>` element. Each such note becomes a "Draw.io Diagram" note in place, so its links,
 * clones and attributes stay. Its content becomes the draw.io file, and the SVG becomes the
 * picture that previews and images of the note show. A revision of the note taken first holds it
 * as it was, and restoring that revision undoes the conversion.
 *
 * With `DRY_RUN` set, the script only lists the notes it would convert. Set it to `false` to convert.
 */
const DRY_RUN = true;

const DRAWIO_MIME = "application/vnd.jgraph.mxfile";
/** The title of the attachment that holds the picture of a plugin note (`NOTE_TYPE_IMAGE_ATTACHMENTS.plugin`). */
const PREVIEW_TITLE = "plugin-export.svg";

const converted = [];
const skipped = [];

for (const note of api.searchForNotes("note.mime = \"image/svg+xml\"")) {
    if (!note.isContentAvailable()) {
        skipped.push(`${note.noteId}: protected, so it is converted only while the protected session is open`);
        continue;
    }

    const svg = note.getContent();
    // The test that the widget makes before it offers to edit a note.
    if (typeof svg !== "string" || (!svg.includes("<mxfile") && !svg.includes("&lt;mxfile"))) {
        continue;
    }

    const diagram = extractDiagram(svg);
    if (!diagram) {
        skipped.push(`${note.noteId} "${note.title}": no draw.io file in the content attribute of its <svg> element`);
        continue;
    }

    if (!DRY_RUN) {
        api.transactional(() => convert(note, svg, diagram));
    }
    converted.push(`${note.noteId} "${note.title}"`);
}

api.log(`${DRY_RUN ? "Would convert" : "Converted"} ${converted.length} diagram(s).`);
for (const line of converted) api.log(`  ${line}`);
if (skipped.length) {
    api.log(`Skipped ${skipped.length} note(s):`);
    for (const line of skipped) api.log(`  ${line}`);
}
if (DRY_RUN && converted.length) {
    api.log("Nothing was changed. Set DRY_RUN to false and run the script again to convert them.");
}

function convert(note, svg, diagram) {
    note.saveRevision({ source: "manual", description: "Before the conversion to a Draw.io diagram" });

    // The widget adds ".drawio.svg" to the title of a new diagram, which an export of the plugin
    // note would follow with its own ".drawio".
    const title = note.title.replace(/\.drawio\.svg$/i, "");
    if (title) note.title = title;
    note.type = "plugin";
    note.mime = DRAWIO_MIME;
    note.save();

    note.setContent(diagram);
    note.saveAttachment({ role: "image", mime: "image/svg+xml", title: PREVIEW_TITLE, content: svg, position: 0 }, "title");
}

/**
 * The draw.io file that an SVG exported by draw.io as "editable" carries in the `content`
 * attribute of its root element.
 *
 * @returns the XML of the file, or `undefined` when the SVG carries none.
 */
function extractDiagram(svg) {
    // A quoted attribute value can hold a `>`, so the start tag is matched attribute by attribute.
    const startTag = /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(svg)?.[0];
    const attribute = startTag && /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(startTag);
    if (!attribute) return undefined;

    const xml = decodeEntities(attribute[1] ?? attribute[2]).trim();
    return xml.startsWith("<mxfile") ? xml : undefined;
}

/** Replaces the character references of an XML attribute value, in one pass so that `&amp;lt;` stays `&lt;`. */
function decodeEntities(value) {
    const named = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };
    return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (match, hex, decimal, name) => {
        if (hex) return String.fromCodePoint(parseInt(hex, 16));
        if (decimal) return String.fromCodePoint(parseInt(decimal, 10));
        return named[name.toLowerCase()] ?? match;
    });
}
