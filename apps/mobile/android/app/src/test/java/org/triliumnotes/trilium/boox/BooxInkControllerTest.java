package org.triliumnotes.trilium.boox;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class BooxInkControllerTest {

    /** Records the calls the controller makes, and holds its delayed tasks until {@link #runTasks()}. */
    private static final class FakeFirmware implements BooxInkController.Firmware {

        final List<String> calls = new ArrayList<>();
        final List<Runnable> tasks = new ArrayList<>();

        @Override
        public void apply(BooxInkConfig config) {
            calls.add("apply " + Integer.toHexString(config.color));
        }

        @Override
        public void setRawDrawingEnabled(boolean enabled) {
            calls.add(enabled ? "on" : "off");
        }

        @Override
        public void repaint(Box region) {
            calls.add("repaint " + region);
        }

        @Override
        public void schedule(Runnable task, int delayMs) {
            calls.add("schedule " + delayMs);
            tasks.add(task);
        }

        @Override
        public void cancel(Runnable task) {
            tasks.remove(task);
        }

        @Override
        public void close() {
            calls.add("close");
        }

        void runTasks() {
            List<Runnable> due = new ArrayList<>(tasks);
            tasks.clear();
            for (Runnable task : due) task.run();
        }

        /** The calls since the last time, which it forgets. */
        List<String> take() {
            List<String> taken = new ArrayList<>(calls);
            calls.clear();
            return taken;
        }
    }

    private final FakeFirmware firmware = new FakeFirmware();
    private final BooxInkController controller = new BooxInkController(firmware);

    private static BooxInkConfig config(String color, boolean enabled) {
        return BooxInkConfig.parse(BooxInkConfigTest.json("{\"enabled\": " + enabled + ", \"limit\": {},"
                + "\"style\": {\"color\": \"" + color + "\"}}"));
    }

    @Test
    public void opensOnTheFirstConfigurationAndTurnsRawDrawingOffAroundEachOther() {
        controller.configure(config("#111111", true));
        assertEquals(Arrays.asList("apply ff111111", "on"), firmware.take());

        controller.configure(config("#222222", false));
        assertEquals(Arrays.asList("off", "apply ff222222", "off"), firmware.take());
    }

    @Test
    public void holdsAConfigurationWhileThePenIsDownAndAppliesTheLastOnceItLifts() {
        controller.configure(config("#111111", true));
        firmware.take();

        controller.penDown();
        controller.configure(config("#222222", true));
        controller.configure(config("#333333", true));
        assertEquals(Arrays.asList(), firmware.take());

        controller.penUp();
        assertEquals(Arrays.asList("off", "apply ff333333", "on"), firmware.take());
        controller.penUp();
        assertEquals(Arrays.asList(), firmware.take());
    }

    @Test
    public void turnsRawDrawingOffAtOnceWhenThePageDisablesItWithThePenDown() {
        controller.configure(config("#111111", true));
        firmware.take();

        // A pan with the pen's button: the firmware sees a pen-down before the page disables it.
        controller.penDown();
        controller.configure(config("#222222", false));
        assertEquals(Arrays.asList("off"), firmware.take());
        // A configuration that enables it again waits for the pen to lift.
        controller.configure(config("#333333", true));
        assertEquals(Arrays.asList(), firmware.take());

        controller.penUp();
        assertEquals(Arrays.asList("off", "apply ff333333", "on"), firmware.take());
    }

    @Test
    public void keepsRawDrawingOffUntilThePenLiftsWhenAHandoffEndsDuringAStroke() {
        controller.configure(config("#111111", true));
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        firmware.take();

        controller.penDown();
        firmware.runTasks();
        assertEquals(Arrays.asList(), firmware.take());

        controller.penUp();
        assertEquals(Arrays.asList("on"), firmware.take());
        controller.penDown();
        controller.penUp();
        assertEquals(Arrays.asList(), firmware.take());
    }

    @Test
    public void handsTheStrokeOverToThePageUntilThePenLifts() {
        controller.handOverStroke(new Box(10, 10, 20, 20), 100, 100);
        assertEquals("nothing to hand over before the first configuration", Arrays.asList(), firmware.take());

        controller.configure(config("#111111", true));
        firmware.take();
        controller.handOverStroke(new Box(10, 10, 20, 20), 100, 100);
        assertEquals("nothing to hand over without a pen down", Arrays.asList(), firmware.take());

        // A hold makes a shape: the firmware's ink gives way to it while the pen stays down.
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        controller.penDown();
        firmware.take();
        controller.handOverStroke(new Box(10, 10, 20, 20), 100, 100);
        assertEquals(Arrays.asList("off", "repaint Box(6, 6 - 24, 24)"), firmware.take());
        assertTrue("an earlier handoff's resume is canceled", firmware.tasks.isEmpty());

        controller.penUp();
        assertEquals(Arrays.asList("on"), firmware.take());
    }

    @Test
    public void handsOffToThePageByPausingRawDrawingAroundARepaint() {
        controller.handOff(new Box(10, 10, 20, 20), 100, 100);
        assertEquals("nothing to hand off before the first configuration", Arrays.asList(), firmware.take());

        controller.configure(config("#111111", true));
        firmware.take();
        controller.handOff(new Box(10, 10, 20, 20), 100, 100);
        assertEquals(Arrays.asList("off", "repaint Box(6, 6 - 24, 24)", "schedule " + BooxInkController.HANDOFF_MS),
                firmware.take());
        firmware.runTasks();
        assertEquals(Arrays.asList("on"), firmware.take());

        // A second handoff before the first resumes replaces its timer, so raw drawing resumes once.
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        controller.handOff(new Box(90, 90, 99, 99), 100, 100);
        assertEquals(1, firmware.tasks.size());
        firmware.take();
        firmware.runTasks();
        assertEquals(Arrays.asList("on"), firmware.take());
    }

    @Test
    public void staysOffAfterAHandoffWhenThePenStoppedWritingOrTheAppPaused() {
        controller.configure(config("#111111", true));
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        controller.configure(config("#111111", false));
        firmware.take();
        firmware.runTasks();
        assertEquals(Arrays.asList(), firmware.take());

        controller.configure(config("#111111", true));
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        controller.pause();
        firmware.take();
        firmware.runTasks();
        assertEquals(Arrays.asList(), firmware.take());
    }

    @Test
    public void repaintsARegionWithinTheView() {
        controller.repaint(new Box(-10, 95, 50, 120), 100, 100);
        assertEquals(Arrays.asList("repaint Box(0, 91 - 54, 100)"), firmware.take());
    }

    @Test
    public void appliesTheLastConfigurationAgainOnResumeAsAnotherAppMayHaveChangedThePen() {
        controller.pause();
        controller.resume();
        assertEquals("nothing to resume before the first configuration", Arrays.asList(), firmware.take());

        controller.configure(config("#111111", true));
        controller.configure(config("#222222", true));
        firmware.take();

        controller.pause();
        assertEquals(Arrays.asList("off"), firmware.take());
        // A configuration while paused applies, but leaves raw drawing off.
        controller.configure(config("#333333", true));
        assertEquals(Arrays.asList("off", "apply ff333333", "off"), firmware.take());

        controller.resume();
        assertEquals(Arrays.asList("off", "apply ff333333", "on"), firmware.take());
    }

    @Test
    public void closesOnceAndForgetsEverything() {
        controller.close();
        assertEquals("nothing to close before the first configuration", Arrays.asList(), firmware.take());

        controller.configure(config("#111111", true));
        controller.handOff(new Box(0, 0, 5, 5), 100, 100);
        controller.penDown();
        controller.configure(config("#222222", true));
        firmware.take();

        controller.close();
        assertEquals(Arrays.asList("close"), firmware.take());
        assertTrue("the handoff's timer is canceled", firmware.tasks.isEmpty());

        controller.penUp();
        controller.resume();
        assertEquals("no pending or last configuration survives", Arrays.asList(), firmware.take());

        controller.configure(config("#333333", true));
        assertEquals("the next configuration opens again", Arrays.asList("apply ff333333", "on"), firmware.take());
    }
}
