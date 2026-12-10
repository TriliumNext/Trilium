package org.triliumnotes.trilium.boox;

import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * Draws the stroke being written in a handwriting note with the Boox firmware, through
 * {@link OnyxFirmware}, on a transparent view over the WebView. The firmware reads the pen and
 * renders the ink on its own, the WebView keeps receiving the pen and saves the stroke as it does
 * elsewhere, and once the pen rests {@link BooxInkController#handOff} shows what the WebView has
 * drawn there by then: while the firmware draws, it holds the panel and the WebView's repaints do
 * not reach it.
 *
 * The page sends {@code configure} with what {@link BooxInkConfig} reads. When to draw and in what
 * look is {@link BooxInkController}'s; this class only connects it to Capacitor, the firmware and
 * the pen's touch events.
 */
@CapacitorPlugin(name = "BooxInk")
public class BooxInkPlugin extends Plugin implements BooxInkController.Firmware {

    private static final String TAG = "BooxInk";
    /** A rectangle off the screen, for a configuration without exclusions. */
    private static final int[] NO_EXCLUDE = {-2, -2, -1, -1};

    private final BooxInkController controller = new BooxInkController(this);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final OnyxFirmware firmware = new OnyxFirmware();
    private View overlay;
    /** Whether {@link #apply} has started the screen handwriting. */
    private boolean opened;
    /** Whether the firmware draws the pen right now. */
    private boolean rendering;
    private BooxInkConfig config;
    /** Whether the pen that is down writes: it came down on the paper while the firmware drew. */
    private boolean writing;
    /** What the pen has written since the last handoff, in pixels of the WebView. */
    private Box written;
    private final Runnable handOffWritten = this::handOffWritten;

    /**
     * Registers the plugin on an Onyx device whose firmware draws the pen. The page finds it
     * through {@code Capacitor.isPluginAvailable}.
     */
    public static void register(BridgeActivity activity) {
        boolean onyx = "ONYX".equalsIgnoreCase(Build.MANUFACTURER) || "ONYX".equalsIgnoreCase(Build.BRAND);
        if (onyx && new OnyxFirmware().canDraw()) activity.registerPlugin(BooxInkPlugin.class);
    }

    @Override
    public void load() {
        // Returning false leaves every event to the WebView.
        WebView webView = getBridge().getWebView();
        webView.setOnTouchListener((view, event) -> {
            onPenEvent(event);
            return false;
        });
        // A dialog of the WebView, such as the color picker, takes the window's focus without
        // pausing the activity.
        webView.getViewTreeObserver().addOnWindowFocusChangeListener(focused -> {
            Log.d(TAG, "window focus " + focused);
            if (focused) {
                controller.resume();
            } else {
                controller.pause();
            }
        });
    }

    @PluginMethod
    public void configure(PluginCall call) {
        BooxInkConfig config;
        try {
            config = BooxInkConfig.parse(call.getData());
        } catch (IllegalArgumentException e) {
            call.reject(e.getMessage());
            return;
        }
        runOnUi(call, () -> controller.configure(config));
    }

    /** Repaints the region of the WebView given in CSS pixels, or the whole WebView without one. */
    @PluginMethod
    public void refresh(PluginCall call) {
        JSONObject rect = call.getData().optJSONObject("rect");
        float dpr = (float) call.getData().optDouble("dpr", 1);
        runOnUi(call, () -> {
            WebView webView = getBridge().getWebView();
            if (rect == null) {
                firmware.refreshScreen(webView);
            } else {
                controller.repaint(BooxInkConfig.toDevice(rect, dpr), webView.getWidth(), webView.getHeight());
            }
        });
    }

    /**
     * Shows the page's version of the stroke being written, such as the shape a hold made of it,
     * over the firmware's ink, and leaves the rest of the stroke to the page. The box keeps growing
     * with the pen, so the handoff after pen-up repaints where the rest went.
     */
    @PluginMethod
    public void handOverStroke(PluginCall call) {
        runOnUi(call, () -> {
            if (!writing || written == null || config == null) return;
            WebView webView = getBridge().getWebView();
            int margin = (int) Math.ceil(config.width);
            controller.handOverStroke(written.growWithin(margin, webView.getWidth(), webView.getHeight()),
                    webView.getWidth(), webView.getHeight());
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        runOnUi(call, controller::close);
    }

    @Override
    protected void handleOnPause() {
        controller.pause();
    }

    @Override
    protected void handleOnResume() {
        controller.resume();
    }

    @Override
    protected void handleOnDestroy() {
        controller.close();
    }

    @Override
    public void apply(BooxInkConfig config) {
        WebView webView = getBridge().getWebView();
        if (overlay == null) createOverlay(webView);
        this.config = config;
        if (!opened) {
            firmware.setStrokeStyle(OnyxFirmware.STROKE_STYLE_PENCIL);
            firmware.setPenState(OnyxFirmware.PEN_START);
            opened = true;
        }
        int offsetX = webView.getLeft() - overlay.getLeft();
        int offsetY = webView.getTop() - overlay.getTop();
        int[] limit = toEdges(config.limit.offset(offsetX, offsetY));
        int[] exclude = new int[config.exclude.size() * 4];
        for (int i = 0; i < config.exclude.size(); i++) {
            System.arraycopy(toEdges(config.exclude.get(i).offset(offsetX, offsetY)), 0, exclude, i * 4, 4);
        }
        if (exclude.length == 0) exclude = NO_EXCLUDE;

        firmware.setStrokeStyle(toStrokeStyle(config.stroke));
        firmware.setStrokeColor(config.color);
        firmware.setStrokeWidth(config.width);
        firmware.setRegionLimit(overlay, limit);
        firmware.setRegionExclude(overlay, exclude);
        setRendering(true);
        Log.d(TAG, "configured limit=" + config.limit + " exclude=" + config.exclude.size()
                + " width=" + config.width + " style=" + config.stroke
                + " color=" + Integer.toHexString(config.color)
                + " enabled=" + config.enabled + " refreshMs=" + config.refreshMs);
    }

    @Override
    public void setRawDrawingEnabled(boolean enabled) {
        if (!opened) return;
        setRendering(enabled);
        firmware.resetPenDrawing();
    }

    @Override
    public void repaint(Box region) {
        firmware.repaint(getBridge().getWebView(), region.left, region.top, region.right, region.bottom);
        Log.d(TAG, "repainted " + region);
    }

    @Override
    public void schedule(Runnable task, int delayMs) {
        main.postDelayed(task, delayMs);
    }

    @Override
    public void cancel(Runnable task) {
        main.removeCallbacks(task);
    }

    @Override
    public void log(String message) {
        Log.d(TAG, message);
    }

    @Override
    public void close() {
        main.removeCallbacks(handOffWritten);
        written = null;
        writing = false;
        config = null;
        if (opened) {
            setRawDrawingEnabled(false);
            firmware.setStrokeStyle(OnyxFirmware.STROKE_STYLE_PENCIL);
            firmware.leaveScribbleMode();
            firmware.setPenState(OnyxFirmware.PEN_PAUSE);
            firmware.setPenState(OnyxFirmware.PEN_STOP);
            opened = false;
            rendering = false;
        }
        if (overlay != null) {
            ViewGroup parent = (ViewGroup) overlay.getParent();
            if (parent != null) parent.removeView(overlay);
            overlay = null;
        }
        Log.d(TAG, "closed");
    }

    private void setRendering(boolean enabled) {
        if (rendering == enabled) return;
        if (enabled) {
            firmware.setPenState(OnyxFirmware.PEN_DRAWING);
        } else {
            firmware.leaveScribbleMode();
            firmware.setPenState(OnyxFirmware.PEN_PAUSE);
        }
        rendering = enabled;
    }

    private void onPenEvent(MotionEvent event) {
        int tool = event.getToolType(0);
        if (tool != MotionEvent.TOOL_TYPE_STYLUS && tool != MotionEvent.TOOL_TYPE_ERASER) return;
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                int x = Math.round(event.getX());
                int y = Math.round(event.getY());
                boolean onPaper = config != null && config.takesPenAt(x, y);
                writing = rendering && onPaper && tool == MotionEvent.TOOL_TYPE_STYLUS;
                if (writing) {
                    Log.d(TAG, "pen down at " + x + "," + y + ": the firmware draws");
                } else {
                    // A stroke the WebView draws alone, with its latency.
                    Log.w(TAG, "pen down at " + x + "," + y + " not drawn by the firmware:"
                            + " rendering=" + rendering + " config=" + (config != null)
                            + " configEnabled=" + (config != null && config.enabled)
                            + " onPaper=" + onPaper + " eraser=" + (tool == MotionEvent.TOOL_TYPE_ERASER)
                            + " buttons=" + event.getButtonState() + " " + controller.describe());
                }
                controller.penDown();
                if (writing) {
                    main.removeCallbacks(handOffWritten);
                    extendWritten(event);
                }
                break;
            case MotionEvent.ACTION_MOVE:
                if (writing) extendWritten(event);
                break;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                Log.d(TAG, "pen up writing=" + writing + " rendering=" + rendering);
                if (writing) {
                    extendWritten(event);
                    main.postDelayed(handOffWritten, config.refreshMs);
                }
                writing = false;
                controller.penUp();
                break;
            default:
                break;
        }
    }

    private void extendWritten(MotionEvent event) {
        for (int i = 0; i < event.getHistorySize(); i++) {
            extendWritten(event.getHistoricalX(i), event.getHistoricalY(i));
        }
        extendWritten(event.getX(), event.getY());
    }

    private void extendWritten(float x, float y) {
        Box point = new Box((int) Math.floor(x), (int) Math.floor(y), (int) Math.ceil(x), (int) Math.ceil(y));
        written = written == null ? point : written.union(point);
    }

    private void handOffWritten() {
        Box region = written;
        written = null;
        if (region == null || config == null) return;
        WebView webView = getBridge().getWebView();
        int margin = (int) Math.ceil(config.width);
        Log.d(TAG, "pen-up refresh " + region);
        controller.handOff(region.growWithin(margin, webView.getWidth(), webView.getHeight()),
                webView.getWidth(), webView.getHeight());
    }

    /** A transparent view over the WebView that takes no touches, for the firmware to draw on. */
    private void createOverlay(WebView webView) {
        ViewGroup parent = (ViewGroup) webView.getParent();
        overlay = new View(getContext());
        overlay.setClickable(false);
        overlay.setFocusable(false);
        overlay.setWillNotDraw(true);
        overlay.setBackgroundColor(Color.TRANSPARENT);
        parent.addView(overlay, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    }

    private void runOnUi(PluginCall call, Runnable action) {
        getActivity().runOnUiThread(() -> {
            try {
                action.run();
                call.resolve();
            } catch (Throwable t) {
                Log.e(TAG, call.getMethodName() + " failed", t);
                call.reject(call.getMethodName() + " failed: " + t);
            }
        });
    }

    private static int[] toEdges(Box box) {
        return new int[] {box.left, box.top, box.right, box.bottom};
    }

    private static int toStrokeStyle(BooxInkConfig.Stroke stroke) {
        switch (stroke) {
            case MARKER:
                return OnyxFirmware.STROKE_STYLE_MARKER;
            case PENCIL:
                return OnyxFirmware.STROKE_STYLE_PENCIL;
            default:
                return OnyxFirmware.STROKE_STYLE_FOUNTAIN;
        }
    }
}
