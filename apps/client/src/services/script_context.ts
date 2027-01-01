import type { ScriptTranslationFiles } from "@triliumnext/commons/src/lib/script_translations.js";

import type { Entity, ScriptApiParams } from "./frontend_script_api.js";
import utils from "./utils.js";
import froca from "./froca.js";
import { ensurePrintLocale } from "./i18n.js";

/**
 * @param params what a run of a frontend notification channel adds to the API of the start note.
 */
async function ScriptContext(
    startNoteId: string, allNoteIds: string[], originEntity: Entity | null = null,
    $container: JQuery<HTMLElement> | null = null, params?: ScriptApiParams,
    translations: ScriptTranslationFiles = {}
) {
    const modules: Record<string, { exports: unknown }> = {};

    await froca.initializedPromise;
    await ensurePrintLocale();

    const startNote = await froca.getNote(startNoteId);
    const allNotes = await froca.getNotes(allNoteIds);

    if (!startNote) {
        throw new Error(`Could not find start note ${startNoteId}.`);
    }

    const FrontendScriptApi = (await import("./frontend_script_api.js")).default;

    return {
        modules: modules,
        notes: utils.toObject(allNotes, (note) => [note.noteId, note]),
        apis: utils.toObject(allNotes, (note) => [note.noteId, new FrontendScriptApi(
            startNote, note, originEntity, $container,
            note.noteId === startNoteId ? params : undefined, translations[note.noteId]
        )]),
        require: (moduleNoteIds: string) => {
            return (moduleName: string) => {
                const candidates = allNotes.filter((note) => moduleNoteIds.includes(note.noteId));
                const note = candidates.find((c) => c.title === moduleName);

                if (!note) {
                    throw new Error(`Could not find module note ${moduleName}`);
                }

                return modules[note.noteId].exports;
            };
        }
    };
}

export default ScriptContext;
