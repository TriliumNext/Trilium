import type { NoteBootstrapItems } from "@triliumnext/commons";

import Component from "../components/component";
import type { EventData } from "../components/app_context";
import { loadIconPackGlyphs } from "./icon_pack_glyphs";
import server from "./server";
import { createStylesheetLink } from "./theme";

/** How long {@link NoteBootstrapItemsLoader} waits for a note to be drawn. */
const MAX_WAIT_MS = 5_000;

let request: Promise<void> | undefined;

/**
 * Loads the custom icon packs and the `#appCss` notes, which `/bootstrap` leaves out while the
 * notes load (`glob.areNotesLoading`). Resolves once the icons have their characters.
 */
export function loadNoteBootstrapItems() {
    if (!glob.areNotesLoading) return Promise.resolve();
    return request ??= requestItems();
}

async function requestItems() {
    try {
        const items = await server.get<NoteBootstrapItems>("bootstrap/notes");
        Object.assign(glob, items);
        for (const noteId of items.appCssNoteIds) {
            document.head.append(createStylesheetLink({ href: `api/notes/download/${noteId}` }));
        }
        // The built-in packs keep their characters while the glyph stylesheet loads.
        const styleEl = document.createElement("style");
        styleEl.textContent = items.iconPackCss;
        document.head.append(styleEl);
        await loadIconPackGlyphs(items.iconPackGlyphCssUrl);
        glob.areNotesLoading = false;
    } catch (err) {
        console.error("Could not load the custom icon packs and stylesheets:", err);
        request = undefined;
    }
}

/**
 * Calls {@link loadNoteBootstrapItems} once the first note is drawn, as applying the stylesheet of
 * many icon packs would delay it.
 */
export class NoteBootstrapItemsLoader extends Component {
    private isDone = false;

    constructor() {
        super();
        setTimeout(() => this.load(), MAX_WAIT_MS);
    }

    contextDataChangedEvent({ noteContext }: EventData<"contextDataChanged">) {
        const isNoteDrawn = noteContext.isActive()
            && !!noteContext.getContextData("typeWidgetNote")
            && noteContext.getContextData("contentLoad")?.state !== "loading";
        if (isNoteDrawn && !this.isDone) {
            // After the browser paints the note.
            requestAnimationFrame(() => setTimeout(() => this.load()));
        }
    }

    private load() {
        if (this.isDone) return;
        this.isDone = true;
        void loadNoteBootstrapItems();
    }
}
