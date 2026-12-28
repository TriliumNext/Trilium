package org.triliumnotes.trilium;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class StylusButtonTrackerTest {

    private final List<String> events = new ArrayList<>();
    private final StylusButtonTracker tracker = new StylusButtonTracker((erasing, source) ->
        events.add(erasing + ":" + source));

    @Test
    public void reportsBarrelButtonUntilItIsReleased() {
        tracker.observe(true, false, false, false);
        assertEquals(List.of(), events);

        tracker.observe(true, false, true, false);
        tracker.observe(true, false, true, false);
        assertEquals(List.of("true:BARREL"), events);

        tracker.observe(true, false, false, false);
        assertEquals(List.of("true:BARREL", "false:null"), events);
    }

    @Test
    public void keepsErasingWhileTheButtonIsHeldWhenThePenLiftsOrEntersContact() {
        // Hover press, hover exit before contact, and pen-up with the button still held all leave
        // the effective state erasing; releasing the button while hovering stops it.
        tracker.observe(true, false, true, false);
        tracker.observe(true, false, true, false);
        tracker.observe(true, false, true, false);
        assertEquals(List.of("true:BARREL"), events);

        tracker.observe(true, false, false, false);
        assertEquals(List.of("true:BARREL", "false:null"), events);
    }

    @Test
    public void aCancelEndsErasingEvenWhileTheButtonIsHeld() {
        tracker.observe(true, false, true, false);
        tracker.observe(true, false, true, true);
        assertEquals(List.of("true:BARREL", "false:null"), events);
    }

    @Test
    public void reportsTheEraserEndAsItsOwnSource() {
        tracker.observe(true, false, true, false);
        tracker.observe(false, true, false, false);
        assertEquals(List.of("true:BARREL", "true:ERASER"), events);

        tracker.observe(false, true, false, true);
        assertEquals(List.of("true:BARREL", "true:ERASER", "false:null"), events);
    }

    @Test
    public void ignoresNonStylusEventsAndResetsOnlyWhileErasing() {
        tracker.observe(false, false, true, false);
        assertEquals(List.of(), events);

        tracker.reset();
        assertEquals(List.of(), events);

        tracker.observe(true, false, true, false);
        tracker.reset();
        tracker.reset();
        assertEquals(List.of("true:BARREL", "false:null"), events);
    }
}
