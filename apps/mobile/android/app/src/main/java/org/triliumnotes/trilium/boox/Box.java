package org.triliumnotes.trilium.boox;

/** A rectangle in whole pixels, by its edges. Android's {@code Rect} is a stub in unit tests. */
final class Box {

    final int left;
    final int top;
    final int right;
    final int bottom;

    Box(int left, int top, int right, int bottom) {
        this.left = left;
        this.top = top;
        this.right = right;
        this.bottom = bottom;
    }

    Box offset(int dx, int dy) {
        return new Box(left + dx, top + dy, right + dx, bottom + dy);
    }

    /** The rectangle grown by {@code margin} on every side, then cut to {@code width} by {@code height}. */
    Box growWithin(int margin, int width, int height) {
        return new Box(Math.max(0, left - margin), Math.max(0, top - margin),
                Math.min(width, right + margin), Math.min(height, bottom + margin));
    }

    /** The smallest rectangle that holds this one and {@code other}. */
    Box union(Box other) {
        return new Box(Math.min(left, other.left), Math.min(top, other.top),
                Math.max(right, other.right), Math.max(bottom, other.bottom));
    }

    boolean contains(int x, int y) {
        return x >= left && x < right && y >= top && y < bottom;
    }

    @Override
    public boolean equals(Object other) {
        if (!(other instanceof Box)) return false;
        Box box = (Box) other;
        return left == box.left && top == box.top && right == box.right && bottom == box.bottom;
    }

    @Override
    public int hashCode() {
        return ((left * 31 + top) * 31 + right) * 31 + bottom;
    }

    @Override
    public String toString() {
        return "Box(" + left + ", " + top + " - " + right + ", " + bottom + ")";
    }
}
