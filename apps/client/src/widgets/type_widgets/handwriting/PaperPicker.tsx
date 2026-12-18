import "./PaperPicker.css";

import clsx from "clsx";
import { useEffect, useRef } from "preact/hooks";

import { t } from "../../../services/i18n";
import TilePicker from "../../react/TilePicker";
import { type Bounds, INK_LAYOUTS, type InkLayout, PAPER_STYLES, type PaperStyle } from "./ink_document";
import { createPaperLines } from "./ink_paper";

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
