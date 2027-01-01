package org.triliumnotes.trilium;

import android.view.MotionEvent;

import java.util.Collections;
import java.util.List;

/**
 * Decides which pointer of a touch sequence erases: a pen that comes down on the paper of a
 * handwriting note with its side button held, until it lifts. No Android classes besides the
 * constants of {@link MotionEvent}, so it is unit-tested.
 */
final class StylusButtonEraser {

    static final int NO_POINTER = -1;

    /** The side button: {@code BUTTON_SECONDARY} is how some devices report it. */
    static final int SIDE_BUTTON = MotionEvent.BUTTON_STYLUS_PRIMARY | MotionEvent.BUTTON_SECONDARY;

    /** An area of the WebView, in its pixels. */
    static final class Area {

        private final float left;
        private final float top;
        private final float right;
        private final float bottom;

        Area(float left, float top, float right, float bottom) {
            this.left = left;
            this.top = top;
            this.right = right;
            this.bottom = bottom;
        }

        boolean contains(float x, float y) {
            return x >= left && x < right && y >= top && y < bottom;
        }
    }

    /** Set from the plugin's thread, read on the main thread. */
    private volatile List<Area> papers = Collections.emptyList();
    private int erasingPointer = NO_POINTER;
    private boolean hoverErasing;

    void setPapers(List<Area> papers) {
        this.papers = papers;
    }

    /**
     * Returns the ID of the pointer that erases during this event, or {@link #NO_POINTER}. Takes
     * every touch event in order; the pointer and its position are those of the event's action.
     */
    int track(int actionMasked, int pointerId, int toolType, int buttonState, float x, float y) {
        switch (actionMasked) {
            case MotionEvent.ACTION_DOWN:
                erasingPointer = NO_POINTER;
                // Falls through: a pen can also come down after a finger.
            case MotionEvent.ACTION_POINTER_DOWN:
                if (erasingPointer == NO_POINTER && toolType == MotionEvent.TOOL_TYPE_STYLUS
                        && (buttonState & SIDE_BUTTON) != 0 && isOnPaper(x, y)) {
                    erasingPointer = pointerId;
                }
                return erasingPointer;
            case MotionEvent.ACTION_POINTER_UP:
                return pointerId == erasingPointer ? release() : erasingPointer;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                return release();
            default:
                return erasingPointer;
        }
    }

    /**
     * Returns whether a pen hovers over the paper with its side button held. Takes every generic
     * motion event in order.
     */
    boolean trackHover(int actionMasked, int toolType, int buttonState, float x, float y) {
        if (actionMasked != MotionEvent.ACTION_HOVER_ENTER
                && actionMasked != MotionEvent.ACTION_HOVER_MOVE) return false;
        hoverErasing = toolType == MotionEvent.TOOL_TYPE_STYLUS
                && (buttonState & SIDE_BUTTON) != 0 && isOnPaper(x, y);
        return hoverErasing;
    }

    /** Returns whether this event ends a hover that erased up to now, such as a pen moved away. */
    boolean endsHoverErasing(int actionMasked) {
        if (actionMasked != MotionEvent.ACTION_HOVER_EXIT || !hoverErasing) return false;
        hoverErasing = false;
        return true;
    }

    private int release() {
        int released = erasingPointer;
        erasingPointer = NO_POINTER;
        return released;
    }

    private boolean isOnPaper(float x, float y) {
        for (Area paper : papers) {
            if (paper.contains(x, y)) return true;
        }
        return false;
    }
}
