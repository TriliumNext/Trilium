"use strict";

import type { HighlightedTokenInfo } from "@triliumnext/commons";

import type BNote from "../../becca/entities/bnote.js";
import hoistedNoteService from "../hoisted_note.js";
import optionService from "../options.js";
import { canRunBackendCode } from "../script_trust.js";
import { betterQuality, type ContentMatchQuality } from "./match_quality.js";
import type { SearchParams } from "./services/types.js";

class SearchContext {
    fastSearch: boolean;
    includeArchivedNotes: boolean;
    includeHiddenNotes: boolean;
    ignoreHoistedNote: boolean;
    /** Whether to ignore certain attributes from the search such as ~internalLink. */
    ignoreInternalAttributes: boolean;
    ancestorNoteId?: string;
    ancestorDepth?: string;
    orderBy?: string;
    orderDirection?: string;
    limit?: number | null;
    debug?: boolean;
    debugInfo: {} | null;
    fuzzyAttributeSearch: boolean;
    enableFuzzyMatching: boolean; // Controls whether fuzzy matching is enabled for this search phase
    /** When true, a single-token flat-text search resolves each match's best note path directly. */
    autocomplete: boolean;
    rankInTwoPasses: boolean;
    /**
     * Whether the query can use the `%=` regex operator. A pattern can block the server for everyone,
     * so members cannot.
     */
    get allowRegex() {
        return this.allowRegexParam ?? canRunBackendCode();
    }
    private readonly allowRegexParam: boolean | undefined;
    /** See {@link SearchParams.noteFilter}. */
    noteFilter?: (note: BNote) => boolean;
    /** See {@link SearchParams.excludeProtected}. */
    excludeProtected: boolean;
    highlightedTokens: string[];
    /**
     * Subset of {@link highlightedTokens} that came from the `%=` (regex) operator
     * and must be matched as regular expressions rather than literal text.
     */
    regexTokens: Set<string>;
    originalQuery: string;
    fulltextQuery: string;
    dbLoadNeeded: boolean;
    error: string | null;
    /** The errors reported so far; `error` keeps the first of them. */
    errorCount: number;
    /** The search function calls read so far. After one, an error makes the query find nothing. */
    strictClauseCount: number;
    /**
     * Per-note content match quality recorded during expression evaluation and
     * consumed by scoring. Bounded memory: one small record per matched note.
     * Cleared at the start of each progressive search phase.
     */
    contentMatches: Map<string, ContentMatchQuality>;

    constructor(params: SearchParams = {}) {
        this.fastSearch = !!params.fastSearch;
        this.includeArchivedNotes = !!params.includeArchivedNotes;
        this.includeHiddenNotes = !!params.includeHiddenNotes;
        this.ignoreHoistedNote = !!params.ignoreHoistedNote;
        this.ignoreInternalAttributes = !!params.ignoreInternalAttributes;
        this.ancestorNoteId = params.ancestorNoteId;

        if (!this.ancestorNoteId && !this.ignoreHoistedNote) {
            this.ancestorNoteId = hoistedNoteService.getHoistedNoteId();
        }

        this.ancestorDepth = params.ancestorDepth;
        this.orderBy = params.orderBy;
        this.orderDirection = params.orderDirection;
        this.limit = params.limit;
        this.debug = params.debug;
        this.debugInfo = null;
        this.fuzzyAttributeSearch = !!params.fuzzyAttributeSearch;
        this.autocomplete = !!params.autocomplete;
        this.rankInTwoPasses = !!params.rankInTwoPasses;
        this.allowRegexParam = params.allowRegex;
        this.noteFilter = params.noteFilter;
        this.excludeProtected = !!params.excludeProtected;
        let fuzzyMatchingEnabled: boolean;
        try {
            fuzzyMatchingEnabled = optionService.getOptionBool("searchEnableFuzzyMatching");
        } catch {
            fuzzyMatchingEnabled = true; // Default to true if option not yet initialized
        }
        // A caller can only narrow the option, so a surface that opts out stays out whatever the
        // option says, and one that says nothing follows it.
        this.enableFuzzyMatching = fuzzyMatchingEnabled && (params.enableFuzzyMatching ?? true);
        this.highlightedTokens = [];
        this.regexTokens = new Set();
        this.originalQuery = "";
        this.fulltextQuery = ""; // complete fulltext part
        // if true, becca does not have (up-to-date) information needed to process the query
        // and some extra data needs to be loaded before executing
        this.dbLoadNeeded = false;
        this.error = null;
        this.errorCount = 0;
        this.strictClauseCount = 0;
        this.contentMatches = new Map();
    }

    /**
     * Records how well a note's content matched, merging with any existing record
     * for that note so the best quality wins (higher tier, then more tokens).
     */
    recordContentMatch(noteId: string, quality: ContentMatchQuality) {
        const existing = this.contentMatches.get(noteId);
        this.contentMatches.set(noteId, existing ? betterQuality(existing, quality) : quality);
    }

    /**
     * Maps {@link highlightedTokens} to structured token infos, tagging each token
     * as `regex` when it was collected from a `%=` operator and `plain` otherwise.
     */
    getHighlightedTokenInfos(): HighlightedTokenInfo[] {
        return this.highlightedTokens.map((token) => ({
            token,
            type: this.regexTokens.has(token) ? "regex" : "plain"
        }));
    }

    /** Whether {@link noteFilter} or {@link excludeProtected} limits the notes the query reads. */
    get limitsReads() {
        return !!this.noteFilter || this.excludeProtected;
    }

    /** Whether the query can read `note`, as {@link limitsReads} describes. */
    canRead(note: BNote) {
        if (this.excludeProtected && note.isProtected) {
            return false;
        }
        return !this.noteFilter || this.noteFilter(note);
    }

    /** The notes of `notes` the query can read. */
    readable(notes: BNote[]) {
        return this.limitsReads ? notes.filter((note) => this.canRead(note)) : notes;
    }

    addError(error: string) {
        this.errorCount++;
        // we record only the first error, subsequent ones are usually a consequence of the first
        if (!this.error) {
            this.error = error;
        }
    }

    hasError() {
        return !!this.error;
    }

    getError() {
        return this.error;
    }
}

export default SearchContext;
