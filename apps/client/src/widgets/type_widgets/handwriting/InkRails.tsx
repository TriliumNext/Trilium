import "./InkRails.css";

import type { CSSProperties } from "preact";
import { useRef } from "preact/hooks";

import { t } from "../../../services/i18n";
import OverlayControlGroup, { OverlayControlButton } from "../../react/OverlayControlGroup";
import { AUTO_COLOR, type InkTool } from "./ink_document";
import { ERASER_MODES, type EraserMode } from "./ink_surface";

export interface InkSettings {
    color: string;
    size: number;
}

/** The colors and the three thicknesses each tool offers. Its first color and middle thickness are its default. */
const INK_PRESETS: Record<InkTool, { colors: { color: string, name: string }[], sizes: number[] }> = {
    pen: {
        colors: [
            { color: AUTO_COLOR, name: "text" },
            { color: "#e64d4d", name: "red" },
            { color: "#4d99e6", name: "blue" },
            { color: "#4dae4d", name: "green" },
            { color: "#994de6", name: "purple" }
        ],
        sizes: [ 1.5, 3, 6 ]
    },
    highlighter: {
        colors: [
            { color: "#facc15", name: "yellow" },
            { color: "#99e64d", name: "green" },
            { color: "#e64db3", name: "pink" },
            { color: "#4de5e6", name: "cyan" },
            { color: "#e6994d", name: "orange" }
        ],
        sizes: [ 2, 4, 8 ]
    }
};
const SIZE_NAMES = [ "fine", "medium", "bold" ];

export const DEFAULT_INK_SETTINGS: Record<InkTool, InkSettings> = {
    pen: { color: INK_PRESETS.pen.colors[0].color, size: INK_PRESETS.pen.sizes[1] },
    highlighter: { color: INK_PRESETS.highlighter.colors[0].color, size: INK_PRESETS.highlighter.sizes[1] }
};
export const MIN_SIZE = 1;
export const MAX_SIZE = 12;
export const SIZE_STEP = 0.5;

interface InkRailProps {
    tool: InkTool;
    /** The color, or `undefined` for strokes of several colors, which marks none. */
    color: string | undefined;
    size: number;
    onChange(changes: Partial<InkSettings>): void;
}

/**
 * The color and the thickness of the pen or the highlighter, on a rail down the side of the note:
 * steps and the value of the thickness, its three presets, then the colors.
 */
export function InkRail({ tool, color, size, onChange }: InkRailProps) {
    const customInputRef = useRef<HTMLInputElement>(null);
    const presets = INK_PRESETS[tool];
    const isCustomColor = color !== undefined
        && !presets.colors.some((preset) => preset.color === color);
    const setSize = (newSize: number) => onChange({ size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, newSize)) });

    return (
        <div className="handwriting-rail">
            <OverlayControlGroup vertical titlePosition="right">
                <OverlayControlButton
                    title={t("handwriting.thicker")}
                    icon="bx-plus"
                    shortcut="]"
                    disabled={size >= MAX_SIZE}
                    onClick={() => setSize(size + SIZE_STEP)}
                />
                <OverlayControlButton
                    title={t("handwriting.reset_thickness")}
                    text={Number.isInteger(size) ? String(size) : size.toFixed(1)}
                    onClick={() => setSize(presets.sizes[1])}
                />
                <OverlayControlButton
                    title={t("handwriting.thinner")}
                    icon="bx-minus"
                    shortcut="["
                    disabled={size <= MIN_SIZE}
                    onClick={() => setSize(size - SIZE_STEP)}
                />
            </OverlayControlGroup>

            <OverlayControlGroup vertical titlePosition="right">
                {presets.sizes.map((presetSize, index) => (
                    <OverlayControlButton
                        key={presetSize}
                        title={t(`handwriting.size_${SIZE_NAMES[index]}`)}
                        text={<span className="handwriting-dot" style={dotStyle(4 + index * 5)} />}
                        active={size === presetSize}
                        onClick={() => setSize(presetSize)}
                    />
                ))}
            </OverlayControlGroup>

            <OverlayControlGroup vertical titlePosition="right">
                {presets.colors.map((preset) => (
                    <OverlayControlButton
                        key={preset.color}
                        title={t(`handwriting.color_${preset.name}`)}
                        text={<span className="handwriting-swatch" style={swatchStyle(preset.color)} />}
                        active={color === preset.color}
                        onClick={() => onChange({ color: preset.color })}
                    />
                ))}
                <OverlayControlButton
                    title={t("handwriting.color_custom")}
                    text={<span className="handwriting-swatch handwriting-swatch-custom" style={isCustomColor && color ? swatchStyle(color) : undefined} />}
                    active={isCustomColor}
                    onClick={() => customInputRef.current?.click()}
                />
            </OverlayControlGroup>

            {/* The browser's own color picker, which the custom color button opens. */}
            <input
                ref={customInputRef}
                type="color"
                className="handwriting-custom-color"
                value={isCustomColor && color?.startsWith("#") ? color : "#000000"}
                onChange={(e) => onChange({ color: e.currentTarget.value })}
                tabIndex={-1}
                aria-hidden="true"
            />
        </div>
    );
}

function swatchStyle(color: string): CSSProperties {
    return { "--swatch-color": color === AUTO_COLOR ? "var(--main-text-color)" : color } as CSSProperties;
}

function dotStyle(diameter: number): CSSProperties {
    return { "--dot-size": `${diameter}px` } as CSSProperties;
}

/** What erases with each way of the eraser: strokes whole, or cut where the eraser passes. */
const ERASER_ICONS: Record<EraserMode, string> = { stroke: "bx-eraser", partial: "bx-cut" };

interface EraserRailProps {
    mode: EraserMode;
    onChange(mode: EraserMode): void;
}

/** The ways the eraser can erase, on the rail that the pen and the highlighter keep their settings on. */
export function EraserRail({ mode, onChange }: EraserRailProps) {
    return (
        <div className="handwriting-rail">
            <OverlayControlGroup vertical titlePosition="right">
                {ERASER_MODES.map((eraserMode) => (
                    <OverlayControlButton
                        key={eraserMode}
                        title={t(`handwriting.eraser_${eraserMode}`)}
                        icon={ERASER_ICONS[eraserMode]}
                        active={mode === eraserMode}
                        onClick={() => onChange(eraserMode)}
                    />
                ))}
            </OverlayControlGroup>
        </div>
    );
}
