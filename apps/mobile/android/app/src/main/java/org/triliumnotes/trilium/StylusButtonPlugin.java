package org.triliumnotes.trilium;

import android.view.MotionEvent;
import android.webkit.WebView;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Makes the side button of a pen, such as the S Pen, erase in handwriting notes. Chromium takes a
 * stroke that starts with the button held for text selection ({@code StylusTextSelector}) and sends
 * the page nothing of it, so {@link #toEraser} passes the stroke on as one of a pen's eraser end,
 * which the page already erases with. The page sends {@code setPapers} with where its papers are.
 */
@CapacitorPlugin(name = "StylusButton")
public class StylusButtonPlugin extends Plugin {

    private final StylusButtonEraser eraser = new StylusButtonEraser();

    /** Takes {@code papers}, rectangles in CSS pixels of the viewport, and {@code dpr}. */
    @PluginMethod
    public void setPapers(PluginCall call) {
        float dpr = (float) call.getData().optDouble("dpr", 1);
        JSONArray rects = call.getData().optJSONArray("papers");
        List<StylusButtonEraser.Area> papers = new ArrayList<>();
        for (int i = 0; rects != null && i < rects.length(); i++) {
            JSONObject rect = rects.optJSONObject(i);
            if (rect == null) continue;
            float left = (float) rect.optDouble("x", 0) * dpr;
            float top = (float) rect.optDouble("y", 0) * dpr;
            papers.add(new StylusButtonEraser.Area(left, top,
                    left + (float) rect.optDouble("width", 0) * dpr,
                    top + (float) rect.optDouble("height", 0) * dpr));
        }
        eraser.setPapers(papers);
        call.resolve();
    }

    /**
     * Returns {@code event}, a touch event of the activity, or a copy where the pen that erases is
     * an eraser. The caller recycles the copy.
     */
    MotionEvent toEraser(MotionEvent event) {
        int[] origin = getWebViewOrigin();
        int index = event.getActionIndex();
        int pointer = eraser.track(event.getActionMasked(), event.getPointerId(index),
                event.getToolType(index), event.getButtonState(),
                event.getX(index) - origin[0], event.getY(index) - origin[1]);
        return pointer == StylusButtonEraser.NO_POINTER ? event : copy(event, pointer,
                event.getButtonState() & ~StylusButtonEraser.SIDE_BUTTON);
    }

    /**
     * Returns {@code event}, a generic motion event of the activity, or a copy where the side button
     * of a hovering pen is the secondary one. Chromium reports the side button to the page as the
     * primary button, and the secondary one as the barrel button, which the page shows the eraser
     * for. Chromium does not pass on that a pen leaves, so the event that ends such a hover becomes a
     * move without buttons, or the eraser would stay. The caller recycles the copy.
     */
    MotionEvent toHoveringEraser(MotionEvent event) {
        int buttons = event.getButtonState();
        if (eraser.endsHoverErasing(event.getActionMasked())) {
            MotionEvent end = copy(event, StylusButtonEraser.NO_POINTER,
                    buttons & ~StylusButtonEraser.SIDE_BUTTON);
            end.setAction(MotionEvent.ACTION_HOVER_MOVE);
            return end;
        }
        int[] origin = getWebViewOrigin();
        if (!eraser.trackHover(event.getActionMasked(), event.getToolType(0), buttons,
                event.getX() - origin[0], event.getY() - origin[1])) return event;
        return copy(event, StylusButtonEraser.NO_POINTER,
                (buttons & ~StylusButtonEraser.SIDE_BUTTON) | MotionEvent.BUTTON_SECONDARY);
    }

    private int[] getWebViewOrigin() {
        WebView webView = getBridge().getWebView();
        int[] origin = new int[2];
        webView.getLocationInWindow(origin);
        return origin;
    }

    /** Copies {@code event} with {@code buttonState}, and with {@code erasingPointer}, if any, as an eraser. */
    private static MotionEvent copy(MotionEvent event, int erasingPointer, int buttonState) {
        int count = event.getPointerCount();
        MotionEvent.PointerProperties[] properties = new MotionEvent.PointerProperties[count];
        for (int i = 0; i < count; i++) {
            properties[i] = new MotionEvent.PointerProperties();
            event.getPointerProperties(i, properties[i]);
            if (properties[i].id == erasingPointer) {
                properties[i].toolType = MotionEvent.TOOL_TYPE_ERASER;
            }
        }

        // The samples batched in the event come first, the current one last.
        int history = event.getHistorySize();
        MotionEvent copy = MotionEvent.obtain(event.getDownTime(),
                history > 0 ? event.getHistoricalEventTime(0) : event.getEventTime(),
                event.getAction(), count, properties, getSample(event, 0),
                event.getMetaState(), buttonState,
                event.getXPrecision(), event.getYPrecision(), event.getDeviceId(),
                event.getEdgeFlags(), event.getSource(), event.getFlags());
        for (int sample = 1; sample <= history; sample++) {
            copy.addBatch(sample < history ? event.getHistoricalEventTime(sample) : event.getEventTime(),
                    getSample(event, sample), event.getMetaState());
        }
        return copy;
    }

    /** The position, pressure and tilt of each pointer at {@code sample}; the current ones after the history. */
    private static MotionEvent.PointerCoords[] getSample(MotionEvent event, int sample) {
        MotionEvent.PointerCoords[] coords = new MotionEvent.PointerCoords[event.getPointerCount()];
        for (int i = 0; i < coords.length; i++) {
            coords[i] = new MotionEvent.PointerCoords();
            if (sample < event.getHistorySize()) {
                event.getHistoricalPointerCoords(i, sample, coords[i]);
            } else {
                event.getPointerCoords(i, coords[i]);
            }
        }
        return coords;
    }
}
