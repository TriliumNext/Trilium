import "./HandwritingToolbar.css";

import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

import appContext from "../../../components/app_context";
import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import {
    FormDropdownDivider, FormDropdownSubmenu, FormListCustomItem, FormListHeader, FormListItem,
    FormListToggleableItem
} from "../../react/FormList";
import OverlayControlGroup, { OverlayControlButton, OverlayControlDropdown } from "../../react/OverlayControlGroup";
import { TechnicalInfoToggle } from "../../react/TechnicalInfo";
import type InkSurface from "./ink_surface";
import type { InkSurfaceState, SurfaceTool } from "./ink_surface";
import { LayoutPicker, PaperPicker } from "./PaperPicker";
import { PressureSlider } from "./PressureSlider";

/** The tools of the toolbar, with the keys of drawing apps: H pans, and Shift+P is a second pen. */
export const TOOLS: ToolbarTool[] = [
    { tool: "pen", icon: "bx-pen", title: () => t("handwriting.pen"), key: "p" },
    {
        tool: "highlighter", icon: "bx-highlight", title: () => t("handwriting.highlighter"),
        key: "p", shift: true
    },
    { tool: "eraser", icon: "bx-eraser", title: () => t("handwriting.eraser"), key: "e" },
    { tool: "select", icon: "bx-pointer", title: () => t("handwriting.select"), key: "v" },
    { tool: "text", icon: "bx-text", title: () => t("handwriting.text"), key: "t" },
    { tool: "pan", icon: "bxs-hand", title: () => t("handwriting.pan"), key: "h" }
];

/** A tool of the toolbar: one of the surface, or the text tool, which `TextBoxLayer` handles. */
export type NoteTool = SurfaceTool | "text";

interface ToolbarTool {
    tool: NoteTool;
    icon: string;
    title: () => string;
    /** The key that picks the tool, in lower case. */
    key: string;
    /** Whether the key picks the tool with Shift held. */
    shift?: boolean;
}

/** Whether the device has a touch screen, the only one on which fingers can draw. */
const HAS_TOUCH = navigator.maxTouchPoints > 0;

/** The hands that can write, the right one first as the default. */
const WRITING_HANDS = [ "right", "left" ] as const;
export type WritingHand = typeof WRITING_HANDS[number];

interface HandwritingToolbarProps {
    note: FNote | null | undefined;
    surfaceRef: RefObject<InkSurface | undefined>;
    state: InkSurfaceState;
    /** The tool the pen uses now, which is not the one picked while the space bar or a pen button overrides it. */
    activeTool: NoteTool;
    onToolChange(tool: NoteTool): void;
    sensitivity: number;
    onSensitivityChange(sensitivity: number): void;
    fingerDrawing: boolean;
    onFingerDrawingChange(fingerDrawing: boolean): void;
    showsTechnicalInfo: boolean;
    onTechnicalInfoChange(shown: boolean): void;
    onInsertImage(): void;
    onInsertPdf(): void;
    /** Left out for a drawing of a text note, whose picture shows no note boxes. */
    onInsertNote?(): void;
    /** Whether the paper stays light in a dark theme. */
    isAlwaysLight: boolean;
    onAlwaysLightChange(isAlwaysLight: boolean): void;
    /** For a drawing of a text note, closes it. */
    onDone?(): void;
}

/** The toolbar of a handwriting note: its tools, what can be inserted and the menu of its settings. */
export default function HandwritingToolbar({
    note, surfaceRef, state, activeTool, onToolChange, sensitivity, onSensitivityChange, fingerDrawing,
    onFingerDrawingChange, showsTechnicalInfo, onTechnicalInfoChange, onInsertImage, onInsertPdf, onInsertNote, onDone,
    isAlwaysLight, onAlwaysLightChange
}: HandwritingToolbarProps) {
    const pdfNames = usePdfNames(note, state.pdfs);

    return (
        <div className="handwriting-toolbar">
            <OverlayControlGroup className="handwriting-tools" titlePosition="bottom">
                {TOOLS.map(({ tool: itemTool, icon, title, key, shift }) => (
                    <OverlayControlButton
                        key={itemTool}
                        title={title()}
                        icon={icon}
                        shortcut={`${shift ? "Shift+" : ""}${key.toUpperCase()}`}
                        active={activeTool === itemTool}
                        onClick={() => onToolChange(itemTool)}
                    />
                ))}
            </OverlayControlGroup>

            <OverlayControlGroup titlePosition="bottom">
                <InsertMenu
                    onInsertImage={onInsertImage}
                    onInsertPdf={onInsertPdf}
                    onInsertNote={onInsertNote}
                />
                <OverlayControlDropdown title={t("common.more_actions")} icon="bx-dots-vertical-rounded" menuIndicator>
                    <FormListHeader text={t("handwriting.layout")} />
                    <FormListCustomItem>
                        <LayoutPicker
                            layout={state.layout}
                            paper={state.paper}
                            lightPaper={state.lightPaper}
                            onChange={(layout) => surfaceRef.current?.setLayout(layout)}
                        />
                    </FormListCustomItem>
                    <FormListHeader text={t("handwriting.paper")} />
                    <FormListCustomItem>
                        <PaperPicker
                            paper={state.paper}
                            lightPaper={state.lightPaper}
                            onChange={(paper) => surfaceRef.current?.setPaper(paper)}
                        />
                    </FormListCustomItem>
                    <FormListToggleableItem
                        icon="bx bx-sun"
                        title={t("always_light_switch.title")}
                        currentValue={isAlwaysLight}
                        onChange={onAlwaysLightChange}
                    />
                    {state.pdfs.length > 0 && (
                        <FormDropdownSubmenu icon="bx bx-trash" title={t("handwriting.remove_pdf")}>
                            {state.pdfs.map((url, index) => (
                                <FormListItem key={url} onClick={() => surfaceRef.current?.removePdf(url)}>
                                    {pdfNames.get(url) ?? t("handwriting.pdf_number", { number: index + 1 })}
                                </FormListItem>
                            ))}
                        </FormDropdownSubmenu>
                    )}
                    <FormDropdownDivider />
                    <FormListHeader text={t("handwriting.pressure_sensitivity")} />
                    <FormListCustomItem>
                        <PressureSlider value={sensitivity} onChange={onSensitivityChange} />
                    </FormListCustomItem>
                    <FormDropdownDivider />
                    {HAS_TOUCH && (
                        <>
                            <FormListToggleableItem
                                icon="bx bxs-hand-up"
                                title={t("handwriting.finger_drawing")}
                                currentValue={fingerDrawing}
                                onChange={onFingerDrawingChange}
                            />
                            <FormDropdownDivider />
                        </>
                    )}
                    <FormListItem
                        icon="bx bx-cog"
                        onClick={() => void appContext.triggerCommand("showOptions", { section: "_optionsHandwriting" })}
                    >
                        {t("handwriting.settings")}
                    </FormListItem>
                    <TechnicalInfoToggle shown={showsTechnicalInfo} onChange={onTechnicalInfoChange} />
                </OverlayControlDropdown>
            </OverlayControlGroup>

            {onDone && (
                <OverlayControlGroup titlePosition="bottom">
                    <OverlayControlButton
                        title={t("handwriting.drawing_done_title")}
                        icon="bx-check"
                        text={t("handwriting.drawing_done")}
                        onClick={onDone}
                    />
                </OverlayControlGroup>
            )}
        </div>
    );
}

/** The names of the PDFs at `urls`, for the menu that removes one: the titles of their attachments. */
function usePdfNames(note: FNote | null | undefined, urls: string[]) {
    const [ pdfNames, setPdfNames ] = useState(new Map<string, string>());
    const pdfUrls = urls.join("\n");
    useEffect(() => {
        if (!note || !pdfUrls) return;
        let isCurrent = true;
        void note.getAttachments().then((attachments) => {
            if (!isCurrent) return;
            const names = new Map<string, string>();
            for (const url of pdfUrls.split("\n")) {
                const title = attachments.find(({ attachmentId }) => url === `api/attachments/${attachmentId}/open`)?.title;
                if (title) names.set(url, title);
            }
            setPdfNames(names);
        });
        return () => {
            isCurrent = false;
        };
    }, [ note, pdfUrls ]);
    return pdfNames;
}

interface InsertMenuProps {
    onInsertImage(): void;
    onInsertPdf(): void;
    onInsertNote?(): void;
}

/**
 * The button of the toolbar whose menu adds to the note: an image or a PDF, each from a file, or
 * a box that shows another note.
 */
export function InsertMenu({ onInsertImage, onInsertPdf, onInsertNote }: InsertMenuProps) {
    return (
        <OverlayControlDropdown title={t("handwriting.insert")} icon="bx-plus" menuIndicator>
            <FormListItem icon="bx bx-image-add" onClick={onInsertImage}>{t("handwriting.insert_image")}</FormListItem>
            <FormListItem icon="bx bxs-file-pdf" onClick={onInsertPdf}>{t("handwriting.insert_pdf")}</FormListItem>
            {onInsertNote && (
                <FormListItem icon="bx bx-note" onClick={onInsertNote}>{t("handwriting.insert_note")}</FormListItem>
            )}
        </OverlayControlDropdown>
    );
}
