package org.triliumnotes.trilium.boox;

import android.os.Build;
import android.util.Log;
import android.view.View;

import org.lsposed.hiddenapibypass.HiddenApiBypass;

import java.lang.reflect.Method;

/**
 * The methods that Onyx's firmware adds to the Android framework for its pen, reached by
 * reflection: the screen handwriting of {@code android.onyx.ViewUpdateHelper}, with which the
 * firmware draws the pen on its own inside a region of a view, and the repaints of
 * {@code android.view.View} that take a waveform. A method that the firmware lacks is skipped and
 * logged once, when the class is created.
 */
final class OnyxFirmware {

    /** The firmware's stroke styles. */
    static final int STROKE_STYLE_PENCIL = 0;
    static final int STROKE_STYLE_FOUNTAIN = 1;
    static final int STROKE_STYLE_MARKER = 2;

    /** The states of the screen handwriting. */
    static final int PEN_STOP = 0;
    static final int PEN_START = 1;
    static final int PEN_DRAWING = 2;
    static final int PEN_PAUSE = 3;

    private static final String TAG = "BooxInk";
    private static final String HELPER_CLASS = "android.onyx.ViewUpdateHelper";
    /** The eraser style that Onyx's own pen code passes when it turns the eraser's drawing off. */
    private static final int ERASER_STYLE = 5;

    private final Method setStrokeStyle;
    private final Method setStrokeColor;
    private final Method setStrokeWidth;
    private final Method setPenState;
    private final Method setRegionLimit;
    private final Method setRegionExclude;
    private final Method enablePost;
    private final Method setBrushRawDrawingEnabled;
    private final Method setEraserRawDrawingEnabled;
    private final Method invalidateRegion;
    private final Method refreshScreen;
    private final int guMode;

    OnyxFirmware() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Android 9 and later hide these from reflection.
            HiddenApiBypass.addHiddenApiExemptions(
                    "Landroid/onyx/", "Landroid/view/View;->invalidate", "Landroid/view/View;->refreshScreen");
        }
        Class<?> helper = findClass(HELPER_CLASS);
        setStrokeStyle = find(helper, "setStrokeStyle", int.class);
        setStrokeColor = find(helper, "setStrokeColor", int.class);
        setStrokeWidth = find(helper, "setStrokeWidth", float.class);
        setPenState = find(helper, "setScreenHandWritingPenState", int.class);
        setRegionLimit = find(helper, "setScreenHandWritingRegionLimit", View.class, int[].class);
        setRegionExclude = find(helper, "setScreenHandWritingRegionExclude", View.class, int[].class);
        enablePost = find(helper, "enablePost", int.class);
        setBrushRawDrawingEnabled = find(helper, "setBrushRawDrawingEnabled", boolean.class);
        Method eraser = find(helper, "setEraserRawDrawingEnabled", boolean.class, int.class);
        setEraserRawDrawingEnabled = eraser != null ? eraser
                : find(helper, "setEraserRawDrawingEnabled", boolean.class);
        Method invalidate = find(View.class, "invalidate", int.class, int.class, int.class, int.class, int.class);
        invalidateRegion = invalidate != null ? invalidate
                : find(View.class, "invalidateWithUpdateMode", int.class, int.class, int.class, int.class, int.class);
        refreshScreen = find(View.class, "refreshScreen", int.class);
        guMode = readInt(helper, "UI_GU_MODE");
    }

    /** Whether the firmware has the screen handwriting. */
    boolean canDraw() {
        return setPenState != null && setRegionLimit != null;
    }

    void setStrokeStyle(int style) {
        call(setStrokeStyle, null, style);
    }

    void setStrokeColor(int argb) {
        call(setStrokeColor, null, argb);
    }

    void setStrokeWidth(float width) {
        call(setStrokeWidth, null, width);
    }

    void setPenState(int state) {
        call(setPenState, null, state);
    }

    /** Sets where the firmware draws, as {@code left, top, right, bottom} per rectangle, in pixels of {@code view}. */
    void setRegionLimit(View view, int[] edges) {
        call(setRegionLimit, null, view, edges);
    }

    /** Sets where the firmware does not draw inside the limit, in the form of {@link #setRegionLimit}. */
    void setRegionExclude(View view, int[] edges) {
        call(setRegionExclude, null, view, edges);
    }

    /** Lets the display show the app's frames again, which it holds back while the pen draws. */
    void leaveScribbleMode() {
        call(enablePost, null, 1);
    }

    /** Makes the pen's tip draw and its eraser end not draw, which is what Onyx's pen code resets to. */
    void resetPenDrawing() {
        call(setBrushRawDrawingEnabled, null, true);
        if (setEraserRawDrawingEnabled != null && setEraserRawDrawingEnabled.getParameterTypes().length == 2) {
            call(setEraserRawDrawingEnabled, null, false, ERASER_STYLE);
        } else {
            call(setEraserRawDrawingEnabled, null, false);
        }
    }

    /** Repaints a region of {@code view}, in its pixels, with the GU waveform. */
    void repaint(View view, int left, int top, int right, int bottom) {
        call(invalidateRegion, view, left, top, right, bottom, guMode);
    }

    /** Repaints the screen with the GU waveform. */
    void refreshScreen(View view) {
        call(refreshScreen, view, guMode);
    }

    private static Class<?> findClass(String name) {
        try {
            return Class.forName(name);
        } catch (ReflectiveOperationException | LinkageError e) {
            Log.w(TAG, "firmware class missing: " + name);
            return null;
        }
    }

    private static Method find(Class<?> owner, String name, Class<?>... parameters) {
        if (owner == null) return null;
        try {
            Method method = owner.getMethod(name, parameters);
            method.setAccessible(true);
            return method;
        } catch (ReflectiveOperationException | RuntimeException e) {
            Log.w(TAG, "firmware method missing: " + owner.getSimpleName() + "." + name
                    + "/" + parameters.length);
            return null;
        }
    }

    private static int readInt(Class<?> owner, String field) {
        if (owner == null) return 0;
        try {
            return owner.getField(field).getInt(null);
        } catch (ReflectiveOperationException | RuntimeException e) {
            Log.w(TAG, "firmware constant missing: " + field);
            return 0;
        }
    }

    private static void call(Method method, Object target, Object... arguments) {
        if (method == null) return;
        try {
            method.invoke(target, arguments);
        } catch (ReflectiveOperationException | RuntimeException e) {
            Log.w(TAG, method.getName() + " failed", e);
        }
    }
}
