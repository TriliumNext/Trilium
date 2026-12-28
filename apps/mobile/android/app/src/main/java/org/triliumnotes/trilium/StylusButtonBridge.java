package org.triliumnotes.trilium;

import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import android.webkit.WebView;

import com.getcapacitor.Bridge;
import com.getcapacitor.WebViewListener;

import java.util.Locale;

/**
 * Native channel for a stylus side button or eraser end, which Android WebView does not carry in
 * {@code PointerEvent.buttons}: the S Pen side button arrives on the page only as a
 * {@code contextmenu}. {@link MainActivity} passes each dispatched {@link MotionEvent} through
 * {@link #prepareForWebView(MotionEvent)} before the WebView sees it. State changes are pushed to
 * {@code window.__triliumNativeStylusButton({ erasing, source })} through
 * {@code evaluateJavascript}; the page side is
 * {@code apps/standalone/src/native-stylus-button.ts}.
 */
public final class StylusButtonBridge {

    /** MotionEvent button bits treated as a side button that makes a stylus erase. */
    private static final int SIDE_BUTTONS = MotionEvent.BUTTON_STYLUS_PRIMARY
        | MotionEvent.BUTTON_STYLUS_SECONDARY
        | MotionEvent.BUTTON_SECONDARY;

    private final Bridge bridge;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final StylusButtonTracker tracker = new StylusButtonTracker(this::publish);

    private StylusButtonBridge(Bridge bridge) {
        this.bridge = bridge;
    }

    /** Installs the bridge; the returned instance is fed by {@link MainActivity}'s dispatchers. */
    public static StylusButtonBridge install(Bridge bridge) {
        StylusButtonBridge instance = new StylusButtonBridge(bridge);
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageStarted(WebView webView) {
                instance.reset();
            }
        });
        return instance;
    }

    /**
     * Records one MotionEvent from the Activity dispatcher and returns the event the WebView
     * should receive: the original for most events, a copy with the side-button bits cleared for
     * a stylus that holds one (WebView otherwise turns the side button into a context menu and
     * drops the pointer stream), or null for the button press/release actions themselves.
     */
    MotionEvent prepareForWebView(MotionEvent event) {
        int pointerIndex = event.getActionIndex();
        int toolType = event.getToolType(pointerIndex);
        boolean stylusTool = toolType == MotionEvent.TOOL_TYPE_STYLUS;
        boolean eraserTool = toolType == MotionEvent.TOOL_TYPE_ERASER;
        if (!stylusTool && !eraserTool) return event;

        int action = event.getActionMasked();
        int buttonState = event.getButtonState();
        boolean sideButton = (buttonState & SIDE_BUTTONS) != 0;
        // Android sends HOVER_EXIT immediately before ACTION_DOWN while the side button stays
        // held, so neither hover exit nor a pen-up that still reports the button ends erasing.
        boolean forceEnd = action == MotionEvent.ACTION_CANCEL
            || (action == MotionEvent.ACTION_UP && eraserTool);
        tracker.observe(stylusTool, eraserTool, sideButton, forceEnd);

        if (action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE) {
            return null;
        }
        if (sideButton) {
            return withoutButtons(event, buttonState & ~SIDE_BUTTONS);
        }
        return event;
    }

    /** Ends any erase in progress when the app leaves the foreground or the page reloads. */
    void reset() {
        tracker.reset();
    }

    private void publish(boolean erasing, StylusButtonTracker.Source source) {
        String sourceName = source == null ? "" : source.name().toLowerCase(Locale.ROOT);
        String script = "window.__triliumNativeStylusButton && window.__triliumNativeStylusButton({"
            + "\"erasing\":" + erasing
            + (sourceName.isEmpty() ? "" : ",\"source\":\"" + sourceName + "\"")
            + "})";
        mainHandler.post(() -> bridge.getWebView().evaluateJavascript(script, null));
    }

    /** A copy of {@code event} with the given button state, keeping the pointer and motion data. */
    private static MotionEvent withoutButtons(MotionEvent event, int buttonState) {
        int pointerCount = event.getPointerCount();
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[pointerCount];
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[pointerCount];
        for (int i = 0; i < pointerCount; i++) {
            properties[i] = new MotionEvent.PointerProperties();
            event.getPointerProperties(i, properties[i]);
            coords[i] = new MotionEvent.PointerCoords();
            event.getPointerCoords(i, coords[i]);
        }
        return MotionEvent.obtain(
            event.getDownTime(), event.getEventTime(), event.getAction(), pointerCount,
            properties, coords, event.getMetaState(), buttonState,
            event.getXPrecision(), event.getYPrecision(), event.getDeviceId(), event.getEdgeFlags(),
            event.getSource(), event.getFlags());
    }
}
