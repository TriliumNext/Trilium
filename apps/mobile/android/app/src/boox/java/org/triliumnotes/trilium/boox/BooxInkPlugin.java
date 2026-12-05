package org.triliumnotes.trilium.boox;

import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.RectF;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.onyx.android.sdk.api.device.epd.EpdController;
import com.onyx.android.sdk.api.device.epd.UpdateMode;
import com.onyx.android.sdk.data.note.TouchPoint;
import com.onyx.android.sdk.pen.RawInputCallback;
import com.onyx.android.sdk.pen.TouchHelper;
import com.onyx.android.sdk.pen.data.TouchPointList;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Draws the stroke being written in a handwriting note with the Boox firmware, through the Onyx Pen
 * SDK's {@link TouchHelper}, on a transparent view over the WebView. The firmware renders the ink
 * on its own ({@code FEATURE_SF_TOUCH_RENDER}), the WebView keeps receiving the pen and saves the
 * stroke as it does elsewhere, and once the pen rests the SDK calls
 * {@link RawInputCallback#onPenUpRefresh}, where {@link BooxInkController#handOff} shows what the
 * WebView has drawn there by then: while raw drawing is on, the firmware holds the panel and the
 * WebView's repaints do not reach it, and {@link EpdController#handwritingRepaint} refreshes
 * without color.
 *
 * The page sends {@code configure} with what {@link BooxInkConfig} reads. When to draw and in what
 * look is {@link BooxInkController}'s; this class only connects it to Capacitor and the SDK.
 */
@CapacitorPlugin(name = "BooxInk")
public class BooxInkPlugin extends Plugin implements BooxInkController.Firmware {

    private static final String TAG = "BooxInk";
    /** A rectangle off the screen: the SDK keeps the previous exclusions when the list is empty. */
    private static final Rect NO_EXCLUDE = new Rect(-2, -2, -1, -1);

    private final BooxInkController controller = new BooxInkController(this);
    private final Handler main = new Handler(Looper.getMainLooper());
    private View overlay;
    private TouchHelper helper;

    private final RawInputCallback callback = new RawInputCallback() {
        @Override
        public void onBeginRawDrawing(boolean shortcut, TouchPoint point) {
            Log.d(TAG, "pen down");
            main.post(controller::penDown);
        }

        @Override
        public void onEndRawDrawing(boolean shortcut, TouchPoint point) {
            Log.d(TAG, "pen up");
            main.post(controller::penUp);
        }

        @Override
        public void onRawDrawingTouchPointMoveReceived(TouchPoint point) {
        }

        @Override
        public void onRawDrawingTouchPointListReceived(TouchPointList points) {
            Log.d(TAG, "stroke of " + points.size() + " points");
        }

        @Override
        public void onBeginRawErasing(boolean shortcut, TouchPoint point) {
            main.post(controller::penDown);
        }

        @Override
        public void onEndRawErasing(boolean shortcut, TouchPoint point) {
            main.post(controller::penUp);
        }

        @Override
        public void onRawErasingTouchPointMoveReceived(TouchPoint point) {
        }

        @Override
        public void onRawErasingTouchPointListReceived(TouchPointList points) {
        }

        @Override
        public void onPenActive(TouchPoint point) {
        }

        @Override
        public void onPenUpRefresh(RectF rect) {
            Log.d(TAG, "pen-up refresh " + rect);
            if (rect == null) return;
            main.post(() -> {
                if (overlay == null) return;
                WebView webView = getBridge().getWebView();
                Box region = new Box(
                        (int) Math.floor(rect.left), (int) Math.floor(rect.top),
                        (int) Math.ceil(rect.right), (int) Math.ceil(rect.bottom))
                        .offset(overlay.getLeft() - webView.getLeft(), overlay.getTop() - webView.getTop());
                controller.handOff(region, webView.getWidth(), webView.getHeight());
            });
        }
    };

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
                EpdController.refreshScreen(webView, UpdateMode.GU);
            } else {
                controller.repaint(BooxInkConfig.toDevice(rect, dpr), webView.getWidth(), webView.getHeight());
            }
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
        boolean opening = helper == null;
        if (opening) {
            helper = TouchHelper.create(overlay, TouchHelper.FEATURE_SF_TOUCH_RENDER, callback);
            boolean debuggable = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            helper.debugLog(debuggable);
            // The firmware reads the pen itself; a listener on the overlay would take it from the WebView.
            helper.setTouchListenerEnabled(false);
            overlay.setOnTouchListener(null);
            helper.enableFingerTouch(false);
            helper.setPenUpRefreshEnabled(true);
        }
        int offsetX = webView.getLeft() - overlay.getLeft();
        int offsetY = webView.getTop() - overlay.getTop();
        Rect limit = toRect(config.limit.offset(offsetX, offsetY));
        List<Rect> exclude = new ArrayList<>();
        for (Box box : config.exclude) exclude.add(toRect(box.offset(offsetX, offsetY)));
        if (exclude.isEmpty()) exclude.add(NO_EXCLUDE);

        helper.setStrokeStyle(toStrokeStyle(config.stroke)).setStrokeWidth(config.width).setStrokeColor(config.color);
        helper.setLimitRect(limit, exclude);
        helper.setPenUpRefreshTimeMs(config.refreshMs);
        if (opening) helper.openRawDrawing();
        helper.setRawDrawingRenderEnabled(true);
        Log.d(TAG, "configured limit=" + limit + " exclude=" + exclude.size() + " width=" + config.width
                + " style=" + config.stroke + " color=" + Integer.toHexString(config.color)
                + " enabled=" + config.enabled + " refreshMs=" + config.refreshMs);
    }

    @Override
    public void setRawDrawingEnabled(boolean enabled) {
        if (helper != null) helper.setRawDrawingEnabled(enabled);
    }

    @Override
    public void repaint(Box region) {
        EpdController.invalidate(getBridge().getWebView(), region.left, region.top, region.right, region.bottom,
                UpdateMode.GU);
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
    public void close() {
        if (helper != null) {
            helper.setRawDrawingEnabled(false);
            helper.closeRawDrawing();
            helper = null;
        }
        if (overlay != null) {
            ViewGroup parent = (ViewGroup) overlay.getParent();
            if (parent != null) parent.removeView(overlay);
            overlay = null;
        }
        Log.d(TAG, "closed");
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

    private static Rect toRect(Box box) {
        return new Rect(box.left, box.top, box.right, box.bottom);
    }

    private static int toStrokeStyle(BooxInkConfig.Stroke stroke) {
        switch (stroke) {
            case MARKER:
                return TouchHelper.STROKE_STYLE_MARKER;
            case PENCIL:
                return TouchHelper.STROKE_STYLE_PENCIL;
            default:
                return TouchHelper.STROKE_STYLE_FOUNTAIN;
        }
    }
}
