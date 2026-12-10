package org.triliumnotes.trilium.boox;

/**
 * When the firmware draws the pen and in what look, from the page's configurations, the pen's
 * contacts and the app's lifecycle. Every call comes on the main thread. It reaches the firmware
 * only through {@link Firmware}, so it has no Android classes and is unit tested.
 */
final class BooxInkController {

    /** How long raw drawing pauses after the pen rests, for the panel to show the WebView. */
    static final int HANDOFF_MS = 300;
    /** Room around a repainted region, in device pixels, for the antialiased edge of a stroke. */
    static final int REPAINT_MARGIN = 4;

    /** The firmware's raw drawing, and the main thread's timer. */
    interface Firmware {
        /** Sets the region and the look of the ink, while raw drawing is off; the first call opens raw drawing. */
        void apply(BooxInkConfig config);

        void setRawDrawingEnabled(boolean enabled);

        /** Shows the WebView's content in {@code region}, in its pixels, over the firmware's ink. */
        void repaint(Box region);

        void schedule(Runnable task, int delayMs);

        void cancel(Runnable task);

        /** Closes raw drawing and drops what {@link #apply} set up. */
        void close();

        /** Writes a line to the debug log. */
        default void log(String message) {
        }
    }

    private final Firmware firmware;
    /** Whether {@link Firmware#apply} has run since the last {@link #close()}. */
    private boolean open;
    /** Whether the page wants the firmware to draw. */
    private boolean enabled;
    /** Whether the activity is paused, which stops the firmware whatever the page wants. */
    private boolean paused;
    /** Whether a pen is on the screen; a new configuration waits for it to lift. */
    private boolean drawing;
    private BooxInkConfig pending;
    /** Whether raw drawing is paused for a handoff, until {@link #resumeAfterHandoff} runs. */
    private boolean handingOff;
    /** Whether a handoff ended with the pen down, so raw drawing resumes once it lifts. */
    private boolean resumeOnPenUp;
    /**
     * The page's last configuration. The firmware keeps one pen for the whole device, so another
     * app that writes replaces its color, width and style while Trilium is paused.
     */
    private BooxInkConfig last;
    private final Runnable resumeAfterHandoff = this::resumeAfterHandoff;

    BooxInkController(Firmware firmware) {
        this.firmware = firmware;
    }

    void configure(BooxInkConfig config) {
        last = config;
        if (drawing) {
            firmware.log("configure waits for the pen to lift: enabled=" + config.enabled);
            pending = config;
            // A pan with the pen's button starts as a pen-down, and the firmware must not draw it.
            if (!config.enabled && enabled && open) {
                enabled = false;
                firmware.setRawDrawingEnabled(false);
            }
        } else {
            apply(config);
        }
    }

    void penDown() {
        drawing = true;
    }

    void penUp() {
        drawing = false;
        boolean resume = resumeOnPenUp;
        resumeOnPenUp = false;
        BooxInkConfig waiting = pending;
        pending = null;
        if (waiting != null) {
            firmware.log("pen lifted, applying the waiting configuration: enabled=" + waiting.enabled);
            apply(waiting);
        } else if (resume && enabled && !paused) {
            firmware.log("pen lifted after a handoff: raw drawing resumes");
            firmware.setRawDrawingEnabled(true);
        }
    }

    /** The state that decides whether the firmware draws, for the debug log. */
    String describe() {
        return "open=" + open + " enabled=" + enabled + " paused=" + paused + " drawing=" + drawing
                + " pending=" + (pending != null) + " handingOff=" + handingOff
                + " resumeOnPenUp=" + resumeOnPenUp;
    }

    /**
     * Replaces the firmware's ink in {@code region}, in pixels of the WebView, with the WebView's
     * content, as a pan does: raw drawing pauses, the region repaints, and raw drawing resumes.
     */
    void handOff(Box region, int viewWidth, int viewHeight) {
        if (!open) return;
        firmware.cancel(resumeAfterHandoff);
        firmware.setRawDrawingEnabled(false);
        firmware.repaint(region.growWithin(REPAINT_MARGIN, viewWidth, viewHeight));
        handingOff = true;
        firmware.schedule(resumeAfterHandoff, HANDOFF_MS);
    }

    /**
     * Leaves the rest of the stroke being written to the page, as when a hold makes a shape of it:
     * raw drawing turns off, {@code region} shows the page's version of the stroke while the pen is
     * still down, and raw drawing resumes once the pen lifts.
     */
    void handOverStroke(Box region, int viewWidth, int viewHeight) {
        if (!open || !drawing) return;
        firmware.cancel(resumeAfterHandoff);
        handingOff = false;
        firmware.setRawDrawingEnabled(false);
        firmware.repaint(region.growWithin(REPAINT_MARGIN, viewWidth, viewHeight));
        resumeOnPenUp = true;
        firmware.log("stroke handed over to the page: " + describe());
    }

    /** Repaints {@code region} of the WebView, in its pixels. */
    void repaint(Box region, int viewWidth, int viewHeight) {
        firmware.repaint(region.growWithin(REPAINT_MARGIN, viewWidth, viewHeight));
    }

    void pause() {
        firmware.log("pause: " + describe());
        paused = true;
        if (open) firmware.setRawDrawingEnabled(false);
    }

    void resume() {
        firmware.log("resume: " + describe());
        paused = false;
        if (last != null) apply(last);
    }

    void close() {
        firmware.cancel(resumeAfterHandoff);
        handingOff = false;
        resumeOnPenUp = false;
        if (open) firmware.close();
        open = false;
        enabled = false;
        drawing = false;
        pending = null;
        last = null;
    }

    private void resumeAfterHandoff() {
        handingOff = false;
        if (drawing) {
            // The plugin tracks no stroke that began during the pause, so none would be handed off.
            firmware.log("handoff ended with the pen down; raw drawing waits for it to lift: " + describe());
            resumeOnPenUp = true;
            return;
        }
        firmware.log("handoff ended: " + describe());
        if (enabled && !paused) firmware.setRawDrawingEnabled(true);
    }

    private void apply(BooxInkConfig config) {
        // The firmware takes a new region and look only while raw drawing is off.
        if (open) firmware.setRawDrawingEnabled(false);
        firmware.apply(config);
        open = true;
        enabled = config.enabled;
        firmware.setRawDrawingEnabled(enabled && !paused);
    }
}
