import type { Request } from "../../http_interface";

import becca from "../../becca/becca.js";
import * as cls from "../../services/context.js";
import dateNoteService from "../../services/date_notes.js";
import specialNotesService, { type LauncherType } from "../../services/special_notes.js";
import { getSql } from "../../services/sql/index.js";
import userService from "../../services/user_service.js";

function getInboxNote(req: Request<{ date: string }>) {
    return specialNotesService.getInboxNote(req.params.date);
}

function getInboxTarget() {
    return specialNotesService.getInboxTarget();
}

function getDayNote(req: Request<{ date: string }>) {
    const calendarRootId = req.query.calendarRootId;
    const calendarRoot = typeof calendarRootId === "string" ? becca.getNoteOrThrow(calendarRootId) : null;
    return dateNoteService.getDayNote(req.params.date, calendarRoot);
}

function getWeekFirstDayNote(req: Request<{ date: string }>) {
    return dateNoteService.getWeekFirstDayNote(req.params.date);
}

function getWeekNote(req: Request<{ week: string }>) {
    return dateNoteService.getWeekNote(req.params.week);
}

function getMonthNote(req: Request<{ month: string }>) {
    return dateNoteService.getMonthNote(req.params.month);
}

function getQuarterNote(req: Request<{ quarter: string }>) {
    return dateNoteService.getQuarterNote(req.params.quarter);
}

function getYearNote(req: Request<{ year: string }>) {
    return dateNoteService.getYearNote(req.params.year);
}

/** Lists the day notes of a month in the given calendar, or in the journal that a day opens from. */
function getDayNotesForMonth(req: Request) {
    const month = req.params.month;
    const calendarRootId = req.query.calendarRoot
        ? String(req.query.calendarRoot)
        : dateNoteService.findRootCalendarNote()?.noteId;
    if (!calendarRootId) {
        return {};
    }

    const query = `\
        SELECT
            attr.value AS date,
            notes.noteId
        FROM notes
        JOIN attributes attr USING(noteId)
        WHERE notes.isDeleted = 0
            AND attr.isDeleted = 0
            AND attr.type = 'label'
            AND attr.name = 'dateNote'
            AND attr.value LIKE ? || '%'`;

    const result: Record<string, string> = {};
    for (const { date, noteId } of getSql().getRows<{ date: string; noteId: string }>(query, [ month ])) {
        if (becca.getNote(noteId)?.hasAncestor(calendarRootId)) {
            result[date] = noteId;
        }
    }

    return result;
}

function getJournalWeeks() {
    return dateNoteService.getJournalWeeks();
}

async function saveSqlConsole(req: Request) {
    userService.ensureAdminAccess();
    return await specialNotesService.saveSqlConsole(req.body.sqlConsoleNoteId);
}

function createSqlConsole() {
    userService.ensureAdminAccess();
    return specialNotesService.createSqlConsole();
}

function saveSearchNote(req: Request) {
    return specialNotesService.saveSearchNote(req.body.searchNoteId);
}

function createSearchNote(req: Request) {
    const hoistedNote = getHoistedNote();
    const searchString = req.body.searchString || "";
    const ancestorNoteId = req.body.ancestorNoteId || hoistedNote?.noteId;

    return specialNotesService.createSearchNote(searchString, ancestorNoteId);
}

/** Opens the one search note of links with `req.body.searchString`, searched under the hoisted note. */
function openLinkSearchNote(req: Request) {
    const searchString = req.body.searchString || "";
    return specialNotesService.openLinkSearchNote(searchString, getHoistedNote()?.noteId);
}

function getHoistedNote() {
    return becca.getNote(cls.getHoistedNoteId());
}

function createLauncher(req: Request<{ parentNoteId: string, launcherType: string }>) {
    return specialNotesService.createLauncher({
        parentNoteId: req.params.parentNoteId,
        // TODO: Validate the parameter
        launcherType: req.params.launcherType as LauncherType
    });
}

function resetLauncher(req: Request<{ noteId: string }>) {
    return specialNotesService.resetLauncher(req.params.noteId);
}

function createOrUpdateScriptLauncherFromApi(req: Request) {
    return specialNotesService.createOrUpdateScriptLauncherFromApi(req.body);
}

function createLlmChat() {
    return specialNotesService.createLlmChat();
}

function getMostRecentLlmChat() {
    const chat = specialNotesService.getMostRecentLlmChat();
    // Return null explicitly if no chat found (not undefined)
    return chat || null;
}

function getRecentLlmChats(req: Request) {
    const limit = parseInt(req.query.limit as string) || 10;
    return specialNotesService.getRecentLlmChats(limit);
}

function saveLlmChat(req: Request<{ llmChatNoteId: string }>) {
    return specialNotesService.saveLlmChat(req.body?.llmChatNoteId);
}

export default {
    getInboxNote,
    getInboxTarget,
    getDayNote,
    getWeekFirstDayNote,
    getWeekNote,
    getMonthNote,
    getQuarterNote,
    getYearNote,
    getDayNotesForMonth,
    getJournalWeeks,
    createSqlConsole,
    saveSqlConsole,
    createSearchNote,
    openLinkSearchNote,
    saveSearchNote,
    createLauncher,
    resetLauncher,
    createOrUpdateScriptLauncherFromApi,
    createLlmChat,
    getMostRecentLlmChat,
    getRecentLlmChats,
    saveLlmChat
};
