import type FNote from "../entities/fnote";
import {
    type BlockLabelReader, createBlockLabelReader, getBlockSource
} from "./block_excerpts";
import froca from "./froca";
import link, { LABELED_TARGET_PARAMS, loadLinkTargetLabel, type ViewScope } from "./link";
import { parseNavigationStateFromUrl } from "./navigation_state";

/** How many requests for files and contents of notes run at the same time. */
const MAX_LOADS = 4;

/** How long to wait before asking again for what failed to load, in milliseconds. */
const RETRY_INTERVAL = 30_000;

/** Loads something, and returns after how many milliseconds it is worth loading again. */
type Load = () => Promise<number>;

/** The place in a note that a link names, such as a heading. */
interface Place {
    /** What the link shows for the place, or nothing if the app cannot read it. */
    text: string;
    /** The link, and the contents that `text` was read from. */
    version: string;
    /** Whether the place was found. Otherwise something can have failed to load. */
    isFinal: boolean;
}

/**
 * Returns the text that the link to `href` shows, or `savedText` until it is known. `content` is
 * the content of the note that has the link, if it is in an editor.
 */
export type GetLinkText = (href: string, savedText: string, content?: ParentNode | null) => string;

/**
 * The texts that the links to notes in a text show. Each count reads them from what the client
 * knows at that moment. `load()` then asks for what is missing, and calls `onChange` when a part of
 * it arrives.
 */
export class LinkTexts {
    /** Whether links were read since the last `clear()`. */
    hasLinks = false;
    private readonly missingNoteIds = new Set<string>();
    /** What waits for its turn to load, by a key that says what it is. */
    private readonly waitingLoads = new Map<string, Load>();
    private runningLoads = 0;
    /** The earliest time at which each load can run again, by the same key. */
    private readonly nextRuns = new Map<string, number>();
    /** The places as they were last read, by the address of the link. */
    private readonly places = new Map<string, Place>();
    /** Labels the blocks of the note in the editor, for all links of one count. */
    private readOwnLabel: BlockLabelReader | undefined;

    constructor(
        private readonly onChange: () => void,
        private readonly hostNoteId: string | undefined
    ) {}

    /** Returns the text of a link, and takes note of what has to load for it. */
    getText(href: string, savedText: string, content?: ParentNode | null): string {
        this.hasLinks = true;
        try {
            return this.readText(href, savedText, content);
        } catch {
            // One link that the app cannot read must not stop the count of the whole text.
            return savedText;
        }
    }

    /** Asks for what is missing: all notes at once, then files and contents, a few at a time. */
    load() {
        for (const noteId of this.missingNoteIds) {
            // `froca` sends one request for all notes that are asked for together.
            void this.run(noteId,
                () => froca.getNote(noteId, true).then((note) => (note ? 0 : Infinity)));
        }
        for (let running = this.runningLoads; running < MAX_LOADS; running++) {
            void this.runWaitingLoads();
        }
    }

    /** Forgets the links that were read, and what waits to load for them. */
    clear() {
        this.hasLinks = false;
        this.missingNoteIds.clear();
        this.waitingLoads.clear();
        this.readOwnLabel = undefined;
    }

    /** Lets everything load again that was not found or failed to load. */
    retry() {
        this.nextRuns.clear();
    }

    private readText(href: string, savedText: string, content?: ParentNode | null): string {
        const { noteId, viewScope = {} } = parseNavigationStateFromUrl(href);
        // The link to a card of a board shows the title of the card.
        const shownNoteId = viewScope.card || noteId;
        const note = shownNoteId ? froca.getNoteFromCache(shownNoteId) : undefined;
        if (shownNoteId && !note) {
            this.missingNoteIds.add(shownNoteId);
        }
        const isToFile = viewScope.viewMode === "attachments" && !!viewScope.attachmentId;
        if (note && isToFile && !note.attachments) {
            this.waitingLoads.set(`files of ${shownNoteId}`, async () => {
                await note.getAttachments();
                return 0;
            });
            return savedText;
        }
        if (!note || !LABELED_TARGET_PARAMS.some((param) => viewScope[param])) {
            return link.getReferenceLinkTitleSync(href, savedText);
        }

        // In its own note, a link to a block shows the block alone.
        const { block } = viewScope;
        const isOwnBlock = !!block && note.noteId === this.hostNoteId;
        if (isOwnBlock && content) {
            this.readOwnLabel ??= createBlockLabelReader(content);
            return this.readOwnLabel(block).text;
        }
        const place = this.getPlace(note, viewScope, href);
        if (isOwnBlock) {
            return place === undefined ? savedText : place || note.title;
        }
        const title = isToFile ? link.getReferenceLinkTitleSync(href, savedText) : note.title;
        return place ? `${title} ${place}` : title;
    }

    /**
     * Returns the text of the place in the note as it was last read, and `undefined` before that.
     * The app might have to load the content of the note to read it.
     */
    private getPlace(note: FNote, viewScope: ViewScope, href: string) {
        const version = getPlaceVersion(note, viewScope, href);
        // The note has no places in its present format, whatever was read from it before.
        if (!version) return "";

        const place = this.places.get(href);
        if (place?.version !== version || !place.isFinal) {
            const isCurrent = () => {
                const current = froca.getNoteFromCache(note.noteId);
                return !!current && getPlaceVersion(current, viewScope, href) === version;
            };
            this.waitingLoads.set(version, async () => {
                // The note can change while this waits for its turn, and while it loads.
                const label = isCurrent() ? await loadLinkTargetLabel(note, viewScope) : null;
                if (!isCurrent()) return 0;

                // The former version can come back, as after a change that is undone.
                this.nextRuns.delete(this.places.get(href)?.version ?? "");
                // For a heading that the app cannot load now, it shows the page instead.
                const isFinal = !!label && !label.isBroken && !viewScope.heading;
                this.places.set(href, { text: label?.text ?? "", version, isFinal });
                return isFinal ? 0 : RETRY_INTERVAL;
            });
        }
        return place?.text;
    }

    private async runWaitingLoads() {
        this.runningLoads++;
        for (const [ key, load ] of this.waitingLoads) {
            this.waitingLoads.delete(key);
            await this.run(key, load);
        }
        this.runningLoads--;
    }

    /** Runs `load`, unless it runs already or it is too early to run it again. */
    private async run(key: string, load: Load) {
        if (performance.now() < (this.nextRuns.get(key) ?? 0)) return;

        this.nextRuns.set(key, Infinity);
        // `server` reports a failed request.
        const pause = await load().catch(() => RETRY_INTERVAL);
        this.nextRuns.set(key, performance.now() + pause);
        this.onChange();
    }
}

/**
 * What the text of a place depends on: the content of the note or the file, and the format of the
 * note. The names of an anchor and a page are in the address. `null` if there is nothing to read.
 */
function getPlaceVersion(note: FNote, { block, heading, attachmentId }: ViewScope, href: string) {
    if (block) {
        const source = getBlockSource(note);
        return source && `${href}\n${source}`;
    }
    if (!heading) return href;

    const file = note.attachments?.find((attachment) => attachment.attachmentId === attachmentId);
    return [ href, note.blobId, note.isContentAvailable(), file?.blobId ].join("\n");
}
