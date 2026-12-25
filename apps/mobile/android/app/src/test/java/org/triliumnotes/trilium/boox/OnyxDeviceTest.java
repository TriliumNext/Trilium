package org.triliumnotes.trilium.boox;

import static org.junit.Assert.assertEquals;

import android.view.KeyEvent;

import org.junit.Test;

public class OnyxDeviceTest {

    @Test
    public void turnsTheVolumeKeysOfThePageButtonsIntoPageKeys() {
        assertEquals(KeyEvent.KEYCODE_PAGE_UP, OnyxDevice.toPageKeyCode(KeyEvent.KEYCODE_VOLUME_UP));
        assertEquals(KeyEvent.KEYCODE_PAGE_DOWN, OnyxDevice.toPageKeyCode(KeyEvent.KEYCODE_VOLUME_DOWN));
        assertEquals("another key stays as it is",
                KeyEvent.KEYCODE_ENTER, OnyxDevice.toPageKeyCode(KeyEvent.KEYCODE_ENTER));
    }
}
