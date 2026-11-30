import "./TechnicalInfo.css";

import type { RefObject } from "preact";
import { useEffect, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import type InkSurface from "./ink_surface";
import type { InkStats } from "./ink_surface";

/** How often `TechnicalInfo` shows new figures, in ms. */
const TECHNICAL_INFO_INTERVAL = 500;

interface TechnicalFigures extends InkStats {
    fps: number;
    /** The longest time between two animation frames, in ms. */
    slowestFrame: number;
}

/** The frame rate of the page and figures of the surface, for reports of slow drawing. */
export default function TechnicalInfo({ surfaceRef }: { surfaceRef: RefObject<InkSurface | undefined> }) {
    const [ figures, setFigures ] = useState<TechnicalFigures>();

    useEffect(() => {
        let since = performance.now();
        let last = since;
        let frames = 0;
        let slowestFrame = 0;
        let frame = requestAnimationFrame(function tick(now) {
            frames++;
            slowestFrame = Math.max(slowestFrame, now - last);
            last = now;
            const stats = now - since >= TECHNICAL_INFO_INTERVAL ? surfaceRef.current?.getStats() : undefined;
            if (stats) {
                setFigures({ ...stats, fps: frames * 1000 / (now - since), slowestFrame });
                since = now;
                frames = 0;
                slowestFrame = 0;
            }
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [ surfaceRef ]);

    if (!figures) return null;
    const { width, height, dpr, strokeDrawTime } = figures;
    return (
        <div className="handwriting-technical-info">
            {[
                t("handwriting.technical_info_fps", { fps: Math.round(figures.fps) }),
                t("handwriting.technical_info_slowest_frame", { time: figures.slowestFrame.toFixed(1) }),
                strokeDrawTime !== undefined
                    && t("handwriting.technical_info_stroke", { time: strokeDrawTime.toFixed(2) }),
                t("handwriting.technical_info_strokes", { count: figures.strokes }),
                t("handwriting.technical_info_tiles", { count: figures.tiles }),
                t("handwriting.technical_info_surface", { width, height, ratio: dpr })
            ].filter(Boolean).join("\n")}
        </div>
    );
}

/** Whether handwriting notes show `TechnicalInfo`, until the page is reloaded. */
let technicalInfoShown = false;

/** Whether `TechnicalInfo` is shown, and the function that shows or hides it in every handwriting note. */
export function useTechnicalInfoShown(): [ boolean, (shown: boolean) => void ] {
    const [ shown, setShown ] = useState(technicalInfoShown);
    return [ shown, (newValue) => {
        technicalInfoShown = newValue;
        setShown(newValue);
    } ];
}
