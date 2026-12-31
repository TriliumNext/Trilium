package org.triliumnotes.trilium.boox;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

public class BooxInkConfigTest {

    static JSONObject json(String text) {
        try {
            return new JSONObject(text);
        } catch (JSONException e) {
            throw new AssertionError(e);
        }
    }

    @Test
    public void readsThePaperTheControlsAndThePenInDevicePixels() {
        BooxInkConfig config = BooxInkConfig.parse(json("{"
                + "\"enabled\": true, \"dpr\": 1.5, \"refreshMs\": 450,"
                + "\"limit\": {\"x\": 10, \"y\": 20, \"width\": 100, \"height\": 50},"
                + "\"exclude\": [{\"x\": 0, \"y\": 0, \"width\": 4, \"height\": 4}, 7],"
                + "\"style\": {\"width\": 4, \"color\": \"#336699\", \"highlighter\": false, \"pressure\": true}}"));

        assertTrue(config.enabled);
        assertEquals(new Box(15, 30, 165, 105), config.limit);
        // An entry that is not a rectangle is left out.
        assertEquals(Collections.singletonList(new Box(0, 0, 6, 6)), config.exclude);
        assertEquals(0xFF336699, config.color);
        assertEquals(6f, config.width, 0f);
        assertEquals(BooxInkConfig.Stroke.FOUNTAIN, config.stroke);
        assertEquals(450, config.refreshMs);
    }

    @Test
    public void fallsBackToDefaultsAndPicksTheStrokeOfTheTool() {
        BooxInkConfig config = BooxInkConfig.parse(json("{\"limit\": {}, \"style\": {}}"));
        assertFalse(config.enabled);
        assertEquals(new Box(0, 0, 0, 0), config.limit);
        assertEquals(Collections.emptyList(), config.exclude);
        assertEquals(0xFF000000, config.color);
        assertEquals(3f, config.width, 0f);
        assertEquals(BooxInkConfig.Stroke.FOUNTAIN, config.stroke);
        assertEquals(600, config.refreshMs);

        assertEquals(BooxInkConfig.Stroke.PENCIL,
                BooxInkConfig.parse(json("{\"limit\": {}, \"style\": {\"pressure\": false}}")).stroke);
        assertEquals(BooxInkConfig.Stroke.MARKER,
                BooxInkConfig.parse(json("{\"limit\": {}, \"style\": {\"highlighter\": true, \"pressure\": false}}"))
                        .stroke);
    }

    @Test
    public void refusesAConfigurationWithoutThePaperOrThePen() {
        assertThrows(IllegalArgumentException.class, () -> BooxInkConfig.parse(json("{\"style\": {}}")));
        assertThrows(IllegalArgumentException.class, () -> BooxInkConfig.parse(json("{\"limit\": {}}")));
    }

    @Test
    public void readsColorsAsOpaqueAndAnythingElseAsBlack() {
        assertEquals(0xFFAABBCC, BooxInkConfig.parseColor("#abc"));
        assertEquals(0xFF12AB9F, BooxInkConfig.parseColor("#12ab9f"));
        for (String color : Arrays.asList("12ab9f", "#12ab9", "#12ab9f80", "#ggg", "rgb(1, 2, 3)", "")) {
            assertEquals(color, 0xFF000000, BooxInkConfig.parseColor(color));
        }
    }

    @Test
    public void movesAndGrowsBoxesWithinTheView() {
        Box box = new Box(10, 20, 30, 40);
        assertEquals(new Box(15, 17, 35, 37), box.offset(5, -3));
        assertEquals(new Box(6, 16, 34, 44), box.growWithin(4, 100, 100));
        assertEquals(new Box(0, 0, 32, 41), new Box(2, 1, 30, 40).growWithin(4, 32, 41));

        assertEquals(box, new Box(10, 20, 30, 40));
        assertEquals(box.hashCode(), new Box(10, 20, 30, 40).hashCode());
        assertNotEquals(box, new Box(11, 20, 30, 40));
        assertNotEquals(box, new Box(10, 21, 30, 40));
        assertNotEquals(box, new Box(10, 20, 31, 40));
        assertNotEquals(box, new Box(10, 20, 30, 41));
        assertNotEquals(box, "Box(10, 20 - 30, 40)");
        assertEquals("Box(10, 20 - 30, 40)", box.toString());
    }

    @Test
    public void joinsBoxesAndTakesThePenOnThePaperOffItsControls() {
        assertEquals(new Box(5, 20, 30, 50), new Box(10, 20, 30, 40).union(new Box(5, 25, 20, 50)));
        assertEquals(new Box(5, 20, 30, 50), new Box(5, 25, 20, 50).union(new Box(10, 20, 30, 40)));

        Box box = new Box(10, 20, 30, 40);
        assertTrue(box.contains(10, 20));
        assertTrue(box.contains(29, 39));
        assertFalse(box.contains(9, 30));
        assertFalse(box.contains(30, 30));
        assertFalse(box.contains(20, 19));
        assertFalse(box.contains(20, 40));

        BooxInkConfig config = BooxInkConfig.parse(json("{"
                + "\"limit\": {\"x\": 0, \"y\": 100, \"width\": 500, \"height\": 400},"
                + "\"exclude\": [{\"x\": 0, \"y\": 100, \"width\": 50, \"height\": 50},"
                + " {\"x\": 400, \"y\": 100, \"width\": 100, \"height\": 50}],"
                + "\"style\": {}}"));
        assertTrue(config.takesPenAt(200, 300));
        assertFalse(config.takesPenAt(200, 50));
        assertFalse(config.takesPenAt(20, 120));
        assertFalse(config.takesPenAt(450, 120));
    }
}
