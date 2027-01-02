import type { KeyboardActionNames } from "./keyboard_actions_interface.js";
import type { ImageJpegHandling, ImagePngHandling } from "./server_api.js";

/**
 * A dictionary where the keys are the option keys (e.g. `theme`) and their corresponding values.
 */
export type OptionMap = Record<OptionNames, string>;

/**
 * For each keyboard action, there is a corresponding option which identifies the key combination defined by the user.
 */
type KeyboardShortcutsOptions<T extends KeyboardActionNames> = {
    [key in T as `keyboardShortcuts${Capitalize<key>}`]: string;
};

/** How tall the rows of the note tree are. */
export type TreeDensity = "relaxed" | "dense";

export type FontFamily = "theme" | "serif" | "sans-serif" | "monospace" | string;

/**
 * System sans-serif font stack for cross-platform compatibility.
 * Used when the user selects "System default" for non-monospace fonts.
 */
export const SYSTEM_SANS_SERIF_FONT_STACK = [
    "system-ui",
    "-apple-system",
    "BlinkMacSystemFont",
    "Segoe UI",
    "Cantarell",
    "Ubuntu",
    "Noto Sans",
    "Helvetica",
    "Arial",
    "sans-serif",
    "Apple Color Emoji",
    "Segoe UI Emoji"
].join(",");

/**
 * System monospace font stack for cross-platform compatibility.
 * Used when the user selects "System default" for monospace fonts.
 */
export const SYSTEM_MONOSPACE_FONT_STACK = [
    "ui-monospace",
    "SFMono-Regular",
    "SF Mono",
    "Consolas",
    "Source Code Pro",
    "Ubuntu Mono",
    "Menlo",
    "Liberation Mono",
    "monospace"
].join(",");

/**
 * The generic `monospace` family named twice. Browsers draw a lone `monospace` at their smaller
 * monospace default size (13px instead of 16px); a second family in the list turns that off.
 */
export const MONOSPACE_FONT_FAMILY = "monospace, monospace";

export interface OptionDefinitions extends KeyboardShortcutsOptions<KeyboardActionNames> {
    openNoteContexts: string;
    lastDailyBackupDate: string;
    lastWeeklyBackupDate: string;
    lastMonthlyBackupDate: string;
    /**
     * Directory the database backups are written to, replacing the default one inside the data
     * directory. Empty means "use the default". Honoured on the desktop application only; the server
     * is configured through the `TRILIUM_BACKUP_DIR` environment variable instead.
     */
    customDbBackupDir: string;
    dbVersion: string;
    theme: string;
    syncServerHost: string;
    syncServerTimeout: string;
    syncServerTimeoutTimeScale: number;
    syncProxy: string;
    syncIncomplete: boolean;
    syncMaxBlobContentSize: number;
    mainFontFamily: FontFamily;
    treeFontFamily: FontFamily;
    detailFontFamily: FontFamily;
    monospaceFontFamily: FontFamily;
    spellCheckLanguageCode: string;
    codeNotesMimeTypes: string;
    contentManagerSortOrder: string;
    contentManagerViewMode: string;
    /** The period of the groups of the Recent changes dialog. */
    recentChangesGrouping: "day" | "month" | "year";
    /** The period of the groups of the list of reminders. */
    reminderListGrouping: "day" | "month" | "year";
    headingStyle: string;
    highlightsList: string;
    customSearchEngineName: string;
    customSearchEngineUrl: string;
    locale: string;
    formattingLocale: string;
    /**
     * The language a note is written in when it carries no `#language` label of its own — which is
     * almost every note, the label being opt-in. Governs what the content language drives: text
     * direction and which typographic quotes typing produces.
     *
     * An empty value means "follow the application's language" rather than "no language".
     */
    defaultContentLanguage: string;
    /** The CodeMirror theme of code blocks, unless {@link codeBlockThemeMatchesApp}. */
    codeBlockTheme: string;
    codeBlockThemeMatchesApp: boolean;
    codeBlockThemeLight: string;
    codeBlockThemeDark: string;
    textNoteEditorType: string;
    layoutOrientation: string;
    /** How a text note shows its title: `large` above the content, or `compact` in the title row only. */
    noteTitleStyle: "large" | "compact";
    allowedHtmlTags: string;
    /** JSON: what the Content Manager's cleanup tool was last set to erase — see `CleanupToolOptions`. */
    cleanupToolOptions: string;
    /** JSON: how the image compression tool was last set to compress — see `ImageCompressionToolOptions`. */
    imageCompressionToolOptions: string;
    documentId: string;
    documentSecret: string;
    passwordVerificationHash: string;
    passwordVerificationSalt: string;
    passwordDerivedKeySalt: string;
    encryptedDataKey: string;
    hoistedNoteId: string;
    customDateTimeFormat: string;

    // Multi-Factor Authentication
    mfaMethod: string;
    totpEncryptionSalt: string;
    totpEncryptedSecret: string;
    totpVerificationHash: string;
    totpLastUsedStep: number;
    encryptedRecoveryCodes: boolean;
    recoveryCodeInitialVector: string;
    recoveryCodeSecurityKey: string;
    recoveryCodesEncrypted: string;
    /**
     * Device option: `legacy` for a factor sealed with a key from the database, `blocked` for one
     * whose row a sync peer planted, `removed` after `TRILIUM_RESET_SECOND_FACTOR` removed it.
     */
    secondFactorState: string;
    /**
     * Device option, JSON {@link WrongCodeCount}: the wrong TOTP codes sent after a right password.
     */
    totpWrongCodeCount: string;
    /**
     * Device option, JSON {@link DeviceRecordEntry}`[]`: right passwords sent without a right code.
     */
    signInAttemptRecord: string;
    /**
     * Device option, JSON {@link DeviceRecordEntry}`[]`: the options a start repaired after a peer
     * wrote them.
     */
    startupRepairRecord: string;
    /**
     * Device option, JSON: when each stored time (a backup date, the TOTP step) was first
     * found ahead.
     */
    clockAheadMarks: string;

    lastSyncedPull: number;
    lastSyncedPush: number;
    revisionSnapshotTimeInterval: number;
    revisionSnapshotTimeIntervalTimeScale: number;
    revisionSnapshotNumberLimit: number;
    revisionIgnoreNamedSnapshots: boolean;
    protectedSessionTimeout: number;
    protectedSessionTimeoutTimeScale: number;
    zoomFactor: number;
    mainFontSize: number;
    treeFontSize: number;
    detailFontSize: number;
    monospaceFontSize: number;
    imageMaxWidthHeight: number;
    imageJpegQuality: number;
    /** JPEG quality a lossless image is converted at, kept apart from {@link imageJpegQuality}. */
    imageConversionQuality: number;
    /** The width of the left pane until the user first resizes it, as a percentage. Never written. */
    leftPaneWidth: number;
    /** The width of the left pane, in pixels; `0` until the user resizes it. Per device. */
    leftPaneWidthInPixels: number;
    /** The width of the tree docked beside the note on a tablet, in pixels; `0` for the default. */
    mobileLeftPaneWidth: number;
    /** The width of the right pane until the user first resizes it, as a percentage. Never written. */
    rightPaneWidth: number;
    /** The width of the right pane, in pixels; `0` until the user resizes it. Per device. */
    rightPaneWidthInPixels: number;
    rightPaneCollapsedItems: string;
    rightPaneSelectedTab: string;
    eraseEntitiesAfterTimeInSeconds: number;
    eraseEntitiesAfterTimeScale: number;
    autoReadonlySizeText: number;
    autoReadonlySizeCode: number;
    maxContentWidth: number;
    centerContent: boolean;
    eraseUnusedAttachmentsAfterSeconds: number;
    eraseUnusedAttachmentsAfterTimeScale: number;
    logRetentionDays: number;
    firstDayOfWeek: number;
    firstWeekOfYear: number;
    minDaysInFirstWeek: number;
    /**
     * Per device. The step of the minutes that a time picker shows in the desktop layout: 1, 5 or
     * 10. The mobile layout has {@link mobileTimePickerMinuteStep}.
     */
    timePickerMinuteStep: number;
    /** Per device. The {@link timePickerMinuteStep} of the mobile layout. */
    mobileTimePickerMinuteStep: number;
    languages: string;

    // Appearance
    splitEditorOrientation: "horziontal" | "vertical";
    /**
     * Per device. Whether the app is shown on an e-ink screen, which turns motion, shadows and
     * background effects off whatever their own options say.
     */
    eInkMode: boolean;
    motionEnabled: boolean;
    shadowsEnabled: boolean;
    backdropEffectsEnabled: boolean;
    smoothScrollEnabled: boolean;
    /** Desktop only: when disabled, Electron starts with GPU hardware acceleration turned off (workaround for GPU driver incompatibilities that cause a blank window). Requires an app restart. */
    hardwareAccelerationEnabled: boolean;
    codeNoteTheme: string;
    codeNoteThemeMatchesApp: boolean;
    codeNoteThemeLight: string;
    codeNoteThemeDark: string;

    initialized: boolean;
    databaseReadonly: boolean;
    backendScriptingEnabled: boolean;
    sqlConsoleEnabled: boolean;
    allowLanAccess: boolean;
    /**
     * Sync address actually in use, with any `user:password@` removed, or empty when sync is off.
     * Read-only: derived from config.ini / environment variables and the stored `syncServerHost`.
     */
    effectiveSyncServerHost: string;
    /** Whether config.ini or an environment variable supplies the sync address. Read-only. */
    syncServerHostOverridden: boolean;
    /** Whether the last sync of a device without a sync server did not finish. Read-only. */
    isLastSyncUnfinished: boolean;
    /**
     * Whether the second factor is in the `legacy` state, so that downloads ask for credentials.
     * Read-only.
     */
    isSecondFactorLegacy: boolean;
    hasUserBackendScripts: boolean;
    isPasswordSet: boolean;
    overrideThemeFonts: boolean;
    /**
     * Whether the monospace font's programming ligatures (`!=` rendered as `≠`, `->` as `→`) are
     * left on. Off by default: the bundled JetBrains Mono ships them enabled, so users get them
     * without choosing them and repeatedly mistake them for their characters having been replaced.
     */
    monospaceLigaturesEnabled: boolean;
    spellCheckEnabled: boolean;
    autoFixConsistencyIssues: boolean;
    vimKeymapEnabled: boolean;
    codeLineWrapEnabled: boolean;
    /** Whether code editors show line numbers where a note or an embed does not set them. */
    codeLineNumbersEnabled: boolean;
    /** Whether meetings can be transcribed: shows the launcher and the transcription settings. */
    transcriptionEnabled: boolean;
    /** Whether a meeting transcript is shown without filler words and stutters. */
    transcriptCleanupEnabled: boolean;
    /**
     * The speech recognition model a recording runs on, a key of `TRANSCRIPTION_MODELS`. Not synced:
     * each device downloads and runs its own.
     */
    transcriptionModel: string;
    /** Whether a recording tells the other participants apart, labeling each utterance with its speaker. */
    transcriptionSpeakersEnabled: boolean;
    /**
     * Whether a recording keeps its audio and the transcript as produced in the data directory, for
     * troubleshooting. Not synced: the files stay on the device that recorded.
     */
    transcriptionKeepRecordings: boolean;
    leftPaneVisible: boolean;
    rightPaneVisible: boolean;
    /** Whether a presentation shows its slide sidebar. Not synced, as the room for it differs by device. */
    presentationSidebarVisible: boolean;
    /**
     * Whether a canvas note shows the properties of the selection or the tool. Not synced, as the
     * room for them differs by device.
     */
    canvasPropertiesVisible: boolean;
    nativeTitleBarVisible: boolean;
    hideArchivedNotes_main: boolean;
    debugModeEnabled: boolean;
    autoCollapseNoteTree: boolean;
    treeScrollFollowNavigation: boolean;
    /** Not synced, so each device keeps its own. */
    treeDensity: TreeDensity;
    dailyBackupEnabled: boolean;
    weeklyBackupEnabled: boolean;
    monthlyBackupEnabled: boolean;
    /**
     * Whether backups are gzip-compressed. Compression or encryption switches the backup from a
     * plain database file to a backup container; with both off, backups stay plain `.db` copies.
     */
    backupEnableCompression: boolean;
    /**
     * Whether backups are encrypted with the stored backup passphrase. Desktop only, and only where
     * the OS offers a keyring to keep that passphrase in, since unattended backups cannot ask for
     * it.
     */
    backupEnableEncryption: boolean;
    compressImages: boolean;
    /**
     * Whether an image above {@link imageMaxWidthHeight} is scaled down on its way in. Off, the
     * bound governs nothing and only the re-encoding choices below can shrink anything.
     */
    imageResize: boolean;
    /** What becomes of an already-lossy image on its way in: left as encoded, or recompressed. */
    imageJpegHandling: ImageJpegHandling;
    /** What becomes of a lossless image on its way in: left alone, quantized, or converted. */
    imagePngHandling: ImagePngHandling;
    downloadImagesAutomatically: boolean;
    checkForUpdates: boolean;
    /** The release whose notice the user skipped, or an empty string. */
    skippedSoftwareUpdateVersion: string;
    disableTray: boolean;
    /** When closing the window on desktop, hide it to the system tray instead of quitting. Requires the tray icon to be enabled. */
    closeToTray: boolean;
    /** Whether the desktop app is launched automatically when the user logs into their computer. */
    launchOnStartup: boolean;
    /** When the app is launched automatically at login, start it minimized to the tray instead of showing a window. Requires {@link launchOnStartup} and the tray icon. */
    hideOnAutoStart: boolean;
    editedNotesOpenInRibbon: boolean;
    codeBlockWordWrap: boolean;
    /** Whether code blocks show line numbers where a block does not set them. Synced. */
    codeBlockLineNumbers: boolean;
    codeBlockTabWidth: number;
    codeNoteTabWidth: number;
    codeNoteIndentWithTabs: boolean;
    /**
     * Whether the code language lists are sorted by name. Off, they follow the order of
     * {@link codeNotesMimeTypes}, which sorting leaves unchanged.
     */
    codeNotesMimeTypesSortAlphabetically: boolean;
    textNoteEditorMultilineToolbar: boolean;
    /**
     * Which marks a typed `"…"` becomes: `auto` to follow the note's content language, `off` to
     * leave straight quotes alone, or the id of one of `QUOTE_MARK_PRESETS` to always use that pair
     * whatever the note is written in.
     */
    textNoteDoubleQuoteStyle: string;
    /** The same for a typed `'…'`, which conventions set a nested quotation in. */
    textNoteSingleQuoteStyle: string;
    /** Whether `...` becomes `…`, and ` -- ` / ` --- ` become an en/em dash, as they are typed. */
    textNotePunctuationReplacementsEnabled: boolean;
    /** Whether `1/2`, `!=`, `->` and their kin become `½`, `≠`, `→` as they are typed. */
    textNoteMathReplacementsEnabled: boolean;
    /** Whether `(c)`, `(r)` and `(tm)` become `©`, `®` and `™` as they are typed. */
    textNoteSymbolReplacementsEnabled: boolean;
    /** JSON: the user's own replacements, as `{ from, to }` pairs — see `CustomReplacement`. */
    textNoteCustomReplacements: string;
    /** Whether keyboard auto-completion for emojis is triggered when typing `:`. */
    textNoteEmojiCompletionEnabled: boolean;
    /** Whether keyboard auto-completion for notes is triggered when typing `@` in text notes (attribute editing is not affected). */
    textNoteCompletionEnabled: boolean;
    /**
     * Whether a note picked after `@` is followed by a list of its headings and anchors to point
     * the link at.
     */
    textNoteCompletionLinkTargetsEnabled: boolean;
    /** Whether keyboard auto-completion for editing commands is triggered when typing `/`. */
    textNoteSlashCommandsEnabled: boolean;
    /** Whether the MathLive visual editor is shown when editing math. If false, only the LaTeX textarea is used. */
    mathFieldEnabled: boolean;
    /** Whether the editor surfaces content-area hints (bottom-corner popups that document how to interact with the element under the caret or pointer, e.g. task-state cycle, collapsible-summary shortcut, drag-handle label). */
    textNoteContentHintsEnabled: boolean;
    /**
     * Whether the scrollbar of a text note marks the text with a font or background color with a
     * line in that color.
     */
    textNoteScrollRailHighlightsEnabled: boolean;
    /** Whether a URL typed or pasted into a text note is automatically turned into a link preview. The "Link preview" dialog is unaffected and always inserts one on request. */
    textNoteAutoLinkPreviewsEnabled: boolean;
    /** Whether the link editor fills the empty title of a text link with the page's title. */
    textNoteLinkTitleRetrievalEnabled: boolean;
    /**
     * Whether the link editor fills the empty title and description of an icon & text link or a card
     * with the page's own.
     */
    textNoteLinkDetailsRetrievalEnabled: boolean;
    /**
     * Whether the header rows of a table stay at the top of the note while the rest of the table
     * scrolls past.
     */
    textNoteStickyTableHeadersEnabled: boolean;
    /**
     * Whether the status bar shows how many words or characters a text, Markdown or plain text note
     * has. Synced.
     */
    textNoteWordCountEnabled: boolean;
    /** What the status bar counts while {@link textNoteWordCountEnabled} is on. Synced. */
    textNoteWordCountUnit: "words" | "characters";
    /**
     * Whether the editor preserves the HTML tags it has no editing feature of its own for — the
     * ones named by `allowedHtmlTags`, carried through CKEditor's General HTML Support.
     *
     * Off by default: GHS renders such a tag as an opaque blob that is awkward to navigate and, for
     * an unknown element, invisible while editing (#10989). The price of leaving it off is that
     * those tags are dropped from a note the first time it is edited and saved. The server-side
     * sanitizer reads the same `allowedHtmlTags` list and keeps accepting them on import either way,
     * so an imported note shows them correctly until it is edited.
     */
    textNoteHtmlSupportEnabled: boolean;
    /** Whether text notes are edited with the keys of Vim, on this device. */
    textNoteVimModeEnabled: boolean;
    /** Whether one finger draws in handwriting notes, on this device. Otherwise fingers pan and zoom. */
    handwritingFingerDrawing: boolean;
    /** Whether a short tap with two fingers undoes in handwriting notes, on this device. */
    handwritingTwoFingerUndo: boolean;
    /**
     * How much the pressure of a pen changes the width of the strokes drawn in handwriting notes on
     * this device, from 0 (not at all) to 100.
     */
    handwritingPressureSensitivity: number;
    /**
     * Whether the eraser of handwriting notes removes each stroke it touches whole, or only the
     * parts of strokes it covers, on this device.
     */
    handwritingEraserMode: "stroke" | "partial";
    /** The hand that writes in handwriting notes, whose rails go on the other side of the note. */
    handwritingHand: "right" | "left";
    /**
     * The color and the thickness of the pen and the highlighter of handwriting notes on this
     * device, as JSON keyed by tool. A tool missing from it uses its default.
     */
    handwritingInkSettings: string;
    /**
     * The colors that the pen and the highlighter of handwriting notes offer, as a JSON list of
     * `#rrggbb` colors, `[]` for none. Empty for the colors that a note can be given.
     */
    handwritingColors: string;
    /** Whether the notice that explains Vim mode was shown when it was first turned on. */
    textNoteVimModeNoticeShown: boolean;
    /** Whether six more Ctrl keys of Insert mode, such as `Ctrl+V`, follow Vim. */
    textNoteVimInsertKeysEnabled: boolean;
    /** The Ex commands that Vim mode runs when it starts, one per line, such as mappings. */
    textNoteVimStartupCommands: string;
    /** Whether Vim mode shows key hints, in text notes now and in code notes later. */
    vimModeHintsEnabled: boolean;
    /**
     * Whether Normal and Visual mode show their keys in place of the breadcrumb. `Esc` in Normal
     * mode with nothing pending switches it.
     */
    vimModeHintStripShown: boolean;
    /** Whether copying note content embeds internal images as data: URIs so they paste into external apps (internal paste stays reference-based). Hidden kill-switch. */
    clipboardImageEmbedEnabled: boolean;
    backgroundEffects: boolean;

    // PDF settings
    /**
     * The pdf.js reusable signature library, stored as a JSON string keyed by signature UUID
     * (`{ [uuid]: { description, signatureData } }`). Persisted here — instead of pdf.js' default
     * per-browser `localStorage` — so saved signatures sync across devices.
     */
    pdfSignatures: string;

    // Search settings
    /** Whether fuzzy matching is enabled in search (matches similar words when exact matches are insufficient). */
    searchEnableFuzzyMatching: boolean;
    /** Whether fuzzy matching is enabled for autocomplete (typing in search bar). Disabled by default for faster response. */
    searchAutocompleteFuzzy: boolean;
    /** Number of search results shown per page on the full-search results view. */
    searchResultsPageSize: number;

    // Canvas settings
    /** Whether a new pen stroke on a canvas takes half the stroke width that is picked. */
    canvasThinStroke: boolean;

    // Share settings
    redirectBareDomain: boolean;
    showLoginInShareTheme: boolean;

    seenCallToActions: string;
    experimentalFeatures: string;

    /** Whether the toast of a notification plays a sound. */
    notificationSoundEnabled: boolean;
    /** JSON array of the notification categories that are turned off. */
    notificationDisabledCategories: string;
    /** Silences the toasts and the sound of notifications on this device. */
    notificationsSilent: boolean;
    /**
     * Device option: whether the desktop application shows alerts as system notifications. The
     * value `default` follows the default of the system.
     */
    systemNotifications: "on" | "off" | "default";
    /** The IANA zone of reminders, such as `Europe/Bucharest`. Empty until a client sets it. */
    reminderTimeZone: string;
    /** When a reminder whose start has no time is due, as `HH:mm`. */
    reminderAllDayTime: string;
    /**
     * Device option, JSON: since when each card of a reminder has been held without its reminder,
     * by notification ID, in milliseconds.
     */
    reminderHeldSince: string;
    /**
     * Device option: the notes that pulls changed since the last converged sync, set apart by
     * spaces, or `*` for every note.
     */
    reminderPullHolds: string;
    /** Device option, JSON: the notes that the sync server held back in its last list. */
    reminderServerHolds: string;
    /** Device option: the holds of pushed batches, one JSON object per line. */
    reminderPushHolds: string;
    /**
     * Device option, JSON: the instance IDs under which this device pushed since the last sync
     * that it completed.
     */
    reminderPushers: string;
    /**
     * Device option, JSON: the notification IDs of the generations that this instance announced
     * by an alert or by a summary.
     */
    reminderAnnounced: string;

    // AI / LLM
    /** Whether the AI/LLM features (chat sidebar, LLM chat notes) are enabled. */
    aiEnabled: boolean;
    /** JSON array of configured LLM providers with their API keys */
    llmProviders: string;
    /** Config id of the search provider the chat's web search uses; empty for the model's built-in search. */
    llmWebSearchProvider: string;
    /** The permission mode picked last in any chat, which a new chat starts in. */
    llmPermissionMode: string;
    /** The model the text editor's AI assistant runs on, as JSON `{ providerId, provider, model }`; empty to follow the first configured provider's default. */
    aiAssistantModel: string;
    /** Whether the MCP (Model Context Protocol) server endpoint is enabled. */
    mcpEnabled: boolean;

    // OCR options
    ocrEnabled: boolean;
    ocrLanguage: string;
    ocrAutoProcessImages: boolean;
    ocrMinConfidence: string;
    /** The OCR engine: local Tesseract, a self-hosted PaddleX server, the hosted PaddleOCR API, or an OpenAI-compatible vision-language model. Per device: each runs its own server or holds its own token. */
    ocrEngine: "tesseract" | "paddle-self-hosted" | "paddle-hosted" | "openai-compatible";
    /** Base URL of a self-hosted PaddleX OCR server (PaddleX v3 serving). */
    ocrPaddleSelfHostedUrl: string;
    /** Base URL of the hosted PaddleOCR API. */
    ocrPaddleHostedBaseUrl: string;
    /** Access token of the hosted PaddleOCR API. Write-only: never returned by the options API. */
    ocrPaddleAccessToken: string;
    /** Hosted PaddleOCR model: `PP-OCRv5` or `PP-OCRv6`. */
    ocrPaddleHostedModel: string;
    /** Request timeout in milliseconds for a self-hosted PaddleX request. */
    ocrPaddleTimeoutMs: number;
    /** Overall deadline in milliseconds for a hosted PaddleOCR job. */
    ocrPaddleHostedPollTimeoutMs: number;
    /** Whether protected content may be sent to a remote OCR provider. Off by default: protected content stays on the device. */
    ocrAllowProtectedRemoteOcr: boolean;
    /** Whether a failed remote recognition is retried locally with Tesseract. Off by default. */
    ocrFallbackToTesseract: boolean;
    /** Base URL of an OpenAI-compatible chat API, including the `/v1` path; HTTPS, or HTTP for a local server. */
    ocrOpenAiCompatibleBaseUrl: string;
    /** Access token of the OpenAI-compatible API. Write-only: never returned by the options API. */
    ocrOpenAiCompatibleAccessToken: string;
    /** OpenAI-compatible vision-language model used to transcribe images, such as `Qwen/Qwen3-VL-32B-Instruct`. */
    ocrOpenAiCompatibleModel: string;
    /** Request timeout in milliseconds for an OpenAI-compatible recognition request. */
    ocrOpenAiCompatibleTimeoutMs: number;
}

/** One entry of a record that a device keeps for its security records card. */
export interface DeviceRecordEntry {
    /** An option name, an entity name, or the kind of a sign-in attempt. */
    name: string;
    count: number;
    /** UTC date time of the last time it was recorded. */
    lastAt: string;
}

/** The wrong TOTP codes counted for the server, and when the last one was sent. */
export interface WrongCodeCount {
    count: number;
    lastAt: string;
}

export type OptionNames = keyof OptionDefinitions;

export type FilterOptionsByType<U> = {
    [K in keyof OptionDefinitions]: OptionDefinitions[K] extends U ? K : never;
}[keyof OptionDefinitions];
