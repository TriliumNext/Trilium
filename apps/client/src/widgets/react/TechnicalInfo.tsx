import "./TechnicalInfo.css";

import clsx from "clsx";
import { useEffect, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { FormListToggleableItem } from "./FormList";

/** How often `TechnicalInfo` shows new figures, in ms. */
const TECHNICAL_INFO_INTERVAL = 500;

/** What a feature has `TechnicalInfo` show of itself. */
export interface TechnicalFigures {
    /** The lines of the feature, shown between the frame rate and the surface. */
    lines: (string | false | undefined)[];
    /** The size of the canvas of the feature, in device pixels. */
    width: number;
    height: number;
    dpr: number;
}

interface TechnicalInfoProps {
    /** Called for every update; nothing is shown while it returns `undefined`. */
    getFigures: () => TechnicalFigures | undefined;
    className?: string;
}

/**
 * The frame rate of the page and the figures of a feature drawn on a canvas, for reports of slow
 * drawing. It stands in the top corner of the nearest positioned ancestor.
 */
export default function TechnicalInfo({ getFigures, className }: TechnicalInfoProps) {
    const [ text, setText ] = useState<string>();
    const getFiguresRef = useRef(getFigures);
    getFiguresRef.current = getFigures;

    useEffect(() => {
        let since = performance.now();
        let last = since;
        let frames = 0;
        let slowestFrame = 0;
        let frame = requestAnimationFrame(function tick(now) {
            frames++;
            slowestFrame = Math.max(slowestFrame, now - last);
            last = now;
            const figures = now - since >= TECHNICAL_INFO_INTERVAL ? getFiguresRef.current() : undefined;
            if (figures) {
                const { width, height, dpr } = figures;
                setText([
                    t("technical_info.fps", { fps: Math.round(frames * 1000 / (now - since)) }),
                    t("technical_info.slowest_frame", { time: slowestFrame.toFixed(1) }),
                    ...figures.lines,
                    t("technical_info.surface", { width, height, ratio: dpr })
                ].filter(Boolean).join("\n"));
                since = now;
                frames = 0;
                slowestFrame = 0;
            }
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, []);

    return text === undefined ? null : <div className={clsx("technical-info", className)}>{text}</div>;
}

/** The menu item that shows or hides `TechnicalInfo`. */
export function TechnicalInfoToggle({ shown, onChange }: { shown: boolean; onChange(shown: boolean): void }) {
    return (
        <FormListToggleableItem
            icon="bx bx-chip"
            title={t("technical_info.title")}
            currentValue={shown}
            onChange={onChange}
        />
    );
}

/** Whether `TechnicalInfo` is shown, until the page is reloaded. */
let technicalInfoShown = false;

/** Whether `TechnicalInfo` is shown, and the function that shows or hides it in every feature that has it. */
export function useTechnicalInfoShown(): [ boolean, (shown: boolean) => void ] {
    const [ shown, setShown ] = useState(technicalInfoShown);
    return [ shown, (newValue) => {
        technicalInfoShown = newValue;
        setShown(newValue);
    } ];
}
