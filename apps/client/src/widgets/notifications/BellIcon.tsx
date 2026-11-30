import "./BellIcon.css";

import clsx from "clsx";

interface BellIconProps {
    /** Draws the bell struck through, for a silent device. */
    silent?: boolean;
    /** The highest progress of the notifications, from 0 to 1, or -1 when none has one. */
    progress?: number;
    /** Whether a notification has an indeterminate progress. */
    hasIndeterminateProgress?: boolean;
}

/**
 * The bell of the notification bell: `bx-bell`, or `bx-bell-off` when silent, from boxicons 2.1.4.
 * The 24-unit view box is the em box of the font's glyph, so the icon has the glyph's size and
 * place, and its body and clapper are separate paths that can move on their own.
 */
export default function BellIcon({ silent }: BellIconProps) {
    return (
        <svg
            className={clsx("tn-icon bell-icon", silent && "is-silent")}
            viewBox="0 0 24 24"
            aria-hidden="true"
        >
            <path className="bell-icon-body" d={silent ? SILENT_BODY : BODY} />
            <path className="bell-icon-clapper" d={CLAPPER} />
        </svg>
    );
}

const BODY = "M19 13.586V10c0-3.217-2.185-5.927-5.145-6.742C13.562 2.52 12.846 2 12 "
    + "2s-1.562.52-1.855 1.258C7.185 4.074 5 6.783 5 10v3.586l-1.707 1.707A.996.996 0 0 0 3 "
    + "16v2a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-2a.996.996 0 0 0-.293-.707L19 13.586zM19 "
    + "17H5v-.586l1.707-1.707A.996.996 0 0 0 7 14v-4c0-2.757 2.243-5 5-5s5 2.243 5 5v4c0 "
    + ".266.105.52.293.707L19 16.414V17z";

const SILENT_BODY = "M21 18v-2a.996.996 0 0 0-.293-.707L19 "
    + "13.586V10c0-3.217-2.185-5.927-5.145-6.742C13.562 2.52 12.846 2 12 2s-1.562.52-1.855 "
    + "1.258c-1.323.364-2.463 1.128-3.346 2.127L3.707 2.293 2.293 3.707l18 18 "
    + "1.414-1.414-1.362-1.362A.993.993 0 0 0 21 18zM12 5c2.757 0 5 2.243 5 5v4c0 "
    + ".266.105.52.293.707L19 16.414V17h-.586L8.207 6.793C9.12 5.705 10.471 5 12 5zm-5.293 "
    + "9.707A.996.996 0 0 0 7 14v-2.879L5.068 9.189C5.037 9.457 5 9.724 5 10v3.586l-1.707 "
    + "1.707A.996.996 0 0 0 3 16v2a1 1 0 0 0 1 1h10.879l-2-2H5v-.586l1.707-1.707z";

const CLAPPER = "M12 22a2.98 2.98 0 0 0 2.818-2H9.182A2.98 2.98 0 0 0 12 22z";
