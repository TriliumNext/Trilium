import "./HandwritingToolbar.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import {
    FormDropdownDivider, FormDropdownSubmenu, FormListCustomItem, FormListHeader, FormListItem,
    FormListToggleableItem
} from "../../react/FormList";
import FormTextBox from "../../react/FormTextBox";
import OverlayControlGroup, { OverlayControlButton, OverlayControlDropdown } from "../../react/OverlayControlGroup";
import { TechnicalInfoToggle } from "../../react/TechnicalInfo";
import TilePicker from "../../react/TilePicker";
import {
    type Bounds, DEFAULT_PRESSURE_SENSITIVITY, INK_LAYOUTS, type InkLayout, PAPER_STYLES, type PaperStyle
} from "./ink_document";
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
                    <FormDropdownSubmenu icon="bx bx-grid" title={t("handwriting.paper")}>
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
/** The part of the note a tile of `LayoutPicker` shows, and for pages, the end of one sheet and the start of the next. */
const LAYOUT_PREVIEW_AREA = { minX: 0, minY: 0, maxX: 208, maxY: 96 };
const LAYOUT_PREVIEW_SHEETS = [
    { minX: 48, minY: 0, maxX: 160, maxY: 36 },
    { minX: 48, minY: 52, maxX: 160, maxY: 96 }
];
/** The width of the outline around each dot of a preview, in CSS pixels, and the opacity of the dots. */
const PAPER_PREVIEW_DOT_OUTLINE = 1.5;
const PAPER_PREVIEW_DOT_ALPHA = 0.5;

interface PaperPickerProps {
    paper: PaperStyle;
    lightPaper: boolean;
    onChange(paper: PaperStyle): void;
}

/** The papers as tiles that show each one, for the paper submenu. */
export function PaperPicker({ paper, lightPaper, onChange }: PaperPickerProps) {
    return (
        <TilePicker
            className={clsx("handwriting-paper-picker", lightPaper && "light-paper")}
            label={t("handwriting.paper")}
            tiles={PAPER_STYLES.map((style) => ({
                value: style,
                label: t(`handwriting.paper_${style}`),
                preview: <PaperPreview paper={style} />
            }))}
            value={paper}
            onChange={onChange}
        />
    );
}

interface LayoutPickerProps {
    layout: InkLayout;
    paper: PaperStyle;
    lightPaper: boolean;
    onChange(layout: InkLayout): void;
}

/** The layouts as tiles that show each one on the current paper, for the paper submenu. */
export function LayoutPicker({ layout, paper, lightPaper, onChange }: LayoutPickerProps) {
    return (
        <TilePicker
            className={clsx("handwriting-paper-picker", "handwriting-layout-picker", lightPaper && "light-paper")}
            label={t("handwriting.layout")}
            columns={2}
            tiles={INK_LAYOUTS.map((style) => ({
                value: style,
                label: t(`handwriting.layout_${style}`),
                preview: <PaperPreview
                    paper={paper}
                    area={LAYOUT_PREVIEW_AREA}
                    sheets={style === "pages" ? LAYOUT_PREVIEW_SHEETS : undefined}
                />
            }))}
            value={layout}
            onChange={onChange}
        />
    );
}

/**
 * Draws `paper` over `area`, or with `sheets`, on each sheet only, over the desk. The area is shown
 * at half its size.
 */
function PaperPreview({ paper, area = PAPER_PREVIEW_AREA, sheets }: {
    paper: PaperStyle;
    area?: Bounds;
    sheets?: Bounds[];
}) {
    const svgRef = useRef<SVGSVGElement>(null);
    useEffect(() => {
        const groups = (sheets ?? [ area ]).map((bounds) => createPaperLines(paper, bounds));
        for (const lines of groups) {
            if (!lines) continue;
            // Dots shrink with the tile, so their outline adds the size they lose.
            for (const dots of lines.querySelectorAll("path:not([fill='none'])")) {
                dots.setAttribute("stroke", dots.getAttribute("fill") ?? "");
                dots.setAttribute("stroke-width", String(PAPER_PREVIEW_DOT_OUTLINE));
                dots.setAttribute("opacity", String(PAPER_PREVIEW_DOT_ALPHA));
            }
            svgRef.current?.append(lines);
        }
        return () => {
            for (const lines of groups) lines?.remove();
        };
    }, [ paper, area, sheets ]);

    return (
        <svg ref={svgRef} className={clsx(sheets && "on-desk")} viewBox={`0 0 ${area.maxX} ${area.maxY}`} aria-hidden="true">
            {sheets?.map(({ minX, minY, maxX, maxY }) => (
                <rect key={minY} className="handwriting-sheet" x={minX} y={minY} width={maxX - minX} height={maxY - minY} />
            ))}
        </svg>
    );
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
