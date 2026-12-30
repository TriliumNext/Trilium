package org.triliumnotes.trilium;

import static org.junit.Assert.assertEquals;

import android.view.MotionEvent;

import org.junit.Before;
import org.junit.Test;

import java.util.Collections;

public class StylusButtonEraserTest {

    private static final int NONE = StylusButtonEraser.NO_POINTER;
    private static final int PEN = MotionEvent.TOOL_TYPE_STYLUS;
    private static final int FINGER = MotionEvent.TOOL_TYPE_FINGER;
    private static final int BUTTON = MotionEvent.BUTTON_STYLUS_PRIMARY;

    private final StylusButtonEraser eraser = new StylusButtonEraser();

    @Before
    public void setUp() {
        eraser.setPapers(Collections.singletonList(new StylusButtonEraser.Area(100, 100, 500, 500)));
    }

    @Test
    public void erasesFromAButtonHeldAtTouchDownUntilThePenLifts() {
        assertEquals(3, eraser.track(MotionEvent.ACTION_DOWN, 3, PEN, BUTTON, 200, 200));
        // Neither letting go of the button nor leaving the paper ends the stroke.
        assertEquals(3, eraser.track(MotionEvent.ACTION_MOVE, 3, PEN, 0, 600, 600));
        assertEquals(3, eraser.track(MotionEvent.ACTION_UP, 3, PEN, 0, 600, 600));

        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 3, PEN, 0, 200, 200));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_MOVE, 3, PEN, BUTTON, 210, 210));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_UP, 3, PEN, BUTTON, 210, 210));
    }

    @Test
    public void takesBothButtonsThatDevicesReport() {
        assertEquals(0, eraser.track(MotionEvent.ACTION_DOWN, 0, PEN, MotionEvent.BUTTON_SECONDARY, 200, 200));
        assertEquals(0, eraser.track(MotionEvent.ACTION_CANCEL, 0, PEN, 0, 200, 200));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_MOVE, 0, PEN, BUTTON, 200, 200));
    }

    @Test
    public void leavesOtherPlacesAndToolsAlone() {
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0, PEN, BUTTON, 99, 200));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0, PEN, BUTTON, 200, 500));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0, FINGER, BUTTON, 200, 200));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0,
                MotionEvent.TOOL_TYPE_ERASER, BUTTON, 200, 200));

        eraser.setPapers(Collections.emptyList());
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0, PEN, BUTTON, 200, 200));
    }

    @Test
    public void followsThePenAmongFingers() {
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_DOWN, 0, FINGER, 0, 200, 200));
        assertEquals(1, eraser.track(MotionEvent.ACTION_POINTER_DOWN, 1, PEN, BUTTON, 300, 300));
        assertEquals(1, eraser.track(MotionEvent.ACTION_POINTER_UP, 0, FINGER, BUTTON, 200, 200));
        assertEquals(1, eraser.track(MotionEvent.ACTION_POINTER_UP, 1, PEN, BUTTON, 300, 300));
        assertEquals(NONE, eraser.track(MotionEvent.ACTION_MOVE, 0, FINGER, 0, 200, 200));
    }
}
