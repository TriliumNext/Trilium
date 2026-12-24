import { isPluginOptionName, type OptionNames } from "@triliumnext/commons";

import type { LlmProviderSetup } from "./llm/index.js";
import userService from "./user_service.js";

/** The options that only admins can change, because they affect what the server does for everyone. */
const SERVER_OPTIONS = new Set<OptionNames>([
    "eraseEntitiesAfterTimeInSeconds",
    "eraseEntitiesAfterTimeScale",
    "eraseUnusedAttachmentsAfterSeconds",
    "eraseUnusedAttachmentsAfterTimeScale",
    "protectedSessionTimeout",
    "protectedSessionTimeoutTimeScale",
    "revisionSnapshotTimeInterval",
    "revisionSnapshotTimeIntervalTimeScale",
    "revisionSnapshotNumberLimit",
    "revisionIgnoreNamedSnapshots",
    "syncServerHost",
    "syncServerTimeout",
    "syncServerTimeoutTimeScale",
    "syncProxy",
    "dailyBackupEnabled",
    "weeklyBackupEnabled",
    "monthlyBackupEnabled",
    "backupEnableCompression",
    "locale",
    "allowedHtmlTags",
    "redirectBareDomain",
    "showLoginInShareTheme",
    "customSearchEngineName",
    "customSearchEngineUrl",
    "experimentalFeatures",
    "checkForUpdates",
    "skippedSoftwareUpdateVersion",
    "reminderTimeZone",
    "reminderAllDayTime",
    "transcriptionEnabled",
    "transcriptionModel",
    "transcriptionSpeakersEnabled",
    "transcriptionKeepRecordings",
    "downloadImagesAutomatically",
    "compressImages",
    "imageMaxWidthHeight",
    "imageJpegQuality",
    "imageResize",
    "imageJpegHandling",
    "imagePngHandling",
    "imageConversionQuality",
    "ocrAutoProcessImages",
    "ocrMinConfidence",
    "aiEnabled",
    "llmProviders",
    "mcpEnabled"
]);

/** The options that every user can change: preferences, and what the interface remembers. */
const PREFERENCE_OPTIONS = new Set<OptionNames>([
    "zoomFactor",
    "theme",
    "codeBlockTheme",
    "codeBlockThemeMatchesApp",
    "codeBlockThemeLight",
    "codeBlockThemeDark",
    "codeBlockWordWrap",
    "codeBlockLineNumbers",
    "codeBlockTabWidth",
    "codeNoteTheme",
    "codeNoteThemeMatchesApp",
    "codeNoteThemeLight",
    "codeNoteThemeDark",
    "codeNoteTabWidth",
    "codeNoteIndentWithTabs",
    "pdfSignatures",
    "hoistedNoteId",
    "mainFontSize",
    "mainFontFamily",
    "treeFontSize",
    "treeFontFamily",
    "detailFontSize",
    "detailFontFamily",
    "monospaceFontSize",
    "monospaceFontFamily",
    "monospaceLigaturesEnabled",
    "openNoteContexts",
    "vimKeymapEnabled",
    "codeLineWrapEnabled",
    "codeLineNumbersEnabled",
    "transcriptCleanupEnabled",
    "codeNotesMimeTypes",
    "codeNotesMimeTypesSortAlphabetically",
    "contentManagerSortOrder",
    "contentManagerViewMode",
    "recentChangesGrouping",
    "reminderListGrouping",
    "spellCheckEnabled",
    "spellCheckLanguageCode",
    "leftPaneWidth",
    "mobileLeftPaneWidth",
    "leftPaneVisible",
    "rightPaneWidth",
    "rightPaneCollapsedItems",
    "rightPaneSelectedTab",
    "rightPaneVisible",
    "presentationSidebarVisible",
    "nativeTitleBarVisible",
    "headingStyle",
    "autoCollapseNoteTree",
    "treeScrollFollowNavigation",
    "treeDensity",
    "autoReadonlySizeText",
    "customDateTimeFormat",
    "autoReadonlySizeCode",
    "overrideThemeFonts",
    "eInkMode",
    "motionEnabled",
    "shadowsEnabled",
    "smoothScrollEnabled",
    "hardwareAccelerationEnabled",
    "backdropEffectsEnabled",
    "maxContentWidth",
    "centerContent",
    "highlightsList",
    "disableTray",
    "closeToTray",
    "launchOnStartup",
    "hideOnAutoStart",
    "editedNotesOpenInRibbon",
    "formattingLocale",
    "defaultContentLanguage",
    "firstDayOfWeek",
    "firstWeekOfYear",
    "minDaysInFirstWeek",
    "timePickerMinuteStep",
    "mobileTimePickerMinuteStep",
    "languages",
    "textNoteEditorType",
    "textNoteEditorMultilineToolbar",
    "textNoteDoubleQuoteStyle",
    "textNoteSingleQuoteStyle",
    "textNotePunctuationReplacementsEnabled",
    "textNoteMathReplacementsEnabled",
    "textNoteSymbolReplacementsEnabled",
    "textNoteCustomReplacements",
    "textNoteEmojiCompletionEnabled",
    "textNoteCompletionEnabled",
    "textNoteCompletionLinkTargetsEnabled",
    "textNoteSlashCommandsEnabled",
    "mathFieldEnabled",
    "textNoteContentHintsEnabled",
    "textNoteScrollRailHighlightsEnabled",
    "textNoteAutoLinkPreviewsEnabled",
    "textNoteLinkTitleRetrievalEnabled",
    "textNoteLinkDetailsRetrievalEnabled",
    "textNoteStickyTableHeadersEnabled",
    "textNoteHtmlSupportEnabled",
    "textNoteVimModeEnabled",
    "handwritingFingerDrawing",
    "handwritingTwoFingerUndo",
    "handwritingPressureSensitivity",
    "handwritingEraserMode",
    "handwritingHand",
    "handwritingInkSettings",
    "handwritingColors",
    "textNoteVimModeNoticeShown",
    "textNoteVimInsertKeysEnabled",
    "textNoteVimStartupCommands",
    "vimModeHintsEnabled",
    "vimModeHintStripShown",
    "clipboardImageEmbedEnabled",
    "layoutOrientation",
    "noteTitleStyle",
    "backgroundEffects",
    "cleanupToolOptions",
    "imageCompressionToolOptions",
    "searchEnableFuzzyMatching",
    "searchAutocompleteFuzzy",
    "searchResultsPageSize",
    "canvasThinStroke",
    "splitEditorOrientation",
    "seenCallToActions",
    "notificationSoundEnabled",
    "notificationDisabledCategories",
    "notificationsSilent",
    "systemNotifications",
    // LLM options
    "llmWebSearchProvider",
    "llmPermissionMode",
    "aiAssistantModel"
]);

// Options the client reads but only the backend writes.
const READ_ONLY_OPTIONS = new Set<OptionNames>([
    // The desktop's main process stores it from its folder picker.
    "customDbBackupDir",
    // Written by `PUT /api/totp/method`, which asks for the password and a code.
    "mfaMethod"
]);

// Options that contain secrets (API keys, tokens, etc.).
// These can be written by the client but are never sent back in GET responses.
export const WRITE_ONLY_OPTIONS = new Set<string>([
    "openaiApiKey",
    "anthropicApiKey"
]);

/** The preferences that hold what a user did, so another user starts from the default instead. */
const PERSONAL_STATE_OPTIONS = new Set<OptionNames>([
    "openNoteContexts",
    "hoistedNoteId",
    "pdfSignatures",
    "seenCallToActions",
    "rightPaneSelectedTab"
]);

/** Whether each user has a value of their own for the option. */
export function isPreference(name: string) {
    return (PREFERENCE_OPTIONS as Set<string>).has(name)
        || isPluginOptionName(name)
        || hasPreferencePattern(name);
}

export function isPersonalState(name: string) {
    return (PERSONAL_STATE_OPTIONS as Set<string>).has(name);
}

function hasPreferencePattern(name: string) {
    return name.startsWith("keyboardShortcuts")
        || name.endsWith("Collapsed")
        || name.startsWith("hideArchivedNotes");
}

/** @throws ForbiddenError when a member changes an option that only admins can. */
export function ensureCanChange(name: string) {
    if ((SERVER_OPTIONS as Set<string>).has(name) || (WRITE_ONLY_OPTIONS as Set<string>).has(name)) {
        userService.ensureAdminAccess();
    }
}

/**
 * Check if an option can be read by the client (GET responses). The options of plugins never can,
 * whatever their key: only the routes of plugin options read or write them.
 */
export function isReadable(name: string) {
    if (isPluginOptionName(name)) return false;
    // A path on the server.
    if (name === "customDbBackupDir" && !userService.hasAdminAccess()) return false;
    return (PREFERENCE_OPTIONS as Set<string>).has(name)
        || (SERVER_OPTIONS as Set<string>).has(name)
        || (READ_ONLY_OPTIONS as Set<string>).has(name)
        || hasPreferencePattern(name);
}

/** The value of an option as the current user can read it: without the credentials in it for a member. */
export function getReadableValue(name: string, value: string) {
    if (userService.hasAdminAccess()) return value;
    if (name === "syncServerHost" || name === "syncProxy") return stripSyncCredentials(value);
    if (name === "llmProviders") return stripProviderCredentials(value);
    return value;
}

/** Keeps what choosing a model needs. An endpoint can carry a key too, so it is left out. */
function stripProviderCredentials(json: string) {
    try {
        const providers = JSON.parse(json) as LlmProviderSetup[];
        return JSON.stringify(providers.map(({ id, name, provider, kind, selectedModels }) =>
            ({ id, name, provider, kind, apiKey: "", selectedModels })));
    } catch {
        return "[]";
    }
}

/** Removes any `user:password@` from a sync address, so it can be shown in the UI. */
export function stripSyncCredentials(host: string) {
    return host.replace(/^((?:[a-z][a-z\d+.-]*:)?\/\/)?[^/?#]*@/i, "$1");
}

/** Check if an option can be written by the client (PUT requests). */
export function isAllowed(name: string) {
    return (isReadable(name) && !(READ_ONLY_OPTIONS as Set<string>).has(name))
        || (WRITE_ONLY_OPTIONS as Set<string>).has(name);
}
