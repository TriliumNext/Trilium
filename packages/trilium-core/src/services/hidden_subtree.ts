import {
    getPersonalLaunchBarNoteId, HIDDEN_USERS_NOTE_ID, type HiddenSubtreeItem, isPersonalLaunchBarNoteId,
    LAUNCH_BAR_ROOT_NOTE_IDS, RESOURCES_NOTE_ID, USER_HIDDEN_NOTE_ID_PREFIX
} from "@triliumnext/commons";
import { t } from "i18next";

import becca from "../becca/becca.js";
import BAttribute from "../becca/entities/battribute.js";
import BBranch from "../becca/entities/bbranch.js";
import BNote from "../becca/entities/bnote.js";
import { runAsSystem } from "./context.js";
import buildLaunchBarConfig from "./hidden_subtree_launcherbar.js";
import buildHiddenSubtreeTemplates from "./hidden_subtree_templates.js";
import migrationService from "./migration.js";
import noteService from "./notes.js";
import { getLog } from "./log.js";
import { getSql } from "./sql/index.js";
import { seedDefaultTaskStates } from "./task_states.js";
import { getUserHiddenNoteId, isReplacedByPersonalNotes } from "./user_homes.js";

export const LBTPL_ROOT = "_lbTplRoot";
export const LBTPL_BASE = "_lbTplBase";
export const LBTPL_HEADER = "_lbTplHeader";
export const LBTPL_NOTE_LAUNCHER = "_lbTplLauncherNote";
export const LBTPL_WIDGET = "_lbTplLauncherWidget";
export const LBTPL_COMMAND = "_lbTplLauncherCommand";
export const LBTPL_SCRIPT = "_lbTplLauncherScript";
export const LBTPL_SPACER = "_lbTplSpacer";
export const LBTPL_CUSTOM_WIDGET = "_lbTplCustomWidget";

/** The English title that `_share` had before sharing was renamed to publishing. */
const OLD_SHARE_ROOT_TITLE = "Shared Notes";

/*
 * Hidden subtree is generated as a "predictable structure" which means that it avoids generating random IDs to always
 * produce the same structure. This is needed because it is run on multiple instances in the sync cluster which might produce
 * duplicate subtrees. This way, all instances will generate the same structure with the same IDs.
 */

let hiddenSubtreeDefinition: HiddenSubtreeItem;

function buildHiddenSubtreeDefinition(): HiddenSubtreeItem {
    const launchbarConfig = buildLaunchBarConfig();

    return {
        id: "_hidden",
        title: t("hidden-subtree.root-title"),
        type: "doc",
        icon: "bx bx-hide",
        // we want to keep the hidden subtree always last, otherwise there will be problems with e.g., keyboard navigation
        // over tree when it's in the middle
        notePosition: 999_999_999,
        enforceAttributes: true,
        attributes: [
            { type: "label", name: "docName", value: "hidden" }
        ],
        children: [
            {
                id: "_search",
                title: t("hidden-subtree.search-history-title"),
                type: "doc"
            },
            {
                id: "_globalNoteMap",
                title: t("hidden-subtree.note-map-title"),
                type: "noteMap",
                attributes: [
                    { type: "label", name: "mapRootNoteId", value: "hoisted" },
                    { type: "label", name: "keepCurrentHoisting" }
                ]
            },
            {
                id: "_sqlConsole",
                title: t("hidden-subtree.sql-console-history-title"),
                type: "doc",
                icon: "bx-data"
            },
            {
                id: "_llmChat",
                title: t("hidden-subtree.llm-chat-history-title"),
                type: "book",
                attributes: [
                    { type: "label", name: "viewType", value: "grid" }
                ],
                icon: "bx-message-square-dots"
            },
            {
                id: "_share",
                title: t("hidden-subtree.shared-notes-title"),
                type: "doc",
                attributes: [{ type: "label", name: "docName", value: "share" }]
            },
            {
                id: "_bulkAction",
                title: t("hidden-subtree.bulk-action-title"),
                type: "doc"
            },
            {
                id: "_taskStates",
                title: t("hidden-subtree.task-states-title"),
                type: "doc",
                icon: "bx-list-check",
                isExpanded: true,
                attributes: [
                    { type: "label", name: "child:label:stateId", value: `promoted,single,text,alias=${t("hidden-subtree.task-state-attr-state-id")}` },
                    { type: "label", name: "child:label:markdownSymbol", value: `promoted,single,text,alias=${t("hidden-subtree.task-state-attr-markdown-symbol")}` },
                    { type: "label", name: "child:label:isCompleted", value: `promoted,single,boolean,alias=${t("hidden-subtree.task-state-attr-is-completed")}` },
                    { type: "label", name: "child:label:color", value: `promoted,single,color,alias=${t("hidden-subtree.task-state-attr-color")}` },
                    { type: "label", name: "child:label:isHidden", value: `promoted,single,boolean,alias=${t("hidden-subtree.task-state-attr-is-hidden")}` },
                    // Documentation page for this container. The anchor states use
                    // `system_state`, custom states use `task_state` (see createTaskStateNote).
                    { type: "label", name: "docName", value: "task_states" }
                ],
                // Non-customizable anchor states — recreated if missing; they only
                // determine where `none`/`done` sit in the toolbar/cycling order.
                children: [
                    {
                        id: "_taskStateNone",
                        title: t("hidden-subtree.task-state-none"),
                        type: "doc",
                        icon: "bx-checkbox",
                        attributes: [
                            { type: "label", name: "hidePromotedAttributes" },
                            { type: "label", name: "docName", value: "system_state" }
                        ]
                    },
                    {
                        id: "_taskStateDone",
                        title: t("hidden-subtree.task-state-done"),
                        type: "doc",
                        icon: "bx-check",
                        attributes: [
                            { type: "label", name: "hidePromotedAttributes" },
                            { type: "label", name: "color", value: "#4de64d" },
                            { type: "label", name: "docName", value: "system_state" }
                        ]
                    }
                ]
            },
            {
                id: "_spaceUsage",
                title: t("hidden-subtree.space-usage-title"),
                type: "contentWidget",
                icon: "bx-pie-chart-alt-2",
                attributes: [
                    { type: "label", name: "keepCurrentHoisting" },
                    { type: "label", name: "fullContentWidth" }
                ]
            },
            {
                id: "_reminderList",
                title: t("hidden-subtree.reminder-list-title"),
                type: "contentWidget",
                icon: "bx-alarm-exclamation",
                attributes: [
                    { type: "label", name: "keepCurrentHoisting" }
                ]
            },
            {
                id: "_backendLog",
                title: t("hidden-subtree.backend-log-title"),
                type: "contentWidget",
                icon: "bx-terminal",
                attributes: [
                    { type: "label", name: "keepCurrentHoisting" },
                    { type: "label", name: "fullContentWidth" }
                ]
            },
            {
                id: "_customDictionary",
                title: t("hidden-subtree.custom-dictionary-title"),
                type: "code",
                icon: "bx-book"
            },
            {
                // The files of built-in features, such as the custom notification sound, which
                // the feature creates at its first upload.
                id: RESOURCES_NOTE_ID,
                title: t("hidden-subtree.resources-folder-title"),
                type: "book",
                icon: "bx-folder"
            },
            {
                id: "_plugins",
                title: t("hidden-subtree.plugins-title"),
                type: "book",
                icon: "bx-extension"
            },
            {
                // place for user scripts hidden stuff (scripts should not create notes directly under hidden root)
                id: "_userHidden",
                title: t("hidden-subtree.user-hidden-title"),
                type: "doc",
                attributes: [{ type: "label", name: "docName", value: "user_hidden" }]
            },
            {
                id: LBTPL_ROOT,
                title: t("hidden-subtree.launch-bar-templates-title"),
                type: "doc",
                children: [
                    {
                        id: LBTPL_BASE,
                        title: t("hidden-subtree.base-abstract-launcher-title"),
                        type: "doc"
                    },
                    {
                        id: LBTPL_COMMAND,
                        title: t("hidden-subtree.command-launcher-title"),
                        type: "doc",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_BASE },
                            { type: "label", name: "launcherType", value: "command" },
                            { type: "label", name: "docName", value: "launchbar_command_launcher" }
                        ]
                    },
                    {
                        id: LBTPL_NOTE_LAUNCHER,
                        title: t("hidden-subtree.note-launcher-title"),
                        type: "doc",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_BASE },
                            { type: "label", name: "launcherType", value: "note" },
                            { type: "label", name: "relation:target", value: "promoted" },
                            { type: "label", name: "relation:hoistedNote", value: "promoted" },
                            { type: "label", name: "label:keyboardShortcut", value: "promoted,text" },
                            { type: "label", name: "docName", value: "launchbar_note_launcher" }
                        ]
                    },
                    {
                        id: LBTPL_SCRIPT,
                        title: t("hidden-subtree.script-launcher-title"),
                        type: "doc",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_BASE },
                            { type: "label", name: "launcherType", value: "script" },
                            { type: "label", name: "relation:script", value: "promoted" },
                            { type: "label", name: "label:keyboardShortcut", value: "promoted,text" },
                            { type: "label", name: "docName", value: "launchbar_script_launcher" }
                        ]
                    },
                    {
                        id: LBTPL_WIDGET,
                        title: t("hidden-subtree.built-in-widget-title"),
                        type: "doc",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_BASE },
                            { type: "label", name: "launcherType", value: "builtinWidget" }
                        ]
                    },
                    {
                        id: LBTPL_SPACER,
                        title: t("hidden-subtree.spacer-title"),
                        type: "doc",
                        icon: "bx-move-vertical",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_WIDGET },
                            { type: "label", name: "builtinWidget", value: "spacer" },
                            { type: "label", name: "label:baseSize", value: "promoted,number" },
                            { type: "label", name: "label:growthFactor", value: "promoted,number" },
                            { type: "label", name: "docName", value: "launchbar_spacer" }
                        ]
                    },
                    {
                        id: LBTPL_CUSTOM_WIDGET,
                        title: t("hidden-subtree.custom-widget-title"),
                        type: "doc",
                        attributes: [
                            { type: "relation", name: "template", value: LBTPL_BASE },
                            { type: "label", name: "launcherType", value: "customWidget" },
                            { type: "label", name: "relation:widget", value: "promoted" },
                            { type: "label", name: "docName", value: "launchbar_widget_launcher" }
                        ]
                    }
                ]
            },
            {
                id: "_lbRoot",
                title: t("hidden-subtree.launch-bar-title"),
                type: "doc",
                icon: "bx-sidebar",
                isExpanded: true,
                attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                children: [
                    {
                        id: "_lbAvailableLaunchers",
                        title: t("hidden-subtree.available-launchers-title"),
                        type: "doc",
                        icon: "bx-hide",
                        isExpanded: true,
                        attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                        children: launchbarConfig.desktopAvailableLaunchers
                    },
                    {
                        id: "_lbVisibleLaunchers",
                        title: t("hidden-subtree.visible-launchers-title"),
                        type: "doc",
                        icon: "bx-show",
                        isExpanded: true,
                        attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                        children: launchbarConfig.desktopVisibleLaunchers
                    }
                ]
            },
            {
                id: "_lbMobileRoot",
                title: "Mobile Launch Bar",
                type: "doc",
                icon: "bx-mobile",
                isExpanded: true,
                attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                children: [
                    {
                        id: "_lbMobileAvailableLaunchers",
                        title: t("hidden-subtree.available-launchers-title"),
                        type: "doc",
                        icon: "bx-hide",
                        isExpanded: true,
                        attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                        children: launchbarConfig.mobileAvailableLaunchers
                    },
                    {
                        id: "_lbMobileVisibleLaunchers",
                        title: t("hidden-subtree.visible-launchers-title"),
                        type: "doc",
                        icon: "bx-show",
                        isExpanded: true,
                        attributes: [{ type: "label", name: "docName", value: "launchbar_intro" }],
                        children: launchbarConfig.mobileVisibleLaunchers
                    }
                ]
            },
            {
                id: "_options",
                title: t("hidden-subtree.options-title"),
                type: "book",
                icon: "bx-cog",
                enforceChildOrder: true,
                children: [
                    // The order below is the order the pages are listed in, held to on every
                    // database rather than only on one being set up: `enforceChildOrder` above
                    // gives each page the position its place here implies, so one moved since is
                    // put back at the next start. Reordering them is therefore this list alone.
                    // A page since withdrawn is left standing beside the one that replaced it.
                    //
                    // `#adminOnly` marks a page on which a member can change nothing. On a server
                    // the client lists these last, under the heading "Administration".

                    // Personalization
                    { id: "_optionsAppearance", title: t("hidden-subtree.appearance-title"), type: "contentWidget", icon: "bx-layout" },
                    { id: "_optionsLocalization", title: t("hidden-subtree.localization"), type: "contentWidget", icon: "bx-world" },
                    { id: "_optionsShortcuts", title: t("hidden-subtree.shortcuts-title"), type: "contentWidget", icon: "bxs-keyboard" },
                    { id: "_optionsDesktop", title: t("hidden-subtree.desktop-title"), type: "contentWidget", icon: "bx-desktop", attributes: [{ type: "label", name: "electronOnly" }] },
                    
                    // Content & editing
                    { id: "_optionsTextNotes", title: t("hidden-subtree.text-notes"), type: "contentWidget", icon: "bx-text" },
                    { id: "_optionsCodeNotes", title: t("hidden-subtree.code-notes-title"), type: "contentWidget", icon: "bx-code" },
                    { id: "_optionsHandwriting", title: t("hidden-subtree.handwriting-title"), type: "contentWidget", icon: "bx-pen" },
                    { id: "_optionsImages", title: "Images", type: "contentWidget", enforceDeleted: true },
                    { id: "_optionsMedia", title: t("hidden-subtree.images-title"), type: "contentWidget", icon: "bx-image", attributes: [{ type: "label", name: "adminOnly" }] },
                    { id: "_optionsContentManager", title: t("hidden-subtree.content-manager-title"), type: "contentWidget", icon: "bx-package" },
                    { id: "_optionsSpellcheck", title: t("hidden-subtree.spellcheck-title"), type: "contentWidget", icon: "bx-check-double", attributes: [{ type: "label", name: "electronOnly" }] },
                    { id: "_optionsTranscription", title: t("hidden-subtree.transcription-title"), type: "contentWidget", icon: "bx-microphone", attributes: [{ type: "label", name: "electronOnly" }, { type: "label", name: "beta" }] },
                    
                    // Integrations
                    { id: "_optionsAi", title: "AI Chat", type: "contentWidget", enforceDeleted: true },
                    { id: "_optionsLlm", title: t("hidden-subtree.llm-title"), type: "contentWidget", icon: "bx-bot", attributes: [{ type: "label", name: "adminOnly" }] },
                    {
                        id: "_optionsNotifications", title: t("hidden-subtree.notifications-title"),
                        type: "contentWidget", icon: "bx-bell"
                    },

                    // Infrastructure, security
                    { id: "_optionsSync", title: t("hidden-subtree.sync-title"), type: "contentWidget", icon: "bx-wifi", attributes: [{ type: "label", name: "adminOnly" }] },
                    // ETAPI answers a token that another program sends over HTTP, which the
                    // standalone build cannot receive.
                    { id: "_optionsEtapi", title: t("hidden-subtree.etapi-title"), type: "contentWidget", icon: "bx-extension", attributes: [{ type: "label", name: "notInStandalone" }] },
                    { id: "_optionsBackup", title: t("hidden-subtree.backup-title"), type: "contentWidget", icon: "bx-data", attributes: [{ type: "label", name: "adminOnly" }] },
                    { id: "_optionsDatabase", title: t("hidden-subtree.database-title"), type: "contentWidget", icon: "bx-hdd", attributes: [{ type: "label", name: "adminOnly" }] },
                    { id: "_optionsResources", title: t("hidden-subtree.resources-title"), type: "contentWidget", icon: "bx-download", attributes: [{ type: "label", name: "adminOnly" }, { type: "label", name: "notInStandalone" }] },
                    { id: "_optionsSecurity", title: t("hidden-subtree.security-title"), type: "contentWidget", icon: "bx-shield", attributes: [{ type: "label", name: "adminOnly" }] },
                    { id: "_optionsMFA", title: t("hidden-subtree.multi-factor-authentication-title"), type: "contentWidget", enforceDeleted: true },
                    // `enforceAttributes` removes the `#notInStandalone` label that earlier versions wrote.
                    { id: "_optionsPassword", title: t("hidden-subtree.password-title"), type: "contentWidget", icon: "bx-lock", enforceAttributes: true, attributes: [{ type: "label", name: "adminOnly" }] },
                    
                    // Miscellaneous
                    { id: "_optionsOther", title: t("hidden-subtree.other"), type: "contentWidget", icon: "bx-dots-horizontal" },
                    { id: "_optionsAdvanced", title: t("hidden-subtree.advanced-title"), type: "contentWidget", attributes: [{ type: "label", name: "adminOnly" }] },

                    // Users
                    { id: "_optionsUsers", title: t("hidden-subtree.users-title"), type: "contentWidget", icon: "bx-group", attributes: [{ type: "label", name: "serverOnly" }, { type: "label", name: "notInStandalone" }, { type: "label", name: "adminOnly" }] }
                ]
            },
            buildHiddenSubtreeTemplates()
        ]
    };
}

interface CheckHiddenExtraOpts {
    restoreNames?: boolean;
    /** The owner of the notes created. Without it, they belong to whoever the scope acts for. */
    ownerId?: string;
}

function checkHiddenSubtree(force = false, extraOpts: CheckHiddenExtraOpts = {}) {
    if (!force && !migrationService.isDbUpToDate()) {
        // on-delete hook might get triggered during some future migration and cause havoc
        getLog().info("Will not check hidden subtree until migration is finished.");
        return;
    }

    if (!hiddenSubtreeDefinition || force) {
        hiddenSubtreeDefinition = buildHiddenSubtreeDefinition();
    }

    getSql().transactional(() => {
        const taskStatesExisted = !!becca.notes["_taskStates"];

        checkHiddenSubtreeRecursively("root", hiddenSubtreeDefinition, extraOpts);

        // Seed the default task states only the first time the container is created,
        // so that later user deletions stick instead of being recreated on startup.
        if (!taskStatesExisted) {
            seedDefaultTaskStates();
        }

        for (const { noteId } of becca.getNote(HIDDEN_USERS_NOTE_ID)?.getChildNotes() ?? []) {
            if (noteId.startsWith(USER_HIDDEN_NOTE_ID_PREFIX)) {
                checkUserLaunchBar(noteId.slice(USER_HIDDEN_NOTE_ID_PREFIX.length), extraOpts);
            }
        }
    });
}

/**
 * Creates what is missing from the user's own launch bar, in the default layout. Launchers that the
 * user moved stay where they are.
 */
function checkUserLaunchBar(userId: string, extraOpts: CheckHiddenExtraOpts = {}) {
    hiddenSubtreeDefinition ??= buildHiddenSubtreeDefinition();

    /* v8 ignore next -- the definition of `_hidden` always has children */
    for (const item of hiddenSubtreeDefinition.children ?? []) {
        if (LAUNCH_BAR_ROOT_NOTE_IDS.includes(item.id)) {
            // The user does not see every launcher that the check finds or creates.
            runAsSystem(() => checkHiddenSubtreeRecursively(
                getUserHiddenNoteId(userId), toPersonalLaunchBarItem(item, userId), { ...extraOpts, ownerId: userId }));
        }
    }
}

function toPersonalLaunchBarItem(item: HiddenSubtreeItem, userId: string): HiddenSubtreeItem {
    return {
        ...item,
        id: getPersonalLaunchBarNoteId(item.id, userId),
        children: item.children?.map((child) => toPersonalLaunchBarItem(child, userId))
    };
}

/**
 * Get all expected parent IDs for a given note ID from the hidden subtree definition
 */
function getExpectedParentIds(noteId: string, subtree: HiddenSubtreeItem): string[] {
    const expectedParents: string[] = [];

    function traverse(item: HiddenSubtreeItem, parentId: string) {
        if (item.id === noteId) {
            expectedParents.push(parentId);
        }

        for (const child of item.children ?? []) {
            traverse(child, item.id);
        }
    }

    traverse(subtree, "root");

    return expectedParents;
}

/**
 * Check if a note ID is within the hidden subtree structure
 */
function isWithinHiddenSubtree(noteId: string): boolean {
    // Consider a note to be within hidden subtree if it starts with underscore
    // This is the convention used for hidden subtree notes
    return noteId.startsWith("_") || noteId === "root";
}

function checkHiddenSubtreeRecursively(
    parentNoteId: string, item: HiddenSubtreeItem, extraOpts: CheckHiddenExtraOpts = {},
    /** Where the parent's own ordering puts this item, for a parent that holds its children in order. */
    orderedPosition?: number
) {
    if (!item.id || !item.type || !item.title) {
        throw new Error(`Item does not contain mandatory properties: ${JSON.stringify(item)}`);
    }

    if (item.id.charAt(0) !== "_" && !isPersonalLaunchBarNoteId(item.id)) {
        throw new Error(`ID has to start with underscore, given '${item.id}'`);
    }

    let note = becca.notes[item.id] as BNote | undefined;
    let branch: BBranch | undefined;
    const log = getLog();

    if (item.enforceDeleted) {
        note?.deleteNote();
        return;
    }

    if (!note && isReplacedByPersonalNotes(item.id)) {
        return;
    }

    if (!note) {
        // Missing item, add it.
        ({ note, branch } = noteService.createNewNote({
            noteId: item.id,
            title: item.title,
            type: item.type,
            mime: item.mime,
            parentNoteId,
            ownerId: extraOpts.ownerId,
            content: item.content ?? "",
            ignoreForbiddenParents: true
        }));
    } else {
        // Existing item, check if it's in the right state.
        branch = note.getParentBranches().find((branch) => branch.parentNoteId === parentNoteId);

        if (item.content && !note.isContentAvailable()) {
            // The note was protected by the user. Without a protected session the content can neither be
            // read (getContent() returns "") nor written — attempting to write would throw and take down
            // the whole hidden subtree check (see #10549), so leave the content alone.
            log.info(`Skipping content update of ${item.id} since it is protected and no protected session is available.`);
        } else if (item.content) {
            try {
                if (note.getContent() !== item.content) {
                    log.info(`Updating content of ${item.id}.`);
                    note.setContent(item.content);
                }
            } catch (e) {
                // Unreadable content of a single built-in note (e.g. a missing blob row in a damaged
                // database) must not abort — and thereby roll back — the entire hidden subtree check.
                log.error(`Failed to update content of ${item.id}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
            }
        }

        if (item.enforceBranches) {
            // Clean up any branches that shouldn't exist according to the meta definition
            // For hidden subtree notes, we want to ensure they only exist in their designated locations

            // If the note exists but doesn't have a branch in the expected parent,
            // create the missing branch to ensure it's in the correct location
            if (!branch) {
                log.info(`Creating missing branch for note ${item.id} under parent ${parentNoteId}.`);
                branch = new BBranch({
                    noteId: item.id,
                    parentNoteId,
                    notePosition: item.notePosition !== undefined ? item.notePosition : undefined,
                    isExpanded: item.isExpanded !== undefined ? item.isExpanded : false
                }).save();
            }

            // Remove any branches that are not in the expected parent.
            const expectedParents = getExpectedParentIds(item.id, hiddenSubtreeDefinition);
            const currentBranches = note.getParentBranches();

            for (const currentBranch of currentBranches) {
                // Only delete branches that are not in the expected locations
                // and are within the hidden subtree structure (avoid touching user-created clones)
                if (!expectedParents.includes(currentBranch.parentNoteId) &&
                    isWithinHiddenSubtree(currentBranch.parentNoteId)) {
                    log.info(`Removing unexpected branch for note '${item.id}' from parent '${currentBranch.parentNoteId}'`);
                    currentBranch.markAsDeleted();
                }
            }
        }
    }

    const attrs = [...(item.attributes || [])];

    if (item.icon) {
        attrs.push({ type: "label", name: "iconClass", value: `bx ${item.icon}` });
    }

    if (item.type === "launcher") {
        if (item.command) {
            attrs.push({ type: "relation", name: "template", value: LBTPL_COMMAND });
            attrs.push({ type: "label", name: "command", value: item.command });
        } else if (item.builtinWidget) {
            if (item.builtinWidget === "spacer") {
                attrs.push({ type: "relation", name: "template", value: LBTPL_SPACER });
                attrs.push({ type: "label", name: "baseSize", value: item.baseSize });
                attrs.push({ type: "label", name: "growthFactor", value: item.growthFactor });
            } else {
                attrs.push({ type: "relation", name: "template", value: LBTPL_WIDGET });
            }

            attrs.push({ type: "label", name: "builtinWidget", value: item.builtinWidget });
        } else if (item.targetNoteId) {
            attrs.push({ type: "relation", name: "template", value: LBTPL_NOTE_LAUNCHER });
            attrs.push({ type: "relation", name: "target", value: item.targetNoteId });
        } else {
            throw new Error(`No action defined for launcher ${JSON.stringify(item)}`);
        }
    }

    const shouldRestoreNames = extraOpts.restoreNames || item.id.startsWith("_lb") || isPersonalLaunchBarNoteId(item.id) || item.id.startsWith("_template");
    const hasOldTitle = item.id === "_share" && note.title === OLD_SHARE_ROOT_TITLE;
    if ((shouldRestoreNames || hasOldTitle) && note.title !== item.title) {
        note.title = item.title;
        note.save();
    }

    if (note.type !== item.type) {
        // enforce a correct note type
        note.type = item.type;
        note.save();
    }

    if (item.mime && note.mime !== item.mime) {
        // enforce a correct MIME type
        note.mime = item.mime;
        note.save();
    }

    if (branch) {
        // in case of launchers the branch ID is not preserved and should not be relied upon - launchers which move between
        // visible and available will change branch since the branch's parent-child relationship is immutable
        // What the definition asks for: the item's own position, or the one its place in an ordered
        // parent implies. Written only where it differs, so a database already in order is untouched.
        const wantedPosition = item.notePosition ?? orderedPosition;
        if (wantedPosition !== undefined && branch.notePosition !== wantedPosition) {
            branch.notePosition = wantedPosition;
            branch.save();
        }

        if (item.isExpanded !== undefined && branch.isExpanded !== item.isExpanded) {
            branch.isExpanded = item.isExpanded;
            branch.save();
        }
    }

    // Enforce attribute structure if needed.
    if (item.enforceAttributes) {
        for (const attribute of note.getAttributes()) {
            // Remove unwanted attributes.
            const attrDef = attrs.find(a => a.name === attribute.name);
            if (!attrDef) {
                console.log(`Removing unwanted attribute ${attribute.name} where expected attrs are ${attrs.map(a => a.name).join(", ")}`);
                attribute.markAsDeleted();
                continue;
            }

            // Ensure value is consistent. Normalize the expected value the same way it is written
            // below (`attrDef.value ?? ""`): many definitions omit `value` (undefined) while the
            // stored attribute holds "". Comparing the raw `attrDef.value` made `"" !== undefined`
            // always true, so every value-less attribute was re-saved on each run — and save()
            // unconditionally emits a sync entity change, churning all open editors.
            if (attribute.value !== (attrDef.value ?? "") || attribute.type !== attrDef.type) {
                attribute.type = attrDef.type;
                attribute.value = attrDef.value ?? "";
                attribute.save();
            }
        }
    }

    for (const attr of attrs) {
        const attrId = `${note.noteId}_${attr.type.charAt(0)}${attr.name}`;

        const existingAttribute = note.getAttributes().find((attr) => attr.attributeId === attrId);

        if (!existingAttribute) {
            new BAttribute({
                attributeId: attrId,
                noteId: note.noteId,
                type: attr.type,
                name: attr.name,
                value: attr.value,
                isInheritable: attr.isInheritable
            }).save();
        } else if (attr.name === "docName") {
            const value = attr.value ?? "";
            if (existingAttribute.value !== value) {
                log.info(`Updating attribute ${attrId} from "${existingAttribute.value}" to "${value}"`);
                existingAttribute.value = value;
                existingAttribute.save();
            }
        }
    }

    for (const [ index, child ] of (item.children ?? []).entries()) {
        // Ten apart, as Trilium spaces positions, so there is room to drop something between two.
        const position = item.enforceChildOrder ? (index + 1) * 10 : undefined;
        checkHiddenSubtreeRecursively(item.id, child, extraOpts, position);
    }
}

export default {
    checkHiddenSubtree,
    checkUserLaunchBar
};
