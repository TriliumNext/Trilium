package org.triliumnotes.trilium;

import com.getcapacitor.BridgeActivity;

/** The build without the Onyx SDK (`-PbooxInk` unset) has no firmware ink plugin to register. */
public final class BooxInk {

    private BooxInk() {
    }

    public static void register(BridgeActivity activity) {
    }
}
