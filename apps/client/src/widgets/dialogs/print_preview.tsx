import "./print_preview.css";

import { isHandwritingNote } from "@triliumnext/commons/src/lib/notes.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import FNote from "../../entities/fnote";
import { getBuiltinLabelSelectOptions } from "../../services/attributes";
import { t } from "../../services/i18n";
import { endLivePrint, LIVE_PRINT_TEMPORARY_ATTR, startLivePrint } from "../../services/live_print";
import toast from "../../services/toast";
import { PRINTED_PAGE_SIZE } from "../collections/presentation/fit";
import Button, { ButtonGroup } from "../react/Button";
import Dropdown from "../react/Dropdown";
import { FormListHeader, FormListItem } from "../react/FormList";
import FormSelect from "../react/FormSelect";
import FormTextBox, { FormTextBoxWithUnit } from "../react/FormTextBox";
import { useTriliumEvent } from "../react/hooks/events";
import { useNoteLabelBoolean, useNoteLabelWithDefault } from "../react/hooks/note";
import Modal from "../react/Modal";
import NoItems from "../react/NoItems";
import Slider from "../react/Slider";
import PdfViewer from "../type_widgets/file/PdfViewer";
import OptionsRow from "../type_widgets/options/components/OptionsRow";
import OptionsSection from "../type_widgets/options/components/OptionsSection";

/**
 * Read from the `#printPageSize` label's own vocabulary rather than listed again here: the dialog
 * stores what it picks in that label, and the attribute editor offers the same list back.
 */
const PAGE_SIZES = getBuiltinLabelSelectOptions("printPageSize") ?? [];

/** Pseudo-printer name used to route the Print button to the PDF export flow. */
const DESTINATION_PDF = "__pdf__";

interface PrinterInfo {
    name: string;
    displayName: string;
    description: string;
    location: string;
    isDefault: boolean;
}

/** Builds the description line shown under a printer in the dropdown. */
function buildPrinterDescription(printer: PrinterInfo): string | undefined {
    const parts: string[] = [];
    if (printer.isDefault) parts.push(t("print_preview.destination_default"));
    if (printer.location) parts.push(printer.location);
    else if (printer.description) parts.push(printer.description);
    return parts.length ? parts.join(" · ") : undefined;
}
const MARGIN_PRESETS = ["default", "none", "minimum"] as const;
type MarginPreset = typeof MARGIN_PRESETS[number];

interface CustomMargins {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

function parseMarginValue(value: string): { preset: MarginPreset | "custom"; custom: CustomMargins } {
    if (MARGIN_PRESETS.includes(value as MarginPreset)) {
        return { preset: value as MarginPreset, custom: { top: 10, right: 10, bottom: 10, left: 10 } };
    }

    const parts = value.split(",").map(Number);
    if (parts.length === 4 && parts.every((n) => !isNaN(n))) {
        return { preset: "custom", custom: { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3] } };
    }

    return { preset: "default", custom: { top: 10, right: 10, bottom: 10, left: 10 } };
}

function serializeMargins(preset: MarginPreset | "custom", custom: CustomMargins): string {
    if (preset !== "custom") return preset;
    return `${custom.top},${custom.right},${custom.bottom},${custom.left}`;
}

/** Validates a page-range string such as "1-5, 8, 11-13". Empty string is valid (= all pages). */
function isValidPageRanges(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return true;
    return /^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/.test(trimmed);
}

export interface PrintPreviewData {
    note: FNote;
    notePath: string;
    /** An element of the app window to print as it is on screen, instead of rendering the note again. */
    liveTarget?: HTMLElement;
    /** Selects "Save as PDF" instead of the default printer. */
    destination?: "pdf";
    /** The size in CSS pixels of every page of a document laid out on pages, in place of the note's own. */
    documentPageSize?: DocumentPageSize;
}

interface PreviewOpts {
    landscape: boolean;
    pageSize: string;
    scale: number;
    margins: string;
    pageRanges: string;
    documentPageSize: DocumentPageSize | undefined;
}

export default function PrintPreviewDialog() {
    const [shown, setShown] = useState(false);
    const [pdfUrl, setPdfUrl] = useState<string>();
    const [note, setNote] = useState<FNote>();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string>();
    const bufferRef = useRef<Uint8Array | undefined>(undefined);
    const notePathRef = useRef("");
    const pdfUrlRef = useRef<string | undefined>(undefined);
    const requestIdRef = useRef(0);
    /** The live print the dialog started for a live target, which every request names. */
    const liveJobIdRef = useRef<number | undefined>(undefined);
    /** A live print sent to the printer keeps the window prepared until `print-done` ends it. */
    const isLivePrintSentRef = useRef(false);

    const [landscape, setLandscape] = useNoteLabelBoolean(note, "printLandscape");
    const [pageSize, setPageSize] = useNoteLabelWithDefault(note, "printPageSize", "Letter");
    const [scaleStr, setScaleStr] = useNoteLabelWithDefault(note, "printScale", "1");
    const scale = parseFloat(scaleStr) || 1;
    const [marginsStr, setMarginsStr] = useNoteLabelWithDefault(note, "printMargins", "default");
    const { preset: marginPreset, custom: customMargins } = useMemo(() => parseMarginValue(marginsStr), [marginsStr]);
    const [ givenPageSize, setGivenPageSize ] = useState<DocumentPageSize>();
    const documentPageSize = givenPageSize ?? (note && getDocumentPageSize(note));
    // The paper options do not apply to a note printed on pages of its own size: a handwriting
    // note prints each of its sheets, or its canvas, on a page of that size.
    const hasOwnPageSize = !!documentPageSize || (!!note && isHandwritingNote(note.type, note.mime));

    // Page ranges are kept local — they're one-off per export, not a persistent preference.
    const [pageRanges, setPageRanges] = useState("");
    const pageRangesValid = isValidPageRanges(pageRanges);

    // Printer list and current destination. DESTINATION_PDF means "Save as PDF";
    // any other value is the system printer name to use for silent printing.
    const [printers, setPrinters] = useState<PrinterInfo[]>([]);
    const [destination, setDestination] = useState<string>(DESTINATION_PDF);
    const isPdfRequestedRef = useRef(false);

    useEffect(() => {
        const api = window.electronApi?.printing;
        if (!shown || !api) return;
        api.getPrinters().then((list) => {
            const printerList = (list ?? []) as PrinterInfo[];
            setPrinters(printerList);
            const defaultPrinter = printerList.find((p) => p.isDefault);
            if (defaultPrinter && !isPdfRequestedRef.current) setDestination(defaultPrinter.name);
        });
    }, [shown]);

    const updatePreview = useCallback((buffer: Uint8Array) => {
        bufferRef.current = buffer;

        if (pdfUrlRef.current) {
            URL.revokeObjectURL(pdfUrlRef.current);
        }

        const blob = new Blob([buffer as BlobPart], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        pdfUrlRef.current = url;
        setPdfUrl(url);
        setLoading(false);
    }, []);

    useTriliumEvent("showPrintPreview", async (data: PrintPreviewData) => {
        if (shown) {
            if (data.liveTarget?.hasAttribute(LIVE_PRINT_TEMPORARY_ATTR)) data.liveTarget.remove();
            return;
        }

        isLivePrintSentRef.current = false;
        liveJobIdRef.current = data.liveTarget ? await startLivePrint(data.note, data.liveTarget) : undefined;

        isPdfRequestedRef.current = data.destination === "pdf";
        if (isPdfRequestedRef.current) setDestination(DESTINATION_PDF);

        setGivenPageSize(data.documentPageSize);
        setNote(data.note);
        notePathRef.current = data.notePath;
        setLoading(true);
        setShown(true);
    });

    // Handle regeneration results via a persistent listener scoped to the
    // dialog's lifecycle. `requestIdRef` discards stale results when
    // multiple requests overlap.
    useEffect(() => {
        const api = window.electronApi?.printing;
        if (!shown || !api) return;

        api.onExportAsPdfPreviewResult(({ buffer, error, requestId }) => {
            if (requestId !== requestIdRef.current) return;
            toast.closePersistent("printing");
            if (error) {
                setLoading(false);
                setError(error);
                bufferRef.current = undefined;
                if (pdfUrlRef.current) {
                    URL.revokeObjectURL(pdfUrlRef.current);
                    pdfUrlRef.current = undefined;
                    setPdfUrl(undefined);
                }
                return;
            }
            setError(undefined);
            if (buffer) {
                updatePreview(buffer);
            }
        });
        return () => {
            api.removeExportAsPdfPreviewResultListener();
        };
    }, [shown, updatePreview]);

    const regeneratePreview = useCallback((opts: PreviewOpts) => {
        const api = window.electronApi?.printing;
        if (!api) return;

        setLoading(true);
        api.exportAsPdfPreview({
            requestId: ++requestIdRef.current,
            notePath: notePathRef.current,
            liveJobId: liveJobIdRef.current,
            pageSize: opts.pageSize,
            landscape: opts.landscape,
            scale: opts.scale,
            margins: opts.margins,
            pageRanges: opts.pageRanges,
            documentPageSize: opts.documentPageSize
        });
    }, []);

    const isFirstGenerationRef = useRef(true);

    useEffect(() => {
        if (!shown || !pageRangesValid) return;

        const delay = isFirstGenerationRef.current ? 0 : 800;
        isFirstGenerationRef.current = false;

        const handle = setTimeout(() => {
            regeneratePreview({
                landscape, pageSize, scale, margins: marginsStr, pageRanges: pageRanges.trim(), documentPageSize
            });
        }, delay);
        return () => clearTimeout(handle);
    }, [
        shown, landscape, pageSize, scale, marginsStr, pageRanges, pageRangesValid, regeneratePreview,
        documentPageSize?.width, documentPageSize?.height
    ]);

    function handleClose() {
        if (liveJobIdRef.current !== undefined && !isLivePrintSentRef.current) {
            endLivePrint(liveJobIdRef.current);
        }
        liveJobIdRef.current = undefined;
        requestIdRef.current++;
        setShown(false);
        isFirstGenerationRef.current = true;
        setError(undefined);
        if (pdfUrlRef.current) {
            URL.revokeObjectURL(pdfUrlRef.current);
            pdfUrlRef.current = undefined;
            setPdfUrl(undefined);
        }
        bufferRef.current = undefined;
        setLoading(false);
    }

    function handleExportPdf() {
        if (!bufferRef.current) return;

        window.electronApi?.printing.savePdf({
            title: note?.title ?? "",
            buffer: bufferRef.current
        });
        handleClose();
    }

    function handlePrint(silent: boolean, deviceName?: string) {
        isLivePrintSentRef.current = liveJobIdRef.current !== undefined;
        window.electronApi?.printing.printFromPreview({
            notePath: notePathRef.current,
            liveJobId: liveJobIdRef.current,
            pageSize,
            landscape,
            scale,
            margins: marginsStr,
            pageRanges,
            documentPageSize,
            silent,
            deviceName
        });
        handleClose();
    }

    /** Primary action: route to PDF export or silent print based on the selected destination. */
    function handlePrimaryAction() {
        if (destination === DESTINATION_PDF) {
            handleExportPdf();
        } else {
            handlePrint(true, destination);
        }
    }

    function handleScaleChange(newScale: number) {
        const clamped = Math.min(2, Math.max(0.1, Math.round(newScale * 10) / 10));
        setScaleStr(String(clamped));
    }

    function handleCustomMarginChange(side: keyof CustomMargins, value: number) {
        const newCustom = { ...customMargins, [side]: Math.max(0, value) };
        setMarginsStr(serializeMargins("custom", newCustom));
    }

    return (
        <Modal
            className="print-preview-dialog"
            title={t("print_preview.title")}
            size="xl"
            show={shown}
            onHidden={handleClose}
            stackable
            footerAlignment="between"
            sidebar={
                <div class="print-preview-settings">
                    <OptionsSection noCard>
                        <OptionsRow name="destination" label={t("print_preview.destination")} stacked>
                            <Dropdown
                                disabled={loading}
                                text={<DestinationLabel destination={destination} printers={printers} />}
                            >
                                <FormListItem
                                    icon="bx bxs-file-pdf"
                                    selected={destination === DESTINATION_PDF}
                                    onClick={() => setDestination(DESTINATION_PDF)}
                                >
                                    {t("print_preview.destination_pdf")}
                                </FormListItem>
                                {printers.length > 0 && <FormListHeader text={t("print_preview.destination_printers")} />}
                                {printers.map((printer) => (
                                    <FormListItem
                                        key={printer.name}
                                        icon="bx bx-printer"
                                        selected={destination === printer.name}
                                        onClick={() => setDestination(printer.name)}
                                        description={buildPrinterDescription(printer)}
                                    >
                                        {printer.displayName || printer.name}
                                    </FormListItem>
                                ))}
                            </Dropdown>
                        </OptionsRow>

                        {!hasOwnPageSize && <>
                            <OptionsRow name="orientation" label={t("print_preview.orientation")} stacked>
                                <ButtonGroup className="print-preview-orientation">
                                    <Button
                                        text={t("print_preview.portrait")}
                                        icon="bx-rectangle bx-rotate-90"
                                        className={!landscape ? "active" : ""}
                                        onClick={() => setLandscape(false)}
                                        disabled={loading}
                                        size="small"
                                    />
                                    <Button
                                        text={t("print_preview.landscape")}
                                        icon="bx-rectangle"
                                        className={landscape ? "active" : ""}
                                        onClick={() => setLandscape(true)}
                                        disabled={loading}
                                        size="small"
                                    />
                                </ButtonGroup>
                            </OptionsRow>
                        </>}

                        {(!hasOwnPageSize || destination !== DESTINATION_PDF) && (
                            <OptionsRow name="pageSize" label={t("print_preview.page_size")}>
                                <FormSelect
                                    values={PAGE_SIZES.map((size) => ({ key: size, title: size }))}
                                    keyProperty="key"
                                    titleProperty="title"
                                    currentValue={pageSize}
                                    onChange={setPageSize}
                                    disabled={loading}
                                />
                            </OptionsRow>
                        )}

                        {!hasOwnPageSize && <>
                            <OptionsRow name="scale" label={t("print_preview.scale")} description={`${Math.round(scale * 100)}%`}>
                                <Slider
                                    value={scale}
                                    min={0.1}
                                    max={2}
                                    step={0.1}
                                    onChange={handleScaleChange}
                                />
                            </OptionsRow>

                            <OptionsRow name="margins" label={t("print_preview.margins")}>
                                <FormSelect
                                    values={[
                                        { key: "default", title: t("print_preview.margins_default") },
                                        { key: "none", title: t("print_preview.margins_none") },
                                        { key: "minimum", title: t("print_preview.margins_minimum") },
                                        { key: "custom", title: t("print_preview.margins_custom") },
                                    ]}
                                    keyProperty="key"
                                    titleProperty="title"
                                    currentValue={marginPreset}
                                    onChange={(value) => setMarginsStr(serializeMargins(value as MarginPreset | "custom", customMargins))}
                                    disabled={loading}
                                />
                            </OptionsRow>

                            {marginPreset === "custom" && (
                                <MarginEditor margins={customMargins} onChange={handleCustomMarginChange} disabled={loading} />
                            )}
                        </>}

                        <OptionsRow
                            name="pageRanges"
                            label={t("print_preview.page_ranges")}
                            description={!pageRangesValid ? t("print_preview.page_ranges_invalid") : t("print_preview.page_ranges_hint")}
                            stacked
                        >
                            <FormTextBox
                                className={`print-preview-page-ranges ${!pageRangesValid ? "is-invalid" : ""}`}
                                currentValue={pageRanges}
                                placeholder={t("print_preview.page_ranges_placeholder")}
                                onChange={(value) => setPageRanges(value)}
                                disabled={loading}
                            />
                        </OptionsRow>
                    </OptionsSection>
                </div>
            }
            footer={
                <>
                    <a
                        href="#"
                        class={loading ? "disabled" : ""}
                        onClick={(e) => {
                            e.preventDefault();
                            if (loading) return;
                            // When a specific printer is selected, pre-select it in the system dialog.
                            const deviceName = destination === DESTINATION_PDF ? undefined : destination;
                            handlePrint(false, deviceName);
                        }}
                    >
                        {t("print_preview.system_print")}
                    </a>
                    <Button
                        text={destination === DESTINATION_PDF ? t("print_preview.export_pdf") : t("print_preview.print")}
                        icon={destination === DESTINATION_PDF ? "bx-file" : "bx-printer"}
                        className="btn-primary"
                        onClick={handlePrimaryAction}
                        disabled={loading || (destination === DESTINATION_PDF && !!error)}
                    />
                </>
            }
        >
            <div class="print-preview-pane">
                {loading && (
                    <div class="print-preview-loading-overlay">
                        <span class="bx bx-loader-circle bx-spin" />
                    </div>
                )}
                {error && (
                    <NoItems icon="bx bx-error-circle" text={t("print_preview.render_error_title")}>
                        <p>{t("print_preview.render_error_description")}</p>
                        <p>{error}</p>
                    </NoItems>
                )}
                {pdfUrl && <PdfViewer pdfUrl={pdfUrl} toolbar={false} disableSelection minPixelRatio={2} />}
            </div>
        </Modal>
    );
}

function DestinationLabel({ destination, printers }: { destination: string; printers: PrinterInfo[] }) {
    if (destination === DESTINATION_PDF) {
        return <><span class="bx bxs-file-pdf" /> {t("print_preview.destination_pdf")}</>;
    }
    const printer = printers.find((p) => p.name === destination);
    return <><span class="bx bx-printer" /> {printer?.displayName || printer?.name || destination}</>;
}

function MarginEditor({ margins, onChange, disabled }: {
    margins: CustomMargins;
    onChange: (side: keyof CustomMargins, value: number) => void;
    disabled: boolean;
}) {
    return (
        <div class="margin-editor">
            <MarginSpinner label={t("print_preview.margin_top")} value={margins.top} onChange={(v) => onChange("top", v)} disabled={disabled} />
            <div class="margin-editor-row">
                <MarginSpinner label={t("print_preview.margin_left")} value={margins.left} onChange={(v) => onChange("left", v)} disabled={disabled} />
                <MarginSpinner label={t("print_preview.margin_right")} value={margins.right} onChange={(v) => onChange("right", v)} disabled={disabled} />
            </div>
            <MarginSpinner label={t("print_preview.margin_bottom")} value={margins.bottom} onChange={(v) => onChange("bottom", v)} disabled={disabled} />
        </div>
    );
}

function MarginSpinner({ label, value, onChange, disabled }: {
    label: string;
    value: number;
    onChange: (value: number) => void;
    disabled: boolean;
}) {
    return (
        <FormTextBoxWithUnit
            type="number"
            className="margin-spinner"
            title={label}
            aria-label={label}
            currentValue={String(value)}
            min={0}
            max={100}
            step={1}
            onChange={(val) => onChange(Math.min(100, parseInt(val, 10) || 0))}
            disabled={disabled}
            unit="mm"
        />
    );
}

interface DocumentPageSize {
    width: number;
    height: number;
}

/**
 * The size in CSS pixels of every page of a note that lays itself out page by page, which then
 * prints without the orientation, scale and margin settings: a presentation prints one slide per
 * page, on pages of that size as a PDF, and fitted to the chosen paper on a printer.
 */
export function getDocumentPageSize(note: FNote): DocumentPageSize | undefined {
    if (note.type === "book" && note.getLabelValue("viewType") === "presentation") {
        return { ...PRINTED_PAGE_SIZE };
    }
    return undefined;
}
