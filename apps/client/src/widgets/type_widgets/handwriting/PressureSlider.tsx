import "./PressureSlider.css";

import { useMemo } from "preact/hooks";

import { t } from "../../../services/i18n";
import PreviewSlider from "../../react/PreviewSlider";
import { AUTO_COLOR, createStroke, getStrokeSvgPath } from "./ink_document";

interface PressureSliderProps {
    value: number;
    onChange(value: number): void;
}

/** The pressure sensitivity as a slider over a sample stroke drawn with it. */
export function PressureSlider({ value, onChange }: PressureSliderProps) {
    return (
        <PreviewSlider
            className="handwriting-pressure-slider"
            label={t("handwriting.pressure_sensitivity")}
            value={value}
            step={5}
            onChange={onChange}
            renderPreview={(sensitivity) => <PressureSample sensitivity={sensitivity} />}
        />
    );
}

/** The sample stroke of `PressureSlider`: a wave pressed lightly at its ends and hardest in its middle. */
const PRESSURE_SAMPLE_POINTS = buildPressureSample();
const PRESSURE_SAMPLE_SIZE = 4;

function PressureSample({ sensitivity }: { sensitivity: number }) {
    const d = useMemo(() => getStrokeSvgPath(createStroke({
        tool: "pen",
        color: AUTO_COLOR,
        size: PRESSURE_SAMPLE_SIZE,
        simulatePressure: false,
        points: PRESSURE_SAMPLE_POINTS,
        sensitivity,
        order: 0
    })), [ sensitivity ]);
    return <svg viewBox="0 0 200 40" aria-hidden="true"><path d={d} /></svg>;
}

function buildPressureSample() {
    const points: number[] = [];
    const count = 48;
    for (let i = 0; i <= count; i++) {
        const progress = i / count;
        points.push(
            10 + 180 * progress,
            20 + 10 * Math.sin(progress * 2 * Math.PI),
            0.1 + 0.9 * Math.sin(progress * Math.PI)
        );
    }
    return points;
}
