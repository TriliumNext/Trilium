package org.triliumnotes.trilium;

import android.os.Build;

import com.getcapacitor.BridgeActivity;

import org.triliumnotes.trilium.boox.BooxInkPlugin;

/** Registers the Boox firmware ink plugin on an Onyx device; the page finds it through `Capacitor.isPluginAvailable`. */
public final class BooxInk {

    private BooxInk() {
    }

    public static void register(BridgeActivity activity) {
        if (isOnyxDevice()) activity.registerPlugin(BooxInkPlugin.class);
    }

    public static boolean isOnyxDevice() {
        return "ONYX".equalsIgnoreCase(Build.MANUFACTURER) || "ONYX".equalsIgnoreCase(Build.BRAND);
    }
}
