import "./HandwritingToolbar.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { handleRightToLeftPlacement } from "../../../services/utils";
import {
    FormDropdownDivider, FormDropdownSubmenu, FormListCustomItem, FormListItem, FormListToggleableItem
} from "../../react/FormList";
import FormTextBox from "../../react/FormTextBox";
import OverlayControlGroup, { OverlayControlButton, OverlayControlDropdown } from "../../react/OverlayControlGroup";
import { TechnicalInfoToggle } from "../../react/TechnicalInfo";
import { DEFAULT_PRESSURE_SENSITIVITY, INK_LAYOUTS, PAPER_STYLES, type PaperStyle } from "./ink_document";
import { createPaperLines } from "./ink_paper";
import type InkSurface from "./ink_surface";
import type { InkSurfaceState, SurfaceTool } from "./ink_surface";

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

/** The pressure sensitivities offered in the toolbar's menu, from none to the most. */
const PRESSURE_PRESETS = [
    { name: "off", value: 0 },
    { name: "low", value: 30 },
    { name: "normal", value: DEFAULT_PRESSURE_SENSITIVITY },
    { name: "high", value: 80 },
    { name: "maximum", value: 100 }
] as const;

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
    twoFingerUndo: boolean;
    onTwoFingerUndoChange(twoFingerUndo: boolean): void;
    hand: WritingHand;
    onHandChange(hand: WritingHand): void;
    showsTechnicalInfo: boolean;
    onTechnicalInfoChange(shown: boolean): void;
    onInsertImage(): void;
    onInsertPdf(): void;
    onInsertNote(): void;
}

/** The toolbar of a handwriting note: its tools, what can be inserted and the menu of its settings. */
export default function HandwritingToolbar({
    note, surfaceRef, state, activeTool, onToolChange, sensitivity, onSensitivityChange, fingerDrawing,
    onFingerDrawingChange, twoFingerUndo, onTwoFingerUndoChange, hand, onHandChange, showsTechnicalInfo, onTechnicalInfoChange, onInsertImage, onInsertPdf,
    onInsertNote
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
                    <FormDropdownSubmenu icon="bx bx-file-blank" title={t("handwriting.layout")}>
                        {INK_LAYOUTS.map((layout) => (
                            <FormListItem
                                key={layout}
                                checkable
                                checked={state.layout === layout}
                                onClick={() => surfaceRef.current?.setLayout(layout)}
                            >
                                {t(`handwriting.layout_${layout}`)}
                            </FormListItem>
                        ))}
                    </FormDropdownSubmenu>
                    <FormDropdownSubmenu icon="bx bx-grid" title={t("handwriting.paper")}>
                        <FormListCustomItem>
                            <PaperPicker
                                paper={state.paper}
                                lightPaper={state.lightPaper}
                                onChange={(paper) => surfaceRef.current?.setPaper(paper)}
                            />
                        </FormListCustomItem>
                        <FormDropdownDivider />
                        <FormListToggleableItem
                            icon="bx bx-sun"
                            title={t("handwriting.paper_always_light")}
                            currentValue={state.lightPaper}
                            onChange={(lightPaper) => surfaceRef.current?.setLightPaper(lightPaper)}
                        />
                    </FormDropdownSubmenu>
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
                    <FormDropdownSubmenu icon="bx bx-tachometer" title={t("handwriting.pressure_sensitivity")}>
                        {PRESSURE_PRESETS.map(({ name, value }) => (
                            <FormListItem
                                key={name}
                                checkable
                                checked={sensitivity === value}
                                trailingText={String(value)}
                                onClick={() => onSensitivityChange(value)}
                            >
                                {t(`handwriting.pressure_${name}`)}
                            </FormListItem>
                        ))}
                        <FormDropdownDivider />
                        <CustomPressureItem value={sensitivity} onChange={onSensitivityChange} />
                    </FormDropdownSubmenu>
                    <LeftHandedToggle hand={hand} onChange={onHandChange} />
                    {HAS_TOUCH && (
                        <>
                            <FormListToggleableItem
                                icon="bx bxs-hand-up"
                                title={t("handwriting.finger_drawing")}
                                currentValue={fingerDrawing}
                                onChange={onFingerDrawingChange}
                            />
                            <FormListToggleableItem
                                icon="bx bx-undo"
                                title={t("handwriting.two_finger_undo")}
                                currentValue={twoFingerUndo}
                                onChange={onTwoFingerUndoChange}
                            />
                        </>
                    )}
                    <FormDropdownDivider />
                    <TechnicalInfoToggle shown={showsTechnicalInfo} onChange={onTechnicalInfoChange} />
                </OverlayControlDropdown>
            </OverlayControlGroup>
        </div>
    );
}

interface LeftHandedToggleProps {
    hand: WritingHand;
    onChange(hand: WritingHand): void;
}

/** The toggle that picks the hand that writes, which the rails keep away from. */
export function LeftHandedToggle({ hand, onChange }: LeftHandedToggleProps) {
    return (
        <FormListToggleableItem
            icon="bx bxs-hand-left"
            title={t("handwriting.left_handed")}
            currentValue={hand === "left"}
            onChange={(isLeft) => onChange(isLeft ? "left" : "right")}
        />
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

interface CustomPressureItemProps {
    value: number;
    onChange(value: number): void;
}

/** The part of the paper a tile of `PaperPicker` shows, in world units, at half its size. */
const PAPER_PREVIEW_AREA = { minX: 0, minY: 0, maxX: 128, maxY: 96 };
/** The width of the outline around each dot of a preview, in CSS pixels, and the opacity of the dots. */
const PAPER_PREVIEW_DOT_OUTLINE = 1.5;
const PAPER_PREVIEW_DOT_ALPHA = 0.5;

interface PaperPickerProps {
    paper: PaperStyle;
    lightPaper: boolean;
    onChange(paper: PaperStyle): void;
}

/**
 * The papers as a row of tiles that show each one, for the paper submenu. The arrows, Home and End
 * move between the tiles, and Enter, Space or a click picks one.
 */
export function PaperPicker({ paper, lightPaper, onChange }: PaperPickerProps) {
    return (
        <div
            className={clsx("handwriting-paper-picker", lightPaper && "light-paper")}
            role="listbox"
            aria-label={t("handwriting.paper")}
            aria-orientation="horizontal"
            onKeyDown={onPaperPickerKeyDown}
        >
            {PAPER_STYLES.map((style) => (
                <div
                    key={style}
                    className="handwriting-paper-option"
                    role="option"
                    aria-selected={style === paper}
                    tabIndex={style === paper ? 0 : -1}
                    onClick={() => onChange(style)}
                >
                    <PaperPreview paper={style} />
                    <span>{t(`handwriting.paper_${style}`)}</span>
                </div>
            ))}
        </div>
    );
}

function PaperPreview({ paper }: { paper: PaperStyle }) {
    const svgRef = useRef<SVGSVGElement>(null);
    useEffect(() => {
        const lines = createPaperLines(paper, PAPER_PREVIEW_AREA);
        if (!lines) return;
        // Dots shrink with the tile, so their outline adds the size they lose.
        for (const dots of lines.querySelectorAll("path:not([fill='none'])")) {
            dots.setAttribute("stroke", dots.getAttribute("fill") ?? "");
            dots.setAttribute("stroke-width", String(PAPER_PREVIEW_DOT_OUTLINE));
            dots.setAttribute("opacity", String(PAPER_PREVIEW_DOT_ALPHA));
        }
        svgRef.current?.append(lines);
        return () => lines.remove();
    }, [ paper ]);

    const { maxX, maxY } = PAPER_PREVIEW_AREA;
    return <svg ref={svgRef} viewBox={`0 0 ${maxX} ${maxY}`} aria-hidden="true" />;
}

/** Moves the focus between the tiles of `PaperPicker` without picking, as `ColorPicker` does. */
function onPaperPickerKeyDown(e: KeyboardEvent) {
    const options = [ ...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role='option']") ];
    const index = options.indexOf(e.target as HTMLElement);
    if (index < 0) return;

    const forward = handleRightToLeftPlacement("right") === "right" ? "ArrowRight" : "ArrowLeft";
    const backward = forward === "ArrowRight" ? "ArrowLeft" : "ArrowRight";
    let target: number;
    switch (e.key) {
        case forward: target = Math.min(index + 1, options.length - 1); break;
        case backward: target = Math.max(index - 1, 0); break;
        case "Home": target = 0; break;
        case "End": target = options.length - 1; break;
        case "Enter":
        case " ":
            e.preventDefault();
            options[index]?.click();
            return;
        default: return;
    }
    e.preventDefault();
    options[target]?.focus();
}

/**
 * The last row of the pressure sensitivity submenu, for a value between the presets: a number from 0
 * to 100 typed into the row, or stepped with Up and Down, which the box keeps from the menu. It is
 * checked while the value is none of the presets. The typed value is held as a draft and saved once
 * the box commits: on leaving it, on Enter or on a step.
 */
export function CustomPressureItem({ value, onChange }: CustomPressureItemProps) {
    const [ draft, setDraft ] = useState(String(value));
    const inputRef = useRef<HTMLInputElement>(null);
    useEffect(() => setDraft(String(value)), [ value ]);

    function commit(typed: string) {
        const parsed = parseInt(typed, 10);
        if (!Number.isFinite(parsed)) {
            setDraft(String(value));
            return;
        }
        const next = Math.min(100, Math.max(0, parsed));
        setDraft(String(next));
        if (next !== value) onChange(next);
    }

    return (
        <FormListItem
            checkable
            checked={!PRESSURE_PRESETS.some((preset) => preset.value === value)}
            onClick={(e) => {
                // Enter on the row, from the keyboard, picks it too.
                e.stopPropagation();
                inputRef.current?.focus();
            }}
        >
            {t("handwriting.pressure_custom")}
            <FormTextBox
                inputRef={inputRef}
                className="handwriting-pressure-input"
                type="number"
                data-menu-keys="ArrowUp ArrowDown"
                min={0} max={100} step={5}
                currentValue={draft} onChange={setDraft} onBlur={commit}
            />
        </FormListItem>
    );
}

interface InsertMenuProps {
    onInsertImage(): void;
    onInsertPdf(): void;
    onInsertNote(): void;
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
            <FormListItem icon="bx bx-note" onClick={onInsertNote}>{t("handwriting.insert_note")}</FormListItem>
        </OverlayControlDropdown>
    );
}
