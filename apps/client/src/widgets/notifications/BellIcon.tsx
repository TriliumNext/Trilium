import "./BellIcon.css";

import clsx from "clsx";
import { useRef, useState } from "preact/hooks";

import { useUniqueName } from "../react/hooks/dom";

interface BellIconProps {
    /** Draws the bell struck through, for a silent device. */
    silent?: boolean;
    /** The highest progress of the notifications, from 0 to 1, or -1 when none has one. */
    progress?: number;
    /** Whether a notification has an indeterminate progress. */
    hasIndeterminateProgress?: boolean;
    /** Counts the shakes of the bell. The icon shakes each time the count grows. */
    shakes?: number;
    onClick?: () => void;
}

/**
 * The bell of the notification bell: `bx-bell`, or `bx-bell-off` when silent, from boxicons 2.1.4.
 * The 24-unit view box is the em box of the font's glyph, so the icon has the glyph's size and
 * place, and its body and clapper are separate paths that can move on their own. Its interior
 * fills up from the bottom with a known progress, a segment runs clockwise around its outline with
 * an indeterminate one, and it shakes when the bell rings.
 */
export default function BellIcon({
    silent, progress = -1, hasIndeterminateProgress, shakes = 0, onClick
}: BellIconProps) {
    // At 0 the top edge of the clip is on the rim's edge, so the fill stays hidden.
    const hasProgress = progress > 0;
    // The fill fades out at the level of the last progress.
    const lastProgress = useRef(0);
    if (hasProgress) {
        lastProgress.current = progress;
    }
    // The icon shakes until it has shown every shake since it mounted.
    const [ shownShakes, setShownShakes ] = useState(shakes);
    const isShaking = shakes !== shownShakes;
    const outlineId = useUniqueName("bell-icon-outline");
    const body = silent ? SILENT_BODY : BODY;

    return (
        <svg
            className={clsx(
                "tn-icon bell-icon", silent && "is-silent", hasProgress && "has-progress",
                isShaking && "is-shaking"
            )}
            viewBox="0 0 24 24"
            aria-hidden="true"
            onClick={onClick}
            onAnimationEnd={() => setShownShakes(shakes)}
        >
            <path
                className="bell-icon-fill"
                d={silent ? SILENT_INTERIOR : INTERIOR}
                style={{ "--bell-icon-progress": lastProgress.current }}
            />
            <path className="bell-icon-body" d={body} />
            {hasIndeterminateProgress && (
                <>
                    <clipPath id={outlineId}>
                        <path d={body} />
                    </clipPath>
                    <g className="bell-icon-segment" clip-path={`url(#${outlineId})`}>
                        <path d={TRACK} pathLength={TRACK_LENGTH} />
                    </g>
                </>
            )}
            <path className="bell-icon-clapper" d={CLAPPER} />
        </svg>
    );
}

const BODY = "M19 13.586V10c0-3.217-2.185-5.927-5.145-6.742C13.562 2.52 12.846 2 12 "
    + "2s-1.562.52-1.855 1.258C7.185 4.074 5 6.783 5 10v3.586l-1.707 1.707A.996.996 0 0 0 3 "
    + "16v2a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-2a.996.996 0 0 0-.293-.707L19 13.586zM19 "
    + "17H5v-.586l1.707-1.707A.996.996 0 0 0 7 14v-4c0-2.757 2.243-5 5-5s5 2.243 5 5v4c0 "
    + ".266.105.52.293.707L19 16.414V17z";

// Its bottom edge is 1 unit under the rim, so only the rim's edge is antialiased there.
const INTERIOR = "M19 18H5v-1.586l1.707-1.707A.996.996 0 0 0 7 14v-4c0-2.757 2.243-5 5-5s5 "
    + "2.243 5 5v4c0 .266.105.52.293.707L19 16.414V18z";

const SILENT_BODY = "M21 18v-2a.996.996 0 0 0-.293-.707L19 "
    + "13.586V10c0-3.217-2.185-5.927-5.145-6.742C13.562 2.52 12.846 2 12 2s-1.562.52-1.855 "
    + "1.258c-1.323.364-2.463 1.128-3.346 2.127L3.707 2.293 2.293 3.707l18 18 "
    + "1.414-1.414-1.362-1.362A.993.993 0 0 0 21 18zM12 5c2.757 0 5 2.243 5 5v4c0 "
    + ".266.105.52.293.707L19 16.414V17h-.586L8.207 6.793C9.12 5.705 10.471 5 12 5zm-5.293 "
    + "9.707A.996.996 0 0 0 7 14v-2.879L5.068 9.189C5.037 9.457 5 9.724 5 10v3.586l-1.707 "
    + "1.707A.996.996 0 0 0 3 16v2a1 1 0 0 0 1 1h10.879l-2-2H5v-.586l1.707-1.707z";

// Ends under the rim as `INTERIOR` does, and leaves the slash and the gap beside it clear.
const SILENT_INTERIOR = "M12 5c2.757 0 5 2.243 5 5v4c0 .266.105.52.293.707L19 "
    + "16.414V17.586L8.207 6.793C9.12 5.705 10.471 5 12 5zM12.879 18H5v-1.586l1.707-1.707"
    + "A.996.996 0 0 0 7 14v-2.879l5.879 5.879z";

const CLAPPER = "M12 22a2.98 2.98 0 0 0 2.818-2H9.182A2.98 2.98 0 0 0 12 22z";

// The middle line of the outline, clockwise from the top. A stroke 2 units wide along it, with
// round joins, draws the outline of `BODY` but for the top of the handle.
const TRACK = "M12 4A6 6 0 0 1 18 10V14L20 16V18H4V16L6 14V10A6 6 0 0 1 12 4z";
/** The length of `TRACK`, rounded. The dash pattern of the segment adds up to it. */
const TRACK_LENGTH = 52.5;
