import "./InkRails.css";

import type { ComponentChildren, CSSProperties } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import options from "../../../services/options";
import { DEFAULT_COLOR_PALETTE } from "../../react/ColorPicker";
import { useSpacedUpdate } from "../../react/hooks/dom";
import { useTriliumOption } from "../../react/hooks/options";
import OverlayControlGroup, { OverlayControlButton } from "../../react/OverlayControlGroup";
import { AUTO_COLOR, type InkTool } from "./ink_document";
import type { WritingHand } from "./HandwritingToolbar";
import { ERASER_MODES, type EraserMode, PEN_NEAR_TIME } from "./ink_surface";

export interface InkSettings {
    color: string;
    size: number;
    /** The color last picked in the browser's color picker, which the custom color swatch keeps. */
    customColor?: string;
}

/** The names of the hues of `DEFAULT_COLOR_PALETTE`, the colors that a note can be given. */
const HUE_NAMES = [
    "red", "orange", "yellow", "light_green", "green", "aquamarine", "cyan", "light_blue", "blue", "purple", "pink"
];

/** The three thicknesses each tool offers, the middle one its default. */
const INK_SIZES: Record<InkTool, number[]> = {
    pen: [ 1.5, 3, 6 ],
    highlighter: [ 2, 4, 8 ]
};
const SIZE_NAMES = [ "fine", "medium", "bold" ];
/** The color of `AUTO_COLOR` ink, which Handwriting.css also gives the surface. */
const AUTO_INK_CSS_COLOR = "var(--handwriting-ink-color, var(--main-text-color))";

export const DEFAULT_INK_SETTINGS: Record<InkTool, InkSettings> = {
    pen: { color: AUTO_COLOR, size: INK_SIZES.pen[1] },
    highlighter: { color: DEFAULT_COLOR_PALETTE[HUE_NAMES.indexOf("yellow")], size: INK_SIZES.highlighter[1] }
};
export const MIN_SIZE = 1;
export const MAX_SIZE = 12;
export const SIZE_STEP = 0.5;

interface InkRailProps {
    tool: InkTool;
    /** The color, or `undefined` for strokes of several colors, which marks none. */
    color: string | undefined;
    size: number;
    customColor: string | undefined;
    /** The colors both tools offer, from `useInkPalette()`. */
    palette: string[];
    /** The hand that writes, whose side of the note the rail keeps away from. */
    hand: WritingHand;
    onChange(changes: Partial<InkSettings>): void;
}

/**
 * The color and the thickness of the pen or the highlighter, on a rail down the side of the note:
 * steps and the value of the thickness, its three presets, then the colors. The custom color
 * swatch applies `customColor`, and opens the color picker when that color is in use or unset.
 */
export function InkRail({ tool, color, size, customColor, palette, hand, onChange }: InkRailProps) {
    const customInputRef = useRef<HTMLInputElement>(null);
    const sizes = INK_SIZES[tool];
    const colors = useMemo(() => [ ...(tool === "pen" ? [ AUTO_COLOR ] : []), ...palette ], [ tool, palette ]);
    const isCustomColor = color !== undefined && !colors.includes(color);
    const swatchColor = isCustomColor ? color : customColor;
    const setSize = (newSize: number) => onChange({ size: Math.min(MAX_SIZE, Math.max(MIN_SIZE, newSize)) });

    return (
        <Rail>
            <OverlayControlGroup vertical titlePosition={titlePositionFor(hand)}>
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
                    onClick={() => setSize(sizes[1])}
                />
                <OverlayControlButton
                    title={t("handwriting.thinner")}
                    icon="bx-minus"
                    shortcut="["
                    disabled={size <= MIN_SIZE}
                    onClick={() => setSize(size - SIZE_STEP)}
                />
            </OverlayControlGroup>

            <OverlayControlGroup vertical titlePosition={titlePositionFor(hand)}>
                {sizes.map((presetSize, index) => (
                    <OverlayControlButton
                        key={presetSize}
                        aria-label={t(`handwriting.size_${SIZE_NAMES[index]}`)}
                        text={<span className="handwriting-dot" style={dotStyle(4 + index * 5)} />}
                        active={size === presetSize}
                        onClick={() => setSize(presetSize)}
                    />
                ))}
            </OverlayControlGroup>

            <OverlayControlGroup vertical titlePosition={titlePositionFor(hand)}>
                {colors.map((preset) => (
                    <OverlayControlButton
                        key={preset}
                        aria-label={getColorName(preset)}
                        text={<span className="handwriting-swatch" style={swatchStyle(preset)} />}
                        active={color === preset}
                        onClick={() => onChange({ color: preset })}
                    />
                ))}
                <OverlayControlButton
                    title={t("handwriting.color_custom")}
                    text={<span className="handwriting-swatch handwriting-swatch-custom" style={swatchColor ? swatchStyle(swatchColor) : undefined} />}
                    active={isCustomColor}
                    onClick={() => {
                        if (customColor && swatchColor !== color) onChange({ color: customColor });
                        else customInputRef.current?.click();
                    }}
                />
            </OverlayControlGroup>

            {/* The browser's own color picker, which the custom color button opens. */}
            <input
                ref={customInputRef}
                type="color"
                className="handwriting-custom-color"
                value={swatchColor?.startsWith("#") ? swatchColor : "#000000"}
                onChange={(e) => onChange({ color: e.currentTarget.value, customColor: e.currentTarget.value })}
                tabIndex={-1}
                aria-hidden="true"
            />
        </Rail>
    );
}

/** The name of a color of the rail: the text color and the colors of notes have one, any other shows its value. */
function getColorName(color: string) {
    if (color === AUTO_COLOR) return t("handwriting.color_text");
    const hue = DEFAULT_COLOR_PALETTE.indexOf(color);
    return hue >= 0 ? t(`handwriting.color_${HUE_NAMES[hue]}`) : color;
}

/** The tooltips of a rail open toward the middle of the note: a left hand puts the rail on the right edge. */
function titlePositionFor(hand: WritingHand) {
    return hand === "left" ? "left" : "right";
}

function swatchStyle(color: string): CSSProperties {
    return { "--swatch-color": color === AUTO_COLOR ? AUTO_INK_CSS_COLOR : color } as CSSProperties;
}

function dotStyle(diameter: number): CSSProperties {
    return { "--dot-size": `${diameter}px` } as CSSProperties;
}

/** What erases with each way of the eraser: strokes whole, or cut where the eraser passes. */
const ERASER_ICONS: Record<EraserMode, string> = { stroke: "bx-eraser", partial: "bx-cut" };

interface EraserRailProps {
    mode: EraserMode;
    hand: WritingHand;
    onChange(mode: EraserMode): void;
}

/** The ways the eraser can erase, on the rail that the pen and the highlighter keep their settings on. */
export function EraserRail({ mode, hand, onChange }: EraserRailProps) {
    return (
        <Rail>
            <OverlayControlGroup vertical titlePosition={titlePositionFor(hand)}>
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
        </Rail>
    );
}

/**
 * A rail down the side of the note. A finger on it presses nothing while it counts as a palm, as
 * on the surface: when it lands while a pen is near or another palm rests on the rail, or when a
 * pen comes near before it is lifted.
 */
function Rail({ children }: { children: ComponentChildren }) {
    const railRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const rail = railRef.current;
        if (!rail) return;
        const abort = new AbortController();
        const touches = new Set<number>();
        const palms = new Set<number>();
        let lastPenAt = -Infinity;
        let swallowsClick = false;

        const notePen = (e: PointerEvent) => {
            if (e.pointerType !== "pen") return;
            lastPenAt = performance.now();
            for (const pointerId of touches) palms.add(pointerId);
        };
        document.addEventListener("pointerdown", notePen, { capture: true, signal: abort.signal });
        document.addEventListener("pointermove", notePen, { capture: true, signal: abort.signal });

        const listener = { capture: true, signal: abort.signal };
        rail.addEventListener("pointerdown", (e) => {
            if (e.pointerType !== "touch") return;
            swallowsClick = false;
            touches.add(e.pointerId);
            if (performance.now() - lastPenAt < PEN_NEAR_TIME || palms.size > 0) palms.add(e.pointerId);
        }, listener);
        const onTouchEnd = (e: PointerEvent) => {
            if (e.pointerType !== "touch") return;
            swallowsClick = palms.has(e.pointerId);
            touches.delete(e.pointerId);
            palms.delete(e.pointerId);
        };
        rail.addEventListener("pointerup", onTouchEnd, listener);
        rail.addEventListener("pointercancel", onTouchEnd, listener);
        rail.addEventListener("click", (e) => {
            if (swallowsClick) {
                e.preventDefault();
                e.stopPropagation();
            }
            swallowsClick = false;
        }, listener);
        return () => abort.abort();
    }, []);

    return <div ref={railRef} className="handwriting-rail">{children}</div>;
}

/**
 * The color and the thickness of each tool, kept in the `handwritingInkSettings` option of this
 * device. A change shows at once, and is saved at most twice a second and when the note closes.
 * Only the changes made here are kept until then, over the latest saved settings, so a save by
 * another handwriting note open beside this one does not undo them.
 */
export function useInkSettings(): [ Record<InkTool, InkSettings>, (tool: InkTool, changes: Partial<InkSettings>) => void ] {
    const [ saved, save ] = useTriliumOption("handwritingInkSettings");
    const [ pending, setPending ] = useState<InkChanges>({});
    const pendingRef = useRef(pending);
    const settings = useMemo(() => withChanges(parseInkSettings(saved), pending), [ saved, pending ]);
    const spacedUpdate = useSpacedUpdate(() => {
        const changes = pendingRef.current;
        pendingRef.current = {};
        setPending(pendingRef.current);
        const latest = parseInkSettings(options.get("handwritingInkSettings"));
        return save(JSON.stringify(withChanges(latest, changes)));
    }, SAVE_INTERVAL);

    useEffect(() => () => void spacedUpdate.updateNowIfNecessary(), [ spacedUpdate ]);

    return [ settings, (tool, changes) => {
        pendingRef.current = { ...pendingRef.current, [tool]: { ...pendingRef.current[tool], ...changes } };
        setPending(pendingRef.current);
        spacedUpdate.scheduleUpdate();
    } ];
}

/** How often, in milliseconds, a tool's color or thickness is saved while it keeps changing. */
const SAVE_INTERVAL = 500;

/** Changes to the settings of some of the tools. */
type InkChanges = Partial<Record<InkTool, Partial<InkSettings>>>;

function withChanges(settings: Record<InkTool, InkSettings>, changes: InkChanges): Record<InkTool, InkSettings> {
    return {
        pen: { ...settings.pen, ...changes.pen },
        highlighter: { ...settings.highlighter, ...changes.highlighter }
    };
}

/**
 * Reads the `handwritingInkSettings` option: the color and the thickness of each tool, with
 * `DEFAULT_INK_SETTINGS` in place of any that is missing or unusable.
 */
export function parseInkSettings(raw: string): Record<InkTool, InkSettings> {
    let saved: unknown;
    try {
        saved = JSON.parse(raw);
    } catch {
        saved = undefined;
    }
    const read = (tool: InkTool): InkSettings => {
        const defaults = DEFAULT_INK_SETTINGS[tool];
        const value = isRecord(saved) ? saved[tool] : undefined;
        if (!isRecord(value)) return defaults;
        const { color, size, customColor } = value;
        return {
            color: typeof color === "string" && color ? color : defaults.color,
            size: typeof size === "number" && size >= MIN_SIZE && size <= MAX_SIZE ? size : defaults.size,
            ...(typeof customColor === "string" && customColor && { customColor })
        };
    };
    return { pen: read("pen"), highlighter: read("highlighter") };
}

/** The colors that the pen and the highlighter offer, from the `handwritingColors` option. */
export function useInkPalette() {
    const [ saved ] = useTriliumOption("handwritingColors");
    return useMemo(() => parseInkPalette(saved), [ saved ]);
}

/**
 * Reads the `handwritingColors` option: a JSON list of `#rrggbb` colors, in lower case and without
 * repeats. An empty list gives no colors. An unset or unreadable option, or a list without a single
 * usable color, gives the colors of notes, `DEFAULT_COLOR_PALETTE`.
 */
export function parseInkPalette(raw: string): string[] {
    let saved: unknown;
    try {
        saved = JSON.parse(raw);
    } catch {
        saved = undefined;
    }
    if (!Array.isArray(saved)) return DEFAULT_COLOR_PALETTE;
    if (!saved.length) return [];
    const colors = saved.filter((color): color is string =>
        typeof color === "string" && HEX_COLOR.test(color));
    const palette = [ ...new Set(colors.map((color) => color.toLowerCase())) ];
    return palette.length ? palette : DEFAULT_COLOR_PALETTE;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
