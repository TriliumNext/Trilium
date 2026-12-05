package org.triliumnotes.trilium.boox;

import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.RectF;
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

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Draws the stroke being written in a handwriting note with the Boox firmware, through the Onyx Pen
 * SDK's {@link TouchHelper}, on a transparent view over the WebView. The firmware renders the ink
 * on its own (`FEATURE_SF_TOUCH_RENDER`), the WebView keeps receiving the pen and saves the stroke
 * as it does elsewhere, and once the pen rests the SDK calls {@link RawInputCallback#onPenUpRefresh},
 * where raw drawing pauses for {@link #HANDOFF_MS} and the region is refreshed from what the WebView
 * has drawn there by then: while raw drawing is on, the firmware holds the panel and the WebView's
 * repaints do not reach it, and {@link EpdController#handwritingRepaint} refreshes without color.
 *
 * The page sends `configure` with the paper's rectangle (`limit`), the controls over it
 * (`exclude`), the pen's look (`style`), whether the pen writes right now (`enabled`), its
 * `devicePixelRatio` and the pen-up refresh delay, all rectangles in CSS pixels of the viewport.
 */
@CapacitorPlugin(name = "BooxInk")
public class BooxInkPlugin extends Plugin {

    private static final String TAG = "BooxInk";
    /** A rectangle off the screen: the SDK keeps the previous exclusions when the list is empty. */
    private static final Rect NO_EXCLUDE = new Rect(-2, -2, -1, -1);
    /** Room around the refreshed region, in device pixels, for the antialiased edge of a stroke. */
    private static final int REFRESH_MARGIN = 4;
    /** How long raw drawing pauses after the pen rests, for the panel to show the WebView. */
    private static final int HANDOFF_MS = 300;

    private View overlay;
    private TouchHelper helper;
    private boolean opened;
    /** Whether the page wants the firmware to draw. */
    private boolean enabled;
    /** Whether the activity is paused, which stops the firmware whatever the page wants. */
    private boolean paused;
    /** Whether a pen is on the screen per the SDK; a new configuration waits for it to lift. */
    private boolean drawing;
    private Runnable pending;
    /**
     * Applies the page's last configuration again. The firmware keeps one pen for the whole device,
     * so another app that writes replaces its color, width and style while Trilium is paused.
     */
    private Runnable lastApplied;
    private final Runnable resumeAfterHandoff = () -> {
        if (helper != null && enabled && !paused) helper.setRawDrawingEnabled(true);
    };

    private final RawInputCallback callback = new RawInputCallback() {
        @Override
        public void onBeginRawDrawing(boolean shortcut, TouchPoint point) {
            drawing = true;
            Log.d(TAG, "pen down");
        }

        @Override
        public void onEndRawDrawing(boolean shortcut, TouchPoint point) {
            drawing = false;
            Log.d(TAG, "pen up");
            Runnable waiting = pending;
            pending = null;
            if (waiting != null && overlay != null) overlay.post(waiting);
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
            drawing = true;
        }

        @Override
        public void onEndRawErasing(boolean shortcut, TouchPoint point) {
            onEndRawDrawing(shortcut, point);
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
            if (rect == null || overlay == null) return;
            overlay.post(() -> handOff(rect));
            JSObject data = new JSObject();
            data.put("left", rect.left);
            data.put("top", rect.top);
            data.put("right", rect.right);
            data.put("bottom", rect.bottom);
            notifyListeners("penUpRefresh", data);
        }
    };

    @PluginMethod
    public void configure(PluginCall call) {
        JSObject data = call.getData();
        JSONObject limit = data.optJSONObject("limit");
        JSONObject style = data.optJSONObject("style");
        if (limit == null || style == null) {
            call.reject("configure needs limit and style");
            return;
        }
        JSONArray exclude = data.optJSONArray("exclude");
        boolean wanted = data.optBoolean("enabled", false);
        float dpr = (float) data.optDouble("dpr", 1);
        int refreshMs = data.optInt("refreshMs", 600);
        runOnUi(call, () -> {
            Runnable apply = () -> {
                try {
                    apply(limit, exclude, style, wanted, dpr, refreshMs);
                } catch (JSONException e) {
                    Log.e(TAG, "bad configuration", e);
                }
            };
            lastApplied = apply;
            if (drawing) {
                pending = apply;
            } else {
                apply.run();
            }
        });
    }

    /** Refreshes the region of the WebView given in CSS pixels, or the whole WebView without one. */
    @PluginMethod
    public void refresh(PluginCall call) {
        JSONObject rect = call.getData().optJSONObject("rect");
        float dpr = (float) call.getData().optDouble("dpr", 1);
        runOnUi(call, () -> {
            WebView webView = getBridge().getWebView();
            if (rect == null) {
                EpdController.refreshScreen(webView, UpdateMode.GU);
            } else {
                repaint(toRect(rect, dpr, 0, 0));
            }
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        runOnUi(call, this::close);
    }

    @Override
    protected void handleOnPause() {
        paused = true;
        if (helper != null) helper.setRawDrawingEnabled(false);
    }

    @Override
    protected void handleOnResume() {
        paused = false;
        if (helper == null) return;
        if (lastApplied != null) {
            lastApplied.run();
        } else if (enabled) {
            helper.setRawDrawingEnabled(true);
        }
    }

    @Override
    protected void handleOnDestroy() {
        close();
    }

    private void apply(JSONObject limit, JSONArray exclude, JSONObject style, boolean wanted, float dpr, int refreshMs)
            throws JSONException {
        WebView webView = getBridge().getWebView();
        if (overlay == null) createOverlay(webView);
        if (helper == null) {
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
        Rect limitRect = toRect(limit, dpr, offsetX, offsetY);
        List<Rect> excludes = new ArrayList<>();
        if (exclude != null) {
            for (int i = 0; i < exclude.length(); i++) {
                excludes.add(toRect(exclude.getJSONObject(i), dpr, offsetX, offsetY));
            }
        }
        if (excludes.isEmpty()) excludes.add(NO_EXCLUDE);

        // The firmware draws a translucent color as nothing: its marker style takes an opaque one
        // and blends it over the ink under it, as Boox's Notes app does for its highlighter.
        int color = parseColor(style.optString("color", "#000000"));
        float width = (float) style.optDouble("width", 3) * dpr;
        int strokeStyle = style.optBoolean("highlighter", false) ? TouchHelper.STROKE_STYLE_MARKER
                : style.optBoolean("pressure", true) ? TouchHelper.STROKE_STYLE_FOUNTAIN
                : TouchHelper.STROKE_STYLE_PENCIL;

        // The SDK takes a new region and look only while raw drawing is off.
        helper.setRawDrawingEnabled(false);
        helper.setStrokeStyle(strokeStyle).setStrokeWidth(width).setStrokeColor(color);
        helper.setLimitRect(limitRect, excludes);
        helper.setPenUpRefreshTimeMs(refreshMs);
        if (!opened) {
            helper.openRawDrawing();
            opened = true;
        }
        helper.setRawDrawingRenderEnabled(true);
        enabled = wanted;
        helper.setRawDrawingEnabled(enabled && !paused);
        Log.d(TAG, "configured limit=" + limitRect + " exclude=" + excludes.size() + " width=" + width
                + " style=" + strokeStyle + " color=" + Integer.toHexString(color) + " enabled=" + enabled
                + " paused=" + paused + " refreshMs=" + refreshMs);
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

    /**
     * Replaces the firmware's ink in `rect`, in pixels of the overlay, with the WebView under it,
     * as a pan does: raw drawing pauses, the region refreshes in color, and raw drawing resumes.
     */
    private void handOff(RectF rect) {
        if (helper == null || overlay == null) return;
        WebView webView = getBridge().getWebView();
        int offsetX = overlay.getLeft() - webView.getLeft();
        int offsetY = overlay.getTop() - webView.getTop();
        overlay.removeCallbacks(resumeAfterHandoff);
        helper.setRawDrawingEnabled(false);
        repaint(new Rect(
                (int) Math.floor(rect.left) + offsetX, (int) Math.floor(rect.top) + offsetY,
                (int) Math.ceil(rect.right) + offsetX, (int) Math.ceil(rect.bottom) + offsetY));
        overlay.postDelayed(resumeAfterHandoff, HANDOFF_MS);
    }

    /** Shows the WebView's content in `rect`, in pixels of the WebView, over the firmware's ink. */
    private void repaint(Rect rect) {
        WebView webView = getBridge().getWebView();
        Rect region = new Rect(rect);
        region.inset(-REFRESH_MARGIN, -REFRESH_MARGIN);
        region.intersect(0, 0, webView.getWidth(), webView.getHeight());
        EpdController.invalidate(webView, region.left, region.top, region.right, region.bottom, UpdateMode.GU);
        Log.d(TAG, "repainted " + region);
    }

    private void close() {
        if (overlay != null) overlay.removeCallbacks(resumeAfterHandoff);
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
        opened = false;
        enabled = false;
        drawing = false;
        pending = null;
        lastApplied = null;
        Log.d(TAG, "closed");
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

    /** The view rectangle, in device pixels, of a `{x, y, width, height}` rectangle in CSS pixels. */
    private static Rect toRect(JSONObject rect, float dpr, int offsetX, int offsetY) {
        int left = Math.round((float) rect.optDouble("x", 0) * dpr) + offsetX;
        int top = Math.round((float) rect.optDouble("y", 0) * dpr) + offsetY;
        int right = Math.round((float) (rect.optDouble("x", 0) + rect.optDouble("width", 0)) * dpr) + offsetX;
        int bottom = Math.round((float) (rect.optDouble("y", 0) + rect.optDouble("height", 0)) * dpr) + offsetY;
        return new Rect(left, top, right, bottom);
    }

    private static int parseColor(String hex) {
        try {
            return Color.parseColor(hex) | 0xFF000000;
        } catch (IllegalArgumentException e) {
            return Color.BLACK;
        }
    }
}
