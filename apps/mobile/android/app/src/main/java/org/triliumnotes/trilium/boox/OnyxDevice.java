package org.triliumnotes.trilium.boox;

import android.os.Build;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsetsController;

import org.lsposed.hiddenapibypass.HiddenApiBypass;

import java.lang.reflect.Field;

/** What sets an Onyx Boox tablet apart from other Android devices, for the app as a whole. */
public final class OnyxDevice {

    private OnyxDevice() {
    }

    public static boolean isOnyx() {
        return "ONYX".equalsIgnoreCase(Build.MANUFACTURER) || "ONYX".equalsIgnoreCase(Build.BRAND);
    }

    /**
     * Makes the firmware keep the icons of the system bars dark or light. Its `DecorView` saves the
     * appearance of the bars in `orgAppearance` before an activity can set one, and restores it
     * each time it updates the window, which would turn the icons white.
     */
    public static void keepSystemBarsAppearance(View decorView, boolean isLight) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        try {
            HiddenApiBypass.addHiddenApiExemptions("Lcom/android/internal/policy/DecorView;->orgAppearance");
            Field savedAppearance = decorView.getClass().getDeclaredField("orgAppearance");
            savedAppearance.setAccessible(true);
            savedAppearance.setInt(decorView, isLight
                    ? WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    : 0);
        } catch (ReflectiveOperationException | RuntimeException e) {
            Log.w("OnyxDevice", "The firmware does not save the appearance of the system bars", e);
        }
    }

    /**
     * Returns {@code event} as the page key it stands for, or {@code event} itself for another key.
     * The page-turn buttons of a Boox tablet reach an app as the volume keys, which the system would
     * take to change the volume.
     */
    public static KeyEvent toPageKey(KeyEvent event) {
        int keyCode = toPageKeyCode(event.getKeyCode());
        if (keyCode == event.getKeyCode()) return event;
        return new KeyEvent(event.getDownTime(), event.getEventTime(), event.getAction(), keyCode,
                event.getRepeatCount(), event.getMetaState(), event.getDeviceId(), event.getScanCode(),
                event.getFlags(), event.getSource());
    }

    /** The page key for a volume key: up for the previous page, down for the next one. */
    static int toPageKeyCode(int keyCode) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_VOLUME_UP:
                return KeyEvent.KEYCODE_PAGE_UP;
            case KeyEvent.KEYCODE_VOLUME_DOWN:
                return KeyEvent.KEYCODE_PAGE_DOWN;
            default:
                return keyCode;
        }
    }
}
