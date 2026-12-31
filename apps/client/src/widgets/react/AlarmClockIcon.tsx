import "./Icon.css";

import clsx from "clsx";

interface AlarmClockIconProps {
    /** The time that the hands show, in minutes after midnight. */
    time: number;
    className?: string;
}

/** The `bx-alarm` glyph of boxicons as an SVG, sized as an `Icon`, its hands showing `time`. */
export default function AlarmClockIcon({ time, className }: AlarmClockIconProps) {
    const hourRotation = `rotate(${(time % 720) / 2} 12 13)`;
    const minuteRotation = `rotate(${(time % 60) * 6} 12 13)`;
    return (
        <span className={clsx("tn-icon tn-svg-icon", className)}>
            <svg viewBox="0 0 24 24">
                <circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2" />
                <polygon points="17.284 3.707 18.696 2.291 21.706 5.291 20.293 6.708" />
                <polygon points="6.698 3.707 3.708 6.706 2.29 5.294 5.28 2.294" />
                <rect x="11" y="8" width="2" height="6" transform={hourRotation} />
                <rect x="11" y="8" width="2" height="6" transform={minuteRotation} />
            </svg>
        </span>
    );
}
