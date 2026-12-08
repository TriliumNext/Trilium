package org.triliumnotes.trilium.boox;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * What the page asks of the firmware through {@code configure}: where the pen writes, in device
 * pixels of the WebView, and how its ink looks. The page sends rectangles in CSS pixels of the
 * viewport, with its {@code devicePixelRatio} as {@code dpr}.
 */
final class BooxInkConfig {

    /** The firmware's stroke styles that the page uses. */
    enum Stroke { FOUNTAIN, PENCIL, MARKER }

    /** Whether the pen writes right now: the pen or the highlighter is the tool, and no gesture runs. */
    final boolean enabled;
    /** The paper, where the firmware draws. */
    final Box limit;
    /** The controls over the paper, where the pen presses instead of writing. */
    final List<Box> exclude;
    /** Opaque ARGB: the firmware draws a translucent color as nothing, and blends a marker itself. */
    final int color;
    /** In device pixels. */
    final float width;
    final Stroke stroke;
    /** How long after the pen rests the firmware's ink gives way to the page's, in ms. */
    final int refreshMs;

    private BooxInkConfig(boolean enabled, Box limit, List<Box> exclude, int color, float width,
            Stroke stroke, int refreshMs) {
        this.enabled = enabled;
        this.limit = limit;
        this.exclude = exclude;
        this.color = color;
        this.width = width;
        this.stroke = stroke;
        this.refreshMs = refreshMs;
    }

    /** Whether a pen that comes down at this pixel of the WebView writes: on the paper, off its controls. */
    boolean takesPenAt(int x, int y) {
        if (!limit.contains(x, y)) return false;
        for (Box box : exclude) {
            if (box.contains(x, y)) return false;
        }
        return true;
    }

    /** Reads the data of a {@code configure} call; throws when the paper or the pen's look is missing. */
    static BooxInkConfig parse(JSONObject data) {
        JSONObject limit = data.optJSONObject("limit");
        JSONObject style = data.optJSONObject("style");
        if (limit == null || style == null) {
            throw new IllegalArgumentException("configure needs limit and style");
        }
        float dpr = (float) data.optDouble("dpr", 1);
        List<Box> exclude = new ArrayList<>();
        JSONArray rects = data.optJSONArray("exclude");
        if (rects != null) {
            for (int i = 0; i < rects.length(); i++) {
                JSONObject rect = rects.optJSONObject(i);
                if (rect != null) exclude.add(toDevice(rect, dpr));
            }
        }
        Stroke stroke = style.optBoolean("highlighter", false) ? Stroke.MARKER
                : style.optBoolean("pressure", true) ? Stroke.FOUNTAIN
                : Stroke.PENCIL;
        return new BooxInkConfig(
                data.optBoolean("enabled", false), toDevice(limit, dpr), Collections.unmodifiableList(exclude),
                parseColor(style.optString("color", "#000000")), (float) style.optDouble("width", 3) * dpr,
                stroke, data.optInt("refreshMs", 600));
    }

    /** The rectangle, in device pixels, of a {@code {x, y, width, height}} rectangle in CSS pixels. */
    static Box toDevice(JSONObject rect, float dpr) {
        double x = rect.optDouble("x", 0);
        double y = rect.optDouble("y", 0);
        return new Box(
                Math.round((float) x * dpr), Math.round((float) y * dpr),
                Math.round((float) (x + rect.optDouble("width", 0)) * dpr),
                Math.round((float) (y + rect.optDouble("height", 0)) * dpr));
    }

    /** {@code #rgb} or {@code #rrggbb} as opaque ARGB, and black for anything else. */
    static int parseColor(String color) {
        String hex = color.startsWith("#") ? color.substring(1) : "";
        if (hex.length() == 3) {
            hex = "" + hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
        }
        if (hex.length() != 6) return 0xFF000000;
        try {
            return 0xFF000000 | Integer.parseInt(hex, 16);
        } catch (NumberFormatException e) {
            return 0xFF000000;
        }
    }
}
