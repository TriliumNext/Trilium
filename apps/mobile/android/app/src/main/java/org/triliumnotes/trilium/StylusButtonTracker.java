package org.triliumnotes.trilium;

/**
 * Tracks whether a stylus button makes the pen erase, from the parts of an Android
 * {@code MotionEvent} that {@link StylusButtonBridge} reads. Holds no Android classes, so it
 * runs in plain JVM unit tests.
 *
 * <p>The side button (barrel/secondary) and the eraser end of the pen feed one state; only
 * changes of the effective state are reported. The state follows the button itself rather than
 * pointer contact, because Android sends {@code ACTION_HOVER_EXIT} just before {@code ACTION_DOWN}
 * with the button still held.
 */
final class StylusButtonTracker {

    enum Source { BARREL, ERASER }

    interface Listener {
        /** Called when the effective erasing state changes; {@code source} is null when it ends. */
        void onPenErasing(boolean erasing, Source source);
    }

    private final Listener listener;
    private boolean erasing;
    private Source source;

    StylusButtonTracker(Listener listener) {
        this.listener = listener;
    }

    /**
     * Feeds one MotionEvent's stylus-relevant fields.
     *
     * @param stylusTool     whether the event's tool is {@code TOOL_TYPE_STYLUS}
     * @param eraserTool     whether the event's tool is {@code TOOL_TYPE_ERASER}
     * @param sideButtonDown whether a stylus side/barrel button is held
     * @param forceEnd       whether the event ends erasing regardless of a held button (cancel or
     *                       the eraser end lifting)
     */
    void observe(boolean stylusTool, boolean eraserTool, boolean sideButtonDown, boolean forceEnd) {
        if (!stylusTool && !eraserTool) return;
        boolean nextErasing = !forceEnd && (sideButtonDown || eraserTool);
        Source nextSource = nextErasing ? (eraserTool ? Source.ERASER : Source.BARREL) : null;
        if (nextErasing == erasing && nextSource == source) return;
        erasing = nextErasing;
        source = nextSource;
        listener.onPenErasing(erasing, source);
    }

    /** Ends any erase in progress, such as when the app pauses or the page reloads. */
    void reset() {
        if (!erasing) {
            source = null;
            return;
        }
        erasing = false;
        source = null;
        listener.onPenErasing(false, null);
    }
}
