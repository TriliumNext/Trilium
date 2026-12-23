import type { HiddenSubtreeItem } from "@triliumnext/commons";
import { t } from "i18next";

export default function buildLaunchBarConfig() {
    const sharedLaunchers: Record<string, Omit<HiddenSubtreeItem, "id">> = {
        newNote: {
            title: t("hidden-subtree.new-note-title"),
            type: "launcher",
            command: "createNoteIntoInbox",
            icon: "bx bx-file-blank"
        },
        openToday: {
            title: t("hidden-subtree.open-today-journal-note-title"),
            type: "launcher",
            builtinWidget: "todayInJournal",
            icon: "bx bx-calendar-star"
        },
        backInHistory: {
            title: t("hidden-subtree.go-to-previous-note-title"),
            type: "launcher",
            builtinWidget: "backInHistoryButton",
            icon: "bx bxs-chevron-left",
            attributes: [{ type: "label", name: "docName", value: "launchbar_history_navigation" }]
        },
        forwardInHistory: {
            title: t("hidden-subtree.go-to-next-note-title"),
            type: "launcher",
            builtinWidget: "forwardInHistoryButton",
            icon: "bx bxs-chevron-right",
            attributes: [{ type: "label", name: "docName", value: "launchbar_history_navigation" }]
        },
        calendar: {
            title: t("hidden-subtree.calendar-title"),
            type: "launcher",
            builtinWidget: "calendar",
            icon: "bx bx-calendar"
        },
        recentChanges: {
            title: t("hidden-subtree.recent-changes-title"),
            type: "launcher",
            command: "showRecentChanges",
            icon: "bx bx-history"
        },
        deletedNotes: {
            title: t("hidden-subtree.deleted-notes-title"),
            type: "launcher",
            command: "showDeletedNotes",
            icon: "bx bx-trash-alt"
        },
        reminders: {
            title: t("hidden-subtree.reminder-list-title"),
            type: "launcher",
            command: "showReminderList",
            icon: "bx bx-alarm-exclamation"
        },
        searchNotes: {
            title: t("hidden-subtree.search-notes-title"),
            type: "launcher",
            command: "searchNotes",
            icon: "bx bx-search",
        },
        bookmarks: {
            title: t("hidden-subtree.bookmarks-title"),
            type: "launcher",
            builtinWidget: "bookmarks",
            icon: "bx bx-bookmark"
        },
        syncStatus: {
            title: t("hidden-subtree.sync-status-title"),
            type: "launcher",
            builtinWidget: "syncStatus",
            icon: "bx bx-wifi"
        },
    };

    const desktopAvailableLaunchers: HiddenSubtreeItem[] = [
        { id: "_lbBackInHistory", ...sharedLaunchers.backInHistory },
        { id: "_lbForwardInHistory", ...sharedLaunchers.forwardInHistory },
        {
            id: "_commandPalette",
            title: t("hidden-subtree.command-palette"),
            type: "launcher",
            command: "commandPalette",
            icon: "bx bx-chevron-right-square"
        },
        {
            id: "_lbBackendLog",
            title: t("hidden-subtree.backend-log-title"),
            type: "launcher",
            targetNoteId: "_backendLog",
            icon: "bx bx-receipt"
        },
        {
            id: "_zenMode",
            title: t("hidden-subtree.zen-mode"),
            type: "launcher",
            command: "toggleZenMode",
            icon: "bx bxs-yin-yang"
        },
        {
            id: "_colorSchemeSwitcher",
            title: t("hidden-subtree.color-scheme-switcher-title"),
            type: "launcher",
            builtinWidget: "colorSchemeSwitcher",
            icon: "bx bx-adjust"
        },
        {
            id: "_lbSidebarChat",
            title: t("hidden-subtree.sidebar-chat-title"),
            type: "launcher",
            builtinWidget: "sidebarChat",
            icon: "bx bx-message-square-dots"
        },
        { id: "_lbDeletedNotes", ...sharedLaunchers.deletedNotes },
        { id: "_lbReminders", ...sharedLaunchers.reminders }
    ];

    const desktopVisibleLaunchers: HiddenSubtreeItem[] = [
        {
            id: "_lbNewNote",
            ...sharedLaunchers.newNote
        },
        {
            id: "_lbRecordMeeting",
            title: t("hidden-subtree.record-meeting-title"),
            type: "launcher",
            builtinWidget: "recordMeeting",
            icon: "bx bx-microphone"
        },
        {
            id: "_lbSearch",
            ...sharedLaunchers.searchNotes
        },
        {
            id: "_lbJumpTo",
            title: t("hidden-subtree.jump-to-note-title"),
            type: "launcher",
            command: "jumpToNote",
            icon: "bx bx-send",
            attributes: [{ type: "label", name: "desktopOnly" }]
        },
        {   id: "_lbNoteMap",
            title: t("hidden-subtree.note-map-title"),
            type: "launcher",
            targetNoteId: "_globalNoteMap",
            icon: "bx bxs-network-chart"
        },
        {
            id: "_lbLlmChat",
            title: t("hidden-subtree.llm-chat-title"),
            type: "launcher",
            enforceDeleted: true
        },
        {
            id: "_lbCalendar",
            ...sharedLaunchers.calendar
        },
        {
            id: "_lbRecentChanges",
            ...sharedLaunchers.recentChanges
        },
        {
            id: "_lbSpacer1",
            title: t("hidden-subtree.spacer-title"),
            type: "launcher",
            builtinWidget: "spacer",
            baseSize: "50",
            growthFactor: "0"
        },
        { id: "_lbBookmarks", ...sharedLaunchers.bookmarks },
        {
            id: "_lbToday",
            ...sharedLaunchers.openToday
        },
        {
            id: "_lbSpacer2",
            title: t("hidden-subtree.spacer-title"),
            type: "launcher",
            builtinWidget: "spacer",
            baseSize: "0",
            growthFactor: "1"
        },
        {
            id: "_lbQuickSearch",
            title: t("hidden-subtree.quick-search-title"),
            type: "launcher",
            builtinWidget: "quickSearch",
            icon: "bx bx-rectangle",
            attributes: [{ type: "label", name: "docName", value: "launchbar_quick_search" }]
        },
        {
            id: "_lbProtectedSession",
            title: t("hidden-subtree.protected-session-title"),
            type: "launcher", builtinWidget: "protectedSession",
            icon: "bx bx bx-shield-quarter"
        },
        {
            id: "_lbSyncStatus",
            ...sharedLaunchers.syncStatus
        },
        {
            id: "_lbSettings",
            title: t("hidden-subtree.settings-title"),
            type: "launcher",
            command: "showOptions",
            icon: "bx bx-cog"
        }
    ];

    const mobileAvailableLaunchers: HiddenSubtreeItem[] = [
        { id: "_lbMobileNewNote", ...sharedLaunchers.newNote },
        { id: "_lbMobileSearchNotes", ...sharedLaunchers.searchNotes },
        { id: "_lbMobileToday", ...sharedLaunchers.openToday },
        { id: "_lbMobileRecentChanges", ...sharedLaunchers.recentChanges },
        { id: "_lbMobileBookmarks", ...sharedLaunchers.bookmarks },
        { id: "_lbMobileSyncStatus", ...sharedLaunchers.syncStatus },
        { id: "_lbMobileReminders", ...sharedLaunchers.reminders }
    ];

    const mobileVisibleLaunchers: HiddenSubtreeItem[] = [
        { id: "_lbMobileBackInHistory", ...sharedLaunchers.backInHistory },
        { id: "_lbMobileForwardInHistory", ...sharedLaunchers.forwardInHistory },
        {
            id: "_lbMobileJumpTo",
            title: t("hidden-subtree.jump-to-note-title"),
            type: "launcher",
            command: "jumpToNote",
            icon: "bx bx-plus-circle"
        },
        {
            id: "_lbMobileCalendar",
            ...sharedLaunchers.calendar
        },
        {
            id: "_lbMobileTabSwitcher",
            title: t("hidden-subtree.tab-switcher-title"),
            type: "launcher",
            builtinWidget: "mobileTabSwitcher",
            icon: "bx bx-rectangle"
        },
        {
            id: "_lbMobileNotifications",
            title: t("hidden-subtree.notifications-title"),
            type: "launcher",
            builtinWidget: "notifications",
            icon: "bx bx-bell"
        }
    ];

    return {
        desktopAvailableLaunchers,
        desktopVisibleLaunchers,
        mobileAvailableLaunchers,
        mobileVisibleLaunchers
    };
}
