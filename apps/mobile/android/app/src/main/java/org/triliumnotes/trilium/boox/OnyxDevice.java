package org.triliumnotes.trilium.boox;

import android.os.Build;
import android.view.KeyEvent;

/** What sets an Onyx Boox tablet apart from other Android devices, for the app as a whole. */
public final class OnyxDevice {

    private OnyxDevice() {
    }

    public static boolean isOnyx() {
        return "ONYX".equalsIgnoreCase(Build.MANUFACTURER) || "ONYX".equalsIgnoreCase(Build.BRAND);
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
