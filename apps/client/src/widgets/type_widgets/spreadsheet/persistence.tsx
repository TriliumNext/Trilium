import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import { SHEET_DRAWING_RESOURCE } from "@triliumnext/commons/src/lib/spreadsheet/workbook_model";
import { CommandType, FUniver, IDisposable, IWorkbookData } from "@univerjs/presets";
import { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

import NoteContext from "../../../components/note_context";
import FNote from "../../../entities/fnote";
import { uploadImageAttachment } from "../../../services/image_upload";
import { SavedData, useEditorSpacedUpdate } from "../../react/hooks/editor";
import { useWorkbookDisplay } from "./loading";

export default function usePersistence(note: FNote, noteContext: NoteContext | null | undefined, apiRef: RefObject<FUniver | undefined>, containerRef: RefObject<HTMLDivElement | null>, readOnly: boolean) {
    const changeListener = useRef<IDisposable>(null);
    const initialCalculationListener = useRef<IDisposable>(null);
    const needsInitialCalculation = useRef(false);
    // Set when a value edit has been made whose formula recalculation hasn't been
    // applied yet. getData() waits for that pending recalc before serializing, so a
    // save can't persist pre-recalc (stale) formula results.
    const recalcPending = useRef(false);
    // Maps an inserted image's base64 source to the attachment URL it was uploaded to, so each image
    // is uploaded once and reused across the repeated saves of one editing session. Reset on load.
    const uploadedImageUrls = useRef<Map<string, string>>(new Map());
    // Base64 images already present in the loaded content. Left as-is on save (we only convert newly
    // inserted images to attachments — existing notes are not migrated).
    const preexistingImageSources = useRef<Set<string>>(new Set());

    const display = useWorkbookDisplay(apiRef, containerRef, {
        readOnly,
        prepare(workbookData) {
            initialCalculationListener.current?.dispose();
            initialCalculationListener.current = null;
            recalcPending.current = false;
            needsInitialCalculation.current = needsFormulaRecalculation(workbookData);
            // Snapshot the base64 images already in the loaded content so the save-time upload
            // leaves them untouched (only newly inserted images become attachments), and start
            // the per-session base64 -> attachment-URL map fresh for this workbook.
            preexistingImageSources.current = collectBase64DrawingSources(workbookData);
            uploadedImageUrls.current = new Map();
        },
        loaded(workbook) {
            if (changeListener.current) {
                changeListener.current.dispose();
            }
            changeListener.current = workbook.onCommandExecuted(command => {
                if (command.type !== CommandType.MUTATION) return;

                // A value write triggered by a command (a user edit, paste, fill, …) will be
                // followed by a formula recalc. Mark it so the next save waits for that recalc
                // to be applied before serializing. Recalc *result* writes carry no trigger,
                // so they don't re-arm this (the completion handler below clears it).
                const params = (command as { params?: { trigger?: string } }).params;
                if (command.id === "sheet.mutation.set-range-values" && params?.trigger) {
                    recalcPending.current = true;
                }

                spacedUpdate.scheduleUpdate();
            });

            if (!needsInitialCalculation.current || readOnly) return;
            const univerAPI = apiRef.current;
            if (!univerAPI) return;

            const calculate = () => {
                if (univerAPI.getActiveWorkbook()?.getId() !== workbook.getId()) return;
                if (!needsInitialCalculation.current) return;
                needsInitialCalculation.current = false;
                try {
                    recalcPending.current = true;
                    void Promise.resolve(univerAPI.getFormula().executeCalculation()).catch(error => {
                        if (univerAPI.getActiveWorkbook()?.getId() === workbook.getId()) {
                            recalcPending.current = false;
                        }
                        console.error("Failed to calculate spreadsheet formulas", error);
                    });
                } catch (error) {
                    recalcPending.current = false;
                    console.error("Failed to calculate spreadsheet formulas", error);
                }
            };
            const { Rendered } = univerAPI.Enum.LifecycleStages;
            if (univerAPI.getCurrentLifecycleStage() >= Rendered) {
                calculate();
            } else {
                initialCalculationListener.current = univerAPI.addEvent(univerAPI.Event.LifeCycleChanged, ({ stage }) => {
                    if (stage < Rendered) return;
                    initialCalculationListener.current?.dispose();
                    initialCalculationListener.current = null;
                    calculate();
                });
            }
        }
    });

    const spacedUpdate = useEditorSpacedUpdate({
        noteType: "spreadsheet",
        note,
        noteContext,
        async getData() {
            const univerAPI = apiRef.current;
            if (!univerAPI) return undefined;
            const workbook = univerAPI.getActiveWorkbook();
            if (!workbook) return undefined;

            // If a value edit's recalc hasn't been applied yet, wait for it before
            // serializing — otherwise the save can persist stale (even garbage) formula
            // results, since a save can be triggered by the edit mutation itself, ahead
            // of Univer's debounced recalc. We wait for the *natural incremental* recalc
            // (only the affected cells), not a forced full recalc, so this stays cheap on
            // large sheets. onCalculationResultApplied resolves when results are written
            // to the cells, falls through quickly if nothing computes, and has its own
            // timeout, so it can't stall the save.
            if (recalcPending.current) {
                try {
                    await univerAPI.getFormula?.()?.onCalculationResultApplied?.();
                } catch {
                    // Backstop timeout tripped — serialize the current state rather than block the save.
                }
                recalcPending.current = false;
            }

            const saved = workbook.save();
            const slimmed = slimWorkbookData(saved);

            const attachments: SavedData["attachments"] = [];
            const canvasEl = containerRef.current?.querySelector<HTMLCanvasElement>("canvas[id]");
            if (canvasEl) {
                const dataUrl = canvasEl.toDataURL("image/png");
                const base64 = dataUrl.split(",")[1];
                attachments.push({
                    role: "image",
                    title: NOTE_TYPE_IMAGE_ATTACHMENTS.spreadsheet,
                    mime: "image/png",
                    content: base64,
                    position: 0,
                    encoding: "base64"
                });
            }

            // Upload newly inserted base64 images as attachments and rewrite their workbook sources
            // to the returned api/attachments/... URLs (mutates `slimmed`) so they no longer bloat
            // the note content. Existing base64 images are left in place (see preexistingImageSources).
            await uploadNewDrawingImages(
                slimmed,
                preexistingImageSources.current,
                uploadedImageUrls.current,
                (source) => uploadImageAttachment(note.noteId, source)
            );

            const content = {
                version: 1,
                workbook: slimmed
            };

            return {
                content: JSON.stringify(content),
                attachments
            };
        },
        onContentChange(newContent) {
            display.show(newContent);
        },
    });

    useEffect(() => {
        return () => {
            initialCalculationListener.current?.dispose();
            initialCalculationListener.current = null;
            if (changeListener.current) {
                changeListener.current.dispose();
                changeListener.current = null;
            }
        };
    }, []);

    // Clear the pending flag as soon as a recalc's results are applied, so a debounced
    // save that fires well after the recalc already settled serializes immediately
    // instead of waiting on onCalculationResultApplied's idle timeout.
    useEffect(() => {
        const univerAPI = apiRef.current;
        if (!univerAPI) return;

        let resultSubscription: { dispose?(): void } | null = null;
        let lifecycleDisposable: { dispose(): void } | null = null;

        // Univer 0.25+ implements calculationResultApplied by resolving
        // FormulaCalculationSessionService from the injector, which the formula plugin only
        // registers once its lifecycle reaches the Starting stage. This effect can run before
        // createUniver's plugins have started, so subscribing immediately would throw a redi
        // "dependency not registered" error. Subscribe at the earliest lifecycle change at which
        // the service exists; also try right away in case the lifecycle already advanced (it can
        // complete synchronously while the Univer instance is created).
        const trySubscribe = () => {
            if (resultSubscription) return true;
            const formula = univerAPI.getFormula?.();
            if (!formula) return false;
            try {
                resultSubscription = formula.calculationResultApplied(() => {
                    recalcPending.current = false;
                });
                return true;
            } catch {
                // Formula services not registered yet; a later lifecycle change will retry.
                return false;
            }
        };

        if (!trySubscribe()) {
            lifecycleDisposable = univerAPI.addEvent(univerAPI.Event.LifeCycleChanged, () => {
                if (trySubscribe()) {
                    lifecycleDisposable?.dispose();
                    lifecycleDisposable = null;
                }
            });
        }

        return () => {
            resultSubscription?.dispose?.();
            lifecycleDisposable?.dispose();
        };
    }, [ apiRef ]);

    // Returned so the export can flush a pending save before the backend reads the note's content.
    return spacedUpdate;
}

/** Detect formulas without a cached value; zero, false and empty strings are cached values. */
export function needsFormulaRecalculation(workbook: Partial<IWorkbookData>): boolean {
    for (const sheet of Object.values(workbook.sheets ?? {})) {
        for (const row of Object.values(sheet?.cellData ?? {})) {
            for (const cell of Object.values(row ?? {})) {
                if (!cell || typeof cell !== "object") continue;
                if ((("f" in cell && cell.f) || ("si" in cell && cell.si))
                    && (!("v" in cell) || cell.v === undefined)) return true;
            }
        }
    }
    return false;
}

/**
 * Trims fields from the workbook data that are dead weight in the saved payload:
 *
 * - The top-level workbook `id` and `locale` are both reassigned on every load (see
 *   `useWorkbookDisplay()`), so the persisted values are never read — dropping them is lossless.
 * - Plugin resources whose `data` carries no information (empty string or "{}") are
 *   removed. Univer leaves an absent resource's plugin at its default (empty) state
 *   on load, which is identical to restoring these.
 *
 * Mutates the input in place: `workbook.save()` already returns a fresh, deep-cloned
 * snapshot that the caller owns, so there is nothing live to protect.
 */
export function slimWorkbookData(workbookData: IWorkbookData): Partial<IWorkbookData> {
    const slimmed = workbookData as Partial<IWorkbookData>;
    delete slimmed.id;
    delete slimmed.locale;

    if (slimmed.resources) {
        slimmed.resources = slimmed.resources.filter(
            resource => resource.data !== "" && resource.data !== "{}"
        );
    }
    return slimmed;
}

/**
 * Uploads newly inserted base64 images in a saved workbook as Trilium attachments and rewrites their
 * drawing-resource `source` from the inline data URL to the returned `api/attachments/...` URL (with
 * `imageSourceType` switched to `URL`), so images live as attachments instead of bloating the note
 * content.
 *
 * - `preexisting` holds base64 sources already in the loaded content; those are left untouched so
 *   existing notes are not migrated.
 * - `uploadedUrls` caches each base64 source's resulting URL, so an image is uploaded once and
 *   reused across the session's repeated saves rather than re-uploaded each time.
 * - `upload` performs the actual upload and resolves to the attachment URL, or `null` on failure
 *   (in which case the image is left as base64 so it still persists and renders).
 *
 * Mutates `workbookData` (re-serializing the drawing resource) when any source changed.
 */
export async function uploadNewDrawingImages(
    workbookData: Partial<IWorkbookData>,
    preexisting: ReadonlySet<string>,
    uploadedUrls: Map<string, string>,
    upload: (source: string) => Promise<string | null>
): Promise<void> {
    const targets: { node: Record<string, unknown>; source: string }[] = [];
    const walked = forEachBase64DrawingImage(workbookData, (node, source) => {
        if (!preexisting.has(source)) {
            targets.push({ node, source });
        }
    });
    // `walked` may be null when there are only cell-embedded images (no drawing resource); those are
    // mutated in place and need no re-serialization, so only `targets` gates whether there's work.
    if (targets.length === 0) return;

    let mutated = false;
    for (const { node, source } of targets) {
        let url = uploadedUrls.get(source);
        if (!url) {
            const uploaded = await upload(source);
            if (!uploaded) continue; // upload failed — leave as base64 so it still persists/renders
            url = uploaded;
            uploadedUrls.set(source, url);
        }
        node.source = url;
        node.imageSourceType = "URL";
        mutated = true;
    }

    // Re-serialize the drawing resource if it carried any mutated node. Cell-embedded images live in
    // the workbook object and are already mutated in place, so they need no re-serialization.
    if (mutated && walked) {
        walked.resource.data = JSON.stringify(walked.drawingData);
    }
}

/** Collects the base64 image sources currently present in a workbook's drawing resource. */
export function collectBase64DrawingSources(workbookData: Partial<IWorkbookData>): Set<string> {
    const sources = new Set<string>();
    forEachBase64DrawingImage(workbookData, (_node, source) => sources.add(source));
    return sources;
}

interface DrawingResource {
    resource: { name: string; data: string };
    drawingData: unknown;
}

/**
 * Walks every base64 image node of a saved workbook, invoking `callback` for each (an object with
 * `imageSourceType === "BASE64"` and a `data:` `source`). The callback may mutate the node in place.
 *
 * Two locations carry images:
 * - **Floating images** are serialized in the `SHEET_DRAWING_PLUGIN` resource (a JSON string); the
 *   returned `{ resource, drawingData }` lets callers re-serialize after mutating.
 * - **Cell-embedded images** live directly in the workbook object under
 *   `sheets[*].cellData[row][col].p.drawings`; mutating those nodes in place is enough — they need
 *   no re-serialization, which is why this returns `null` when only cell images are present.
 *
 * Returns `null` when there is no (parsable) drawing resource, regardless of cell images.
 */
function forEachBase64DrawingImage(
    workbookData: Partial<IWorkbookData>,
    callback: (node: Record<string, unknown>, source: string) => void
): DrawingResource | null {
    const visit = (value: unknown) => {
        if (Array.isArray(value)) {
            value.forEach(visit);
            return;
        }
        if (!value || typeof value !== "object") return;

        const node = value as Record<string, unknown>;
        if (node.imageSourceType === "BASE64" && typeof node.source === "string" && node.source.startsWith("data:")) {
            callback(node, node.source);
            return;
        }
        for (const key of Object.keys(node)) {
            visit(node[key]);
        }
    };

    // Cell-embedded images: sheets[*].cellData[row][col].p.drawings (live objects, mutated in place).
    for (const sheet of Object.values(workbookData.sheets ?? {})) {
        for (const row of Object.values(sheet?.cellData ?? {})) {
            if (!row || typeof row !== "object") continue;
            for (const cell of Object.values(row)) {
                const drawings = (cell as { p?: { drawings?: unknown } } | undefined)?.p?.drawings;
                if (drawings) visit(drawings);
            }
        }
    }

    // Floating images: serialized in the SHEET_DRAWING_PLUGIN resource.
    const resource = workbookData.resources?.find((r) => r.name === SHEET_DRAWING_RESOURCE);
    if (!resource?.data) return null;

    let drawingData: unknown;
    try {
        drawingData = JSON.parse(resource.data);
    } catch {
        return null;
    }
    visit(drawingData);

    return { resource, drawingData };
}
