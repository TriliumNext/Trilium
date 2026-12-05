import "./PreviewSlider.css";

import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import Slider from "./Slider";

interface PreviewSliderProps {
    /** Names the slider for assistive technology. */
    label: string;
    value: number;
    /** Receives the value once the slider is let go, or on each step of a key. */
    onChange(value: number): void;
    /** Returns what shows the effect of `value`, drawn above the slider and updated while it moves. */
    renderPreview(value: number): ComponentChildren;
    /** Returns the text shown beside the slider. Left out, the value itself. */
    formatValue?(value: number): string;
    min?: number;
    max?: number;
    step?: number;
    className?: string;
}

/**
 * A slider with a preview of its value above it and the value beside it. The preview follows a drag,
 * and `onChange` runs only when the slider is let go, so a value saved as an option is written once.
 *
 * Inside a `Menu`, wrap it in `FormListCustomItem`: the menu's keys enter at the slider, which keeps
 * Left, Right, Home, End, Page Up and Page Down, and a click on it leaves the menu open.
 */
export default function PreviewSlider({
    label, value, onChange, renderPreview, formatValue = String, min = 0, max = 100, step = 1, className
}: PreviewSliderProps) {
    const [ draft, setDraft ] = useState(value);
    useEffect(() => setDraft(value), [ value ]);

    // `onChange` of a Preact input listens to `input`, so the release is the native `change` event.
    const rootRef = useRef<HTMLDivElement>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const commit = (e: Event) => {
            const committed = (e.target as HTMLInputElement).valueAsNumber;
            if (Number.isFinite(committed)) onChangeRef.current(committed);
        };
        root.addEventListener("change", commit);
        return () => root.removeEventListener("change", commit);
    }, []);

    return (
        <div
            ref={rootRef}
            className={clsx("preview-slider", className)}
            // A `Menu` closes on a click on an input in its row.
            onClick={(e) => e.stopPropagation()}
        >
            <div className="preview-slider-preview">{renderPreview(draft)}</div>
            <div className="preview-slider-row">
                <Slider aria-label={label} tabIndex={0} value={draft} min={min} max={max} step={step} onChange={setDraft} />
                <span className="preview-slider-value">{formatValue(draft)}</span>
            </div>
        </div>
    );
}
