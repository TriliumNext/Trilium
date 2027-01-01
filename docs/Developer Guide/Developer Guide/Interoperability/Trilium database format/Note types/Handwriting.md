# Handwriting
A handwriting note has the ink that the user wrote with a pen, a finger or a mouse. Images, text boxes, frames with other notes and the pages of a PDF can lie on the same paper. The content is JSON text in a format that only Trilium uses, and this page is its specification.

| Column | Value |
| --- | --- |
| `type` | `code` |
| `mime` | `application/vnd.triliumnotes.handwriting+json` |

The note is a [code note](Code%20notes.md), and it differs from other code notes only in the MIME type. A new note has empty content, which means an empty sheet of ruled paper. Trilium doesn't recognize handwriting, so only the [text boxes](#text-boxes) contain text.

## A complete example

The first sheet of this note has the words "Buy **milk**" in a text box, with a highlighter line behind them. A check mark is on the left, and an image is below. The second sheet shows another note in a frame. Trilium saved this content on a single line:

```json
{
  "version": 2,
  "paper": "ruled",
  "layout": "pages",
  "view": {"x": 397, "y": 1536, "zoom": 1.048},
  "objects": [
    {"o": "image", "id": "SxRkD5HdT0", "at": 1798286228130, "url": "api/attachments/yUH6p1YRDDSh/image/house.png", "x": 297, "y": 338.9, "w": 200, "h": 100},
    {"o": "text", "id": "boePFyAmRL", "at": 1798286220488, "x": 116.9, "y": 168, "w": 320, "html": "<p>Buy <strong>milk</strong></p>"},
    {"id": "WmkpmktLqp", "at": 1798286224152, "w": 3, "p": [692, 1832, 51, 67, 96, 64, 66, 86, 38, 115, -163, -25, 134, -190, -51]},
    {"id": "6B8ail6566", "at": 1798286225014, "t": "h", "c": "#e5e64d", "w": 20, "s": 1, "p": [1264, 1870, 128, 334, 10, 0, 382, -10, 0]},
    {"o": "note", "id": "6NTKMfrzlT", "at": 1798286239144, "noteId": "2WUPK5br9Y42", "x": 157, "y": 1376, "w": 480, "h": 320}
  ]
}
```

*   An object without the key `o` is a stroke. The third object is the check mark, and the fourth one is the highlighter line.
*   `p` has the [points](#points) of a stroke, three numbers for each point: `x`, `y` and the pressure. After the first point, all numbers are differences.
*   The image is an attachment of the note, and its ID is in `url`. The frame has only the ID of the other note.

## Coordinates

*   **The unit** is the CSS pixel at a zoom of 100%, which is 1/96 inch. All positions and sizes have this unit, except for the points of strokes: they are in tenths of it.
*   **The axes.** `x` grows to the right, and `y` grows down. The origin is the top left corner of the first sheet if this sheet has the width of A4. A sheet with another width [starts further left or right](#sheets).
*   **Angles** are in degrees, and they turn clockwise.
*   **Decimals.** Trilium rounds positions and sizes to one decimal, angles to two, `zoom` to three, and the numbers of a [crop](#images) to five. It doesn't round the width `w` of a stroke.

## The content

| Key | Type | Meaning |
| --- | --- | --- |
| `version` | Number | The [version of the format](#versions). Without it, a reader assumes `2`. |
| `paper` | String | The [pattern of the paper](#paper): `ruled`, `grid`, `dots`, `isometric_grid`, `isometric_dots` or `blank`. The default is `ruled`. |
| `layout` | String | `pages` for a column of [sheets](#sheets), or `infinite` for one surface without borders. The default is `pages`. |
| `view` | Object | Optional: what the user saw when Trilium last saved the content. `x` and `y` are the point of the paper in the middle of the visible area, and `zoom` is `1` for 100%. Trilium limits a `zoom` above 0 to the range from 0.25 to 8. |
| `sheets` | Array | Optional: the sizes of [sheets](#sheets) that aren't A4, and the pages of PDF files on them |
| `pdfs` | Array of strings | Optional: the [PDF files](#pages-of-a-pdf) to which `sheets` refers |
| `objects` | Array | The [objects](#objects) on the paper: strokes, images, text boxes and note boxes |

Trilium writes the JSON without spaces. The order of the keys has no meaning. Trilium keeps unknown keys, at the top level and in each object. A stroke loses its unknown keys when the user erases a part of it. Of the pieces of a [cut highlighter stroke](#cut-highlighter-strokes), only the first one keeps its unknown keys.

### Versions

The content has the lowest version that is enough for its objects:

| `version` | Used when |
| --- | --- |
| `2` | None of the following is true. |
| `3` | At least one image, text box or note box is rotated. |
| `4` | At least one image is cropped. |

A reader treats all of these versions in the same way. Trilium shows a note with a higher version than it knows, but the user can't change it. For this reason, a writer doesn't use a higher number than necessary.

### Sheets

With the layout `pages`, the note is a column of sheets. Each sheet is A4, 794 × 1123 units, unless `sheets` has another size for it. `sheets[0]` is for the first sheet, and so on. An entry has one of these forms:

| Entry | Meaning |
| --- | --- |
| `[width, height]` | The size of the sheet |
| `[width, height, pdf, page]` | The size, and a [page of a PDF](#pages-of-a-pdf) on the sheet. `pdf` is the position of the file in `pdfs`, and `page` is the number of the page. Both are counted from 0. |

The sheets lie one below the other with a gap of 24 units. Each one is centered horizontally at `x` = 397, the middle of an A4 sheet:

```
left(n) = (794 - width(n)) / 2
top(0)  = 0
top(n)  = top(n - 1) + height(n - 1) + 24
```

With `"sheets": [[612,792],[1000,500]]`, the first four sheets have these positions:

| Sheet | Size | Left | Top |
| --- | --- | ---: | ---: |
| 1 | 612 × 792 | 91 | 0 |
| 2 | 1000 × 500 | \-103 | 816 |
| 3 | 794 × 1123 | 0 | 1340 |
| 4 | 794 × 1123 | 0 | 2487 |

*   **The number of sheets** isn't stored. A note has the sheets up to the last one with an object on it, and at least as many sheets as `sheets` has entries. On the screen, Trilium also shows an empty sheet after the last one with an object on it, unless `sheets` already has one there.
*   **Limits.** A side is from 16 to 20,000 units long, and `sheets` has at most 10,000 entries. The first entry that a reader can't read ends the list, and all sheets from there on are A4.
*   **The layout `infinite`** has no sheets: the paper has no edges, and its pattern is aligned to (0, 0). On the screen, however, Trilium still draws the PDF pages of `sheets`, at the positions that they have with the layout `pages`. In print, it leaves them out. A program that changes the note must keep `sheets` and `pdfs`.

### Pages of a PDF

When the user writes on a PDF, each page of the file lies on a sheet of its own, under all objects. This is such a note with three pages and without ink:

```json
{"version":2,"paper":"blank","layout":"pages","pdfs":["api/attachments/B6J0zdh47hXM/open"],"sheets":[[816,1056,0,0],[816,1056,0,1],[1056,816,0,2]],"objects":[]}
```

*   The PDF is an [attachment](../Content%20storage.md?bookmark=attachments) of the handwriting note with the role `file` and the MIME type `application/pdf`. Its address in `pdfs` must have the form `api/attachments/<attachmentId>/open`.
*   A sheet for a page has the size of the page. A PDF measures in points of 1/72 inch, so the size in units is the size in points × 96/72, rounded to one decimal.
*   When the sheet and the page have different sizes, the page is scaled so that it fits, without changing its proportions. It is at the top of the sheet, and centered from left to right.
*   When the attachment or the page doesn't exist, the sheet is empty paper, and the ink is still there.

### Paper

Only the name of the pattern is stored. The lines are blue, `rgb(0,130,255)`, 1 unit wide and with an opacity of 20%. The dots have the same color, a diameter of 2 units and an opacity of 30%. Positions start at the top left corner of each sheet, or at (0, 0) with the layout `infinite`. `k` and `i` are whole numbers:

| `paper` | Pattern |
| --- | --- |
| `ruled` | Horizontal lines, 32 units apart. The first line of a sheet is at 106.667, and none is in the last 80 units of the sheet. Without sheets, the lines are at the multiples of 32. |
| `grid` | Horizontal and vertical lines at the multiples of 32 |
| `dots` | Dots where the lines of `grid` would cross |
| `isometric_grid` | Vertical lines at the multiples of 27.713, and the slanted lines `y = 32 * k + x / 1.7320508` and `y = 32 * k - x / 1.7320508` |
| `isometric_dots` | Dots at `(55.426 * i, 32 * k)` and at `(55.426 * i + 27.713, 32 * k + 16)` |
| `blank` | Nothing |

On a sheet, lines and dots that are closer than 0.5 units to its edge are left out.

## Objects

The key `o` is the kind of an object:

| `o` | Kind |
| --- | --- |
| Missing | [Stroke](#strokes) |
| `image` | [Image](#images) |
| `text` | [Text box](#text-boxes) |
| `note` | [Note box](#note-boxes) |

Objects of all kinds can have these two keys:

| Key | Type | Meaning |
| --- | --- | --- |
| `id` | String | The ID of the object, unique in the note. Trilium uses ten random letters and digits. |
| `at` | Number | Optional: when the object was made, in milliseconds since 1970-01-01 00:00 UTC. Objects that Trilium converted from another format, such as a canvas or a Xournal++ file, don't have it. |

Which object covers another one depends first on their kinds. This is the order from the bottom to the top:

1.  The paper, and the page of a PDF
2.  Images
3.  Note boxes
4.  Strokes
5.  Text boxes

Objects of the same kind have the order of `objects`, and a later object covers an earlier one. In print and in the [picture of the note](#attachments-and-attributes), Trilium leaves the note boxes out.

### Strokes

A stroke is what the user drew without lifting the pen.

| Key | Type | Default | Meaning |
| --- | --- | --- | --- |
| `p` | Array of whole numbers | None | The [points](#points). A stroke without them is unreadable. |
| `w` | Number | `3` | The width in units, more than 0 and at most 60. With a pen, the pressure changes it. |
| `t` | String | Pen | `h` for a highlighter |
| `c` | String | The color of normal text | The color, usually as `#rrggbb`. Without it, the ink has the color of normal text: black or nearly black on light paper and in print, and nearly white on dark paper. |
| `k` | Whole number | `60` | How much the pressure changes the width, from 0 to 100. A highlighter doesn't have it, because its width is always `w`. |
| `s` | Number | Not set | `1` when the device didn't measure the pressure, for example a mouse or a finger. The pressures in `p` then have no meaning, and the speed of the stroke gives its width. |
| `g` | String | None | For a [highlighter stroke that was cut](#cut-highlighter-strokes): the ID that its pieces share |

The ink of a pen covers what is under it. A highlighter has an opacity of 50%, and it only darkens the colors under it. Each of the values red, green and blue becomes `(min(highlighter, under) + under) / 2`, where `highlighter` is the value of the highlighter and `under` is the value of the color under it. On white paper, `#e5e64d` gives `rgb(242,242,166)`. On dark paper, a highlighter lightens the colors instead, with `max` in place of `min`.

Trilium can turn a stroke into a straight line, a rectangle, an ellipse or another shape. The result is an ordinary stroke, whose points lie on the shape.

### Points

`p` has three numbers for each point: `x`, `y` and the pressure. The first point has absolute values, and each further one has **the differences from the previous point**, including the pressure:

```
[692, 1832, 51,   67, 96, 64,   66, 86, 38]
```

| Point | Sums | `x` | `y` | Pressure |
| --- | --- | ---: | ---: | ---: |
| 1 | 692, 1832, 51 | 69.2 | 183.2 | 51 / 255 = 0.2 |
| 2 | 692 + 67, 1832 + 96, 51 + 64 | 75.9 | 192.8 | 115 / 255 = 0.451 |
| 3 | 759 + 66, 1928 + 86, 115 + 38 | 82.5 | 201.4 | 153 / 255 = 0.6 |

*   Positions are in tenths of a unit, so a reader divides the sums by 10. The pressure is from 0 to 255.
*   A stroke has at least one point. When the last point has fewer than three numbers, a reader ignores it. When one of the values isn't a number, the whole stroke is unreadable.
*   A writer calculates the rounded absolute values first, and then their differences. Otherwise, the rounding errors add up.

### Cut highlighter strokes

When the user erases a part of a stroke, Trilium saves the pieces that are left as separate strokes, with the `at` of the original stroke. They never have `s`, because Trilium writes the pressures that it calculated into `p`. The pieces of a pen stroke are independent of each other.

With a highlighter, the pieces belong together, because they are drawn as one shape. Otherwise, the ink would be darker where they overlap. All of them have the same ID in `g`, which is also the `id` of the first piece. The other pieces have this ID with `-1`, `-2` and so on at the end:

```json
[
  {"id": "k9U0y505QV", "at": 1798281259819, "t": "h", "c": "#e5e64d", "w": 20, "g": "k9U0y505QV", "p": [927, 3540, 128, 159, 0, 0, 160, 0, -36, 159, 0, -16, 159, 0, -7, 160, 0, -4, 159, 0, -3, 283, 0, -15]},
  {"id": "k9U0y505QV-1", "at": 1798281259819, "t": "h", "c": "#e5e64d", "w": 20, "g": "k9U0y505QV", "p": [2557, 3540, 31, 283, 0, -7, 319, 0, -7, 319, 0, -5, 319, 0, -3]}
]
```

A reader draws highlighter strokes with the same `g`, `c` and `w` together, as one shape. It ignores the `g` of a pen stroke.

### Images

| Key | Type | Meaning |
| --- | --- | --- |
| `url` | String | The address of an [attachment](../Content%20storage.md?bookmark=attachments) of the note with the role `image`, in the form `api/attachments/<attachmentId>/image/<name>`. Trilium doesn't show an image with any other address. |
| `x`, `y`, `w`, `h` | Number | The rectangle of the image before it is rotated. The picture fills it completely, even when the proportions are different. |
| `r` | Number | Optional: the angle by which the image is rotated around **its center** |
| `c` | Array | Optional: the visible part of a cropped picture, `[x, y, width, height]`. The numbers are fractions of the width and the height of the picture, from 0 to 1. This part fills the rectangle. |

For example, `"c": [0.5, 0, 0.5, 1]` shows the right half of the picture. The name at the end of `url` has no meaning, and it can't contain `/`, `?` or `#`.

### Text boxes

| Key | Type | Meaning |
| --- | --- | --- |
| `x`, `y` | Number | The top left corner |
| `w` | Number | The width. The height isn't stored: it is the height of the text. |
| `html` | String | The text as HTML |
| `s` | Number | Optional: the font size in units, from 4 to 400. Without it, the text has the font size of text notes, which is 17.6 units. On a device whose [option](../Option%20reference.md?bookmark=look) `overrideThemeFonts` is `true`, it is 17.6 × `mainFontSize` / 100 × `detailFontSize` / 100. |
| `r` | Number | Optional: the angle by which the box is rotated around **its top left corner** |

*   The box itself is invisible. It has a padding of 8 units on the left and the right, and of 4 units at the top and the bottom.
*   With `s`, a line of text is 1.25 times as high as the font size, and there is no gap between two paragraphs. Without `s`, a line is 1.5 times as high as the font size, and the gap is 16 units.
*   The text has the font of text notes. In the default theme, this is the sans serif font Inter. With `overrideThemeFonts`, it is the font in the option `detailFontFamily`. Text without a color of its own has the color of a stroke without `c`.
*   `html` has the same HTML as a [text note](Text%20notes.md), but not all of its elements. Paragraphs, headings, lists, to-do lists, tables, block quotes, admonitions, code blocks, formulas, horizontal rules, images, links and [inline formatting](Text%20notes.md?bookmark=inline-formatting) are possible. Trilium can lose other elements when the user edits the box. Nothing checks the HTML when it is stored, so a program that shows it must remove scripts, frames and event attributes itself.
*   [Links to notes](Links%20and%20embeds.md?bookmark=internal-links) have the form that they have in a text note.
*   Trilium doesn't save a text box that the user left empty, but a reader must accept one.

### Note boxes

A note box is a frame that shows another note of the document.

| Key | Type | Meaning |
| --- | --- | --- |
| `noteId` | String | The ID of the other note |
| `x`, `y`, `w`, `h` | Number | The frame before it is rotated |
| `r` | Number | Optional: the angle by which the frame is rotated around **its top left corner** |

The content of the other note isn't copied. A reader that can't show the note can write its title into the frame.

### Colors on dark paper

The `c` of a stroke is the color that the user chose, and paper is normally white. In a dark theme, Trilium shows dark paper, unless the note has the label `alwaysLight`. So that the ink stays visible, Trilium then changes some colors on the screen, but not in the content:

*   On dark paper, it changes colors with a lightness below 50%. On light paper, it changes colors with a lightness of 90% or more.
*   The lightness is the average of the highest and the lowest of the three values red, green and blue, where 255 is 100%.
*   Trilium adds `255 - highest - lowest` to all three values. `#333333` becomes `#cccccc`, and `#4d1a1a` becomes `#e5b2b2`.

A reader that shows the note on white paper needs only the rule for light paper: it draws `#f5f5f5`, for example, as `#0a0a0a`. Trilium does the same in print. Trilium doesn't change colors in any other form than `#rgb` and `#rrggbb`.

## Drawing a stroke

The points of a stroke are its center line. There are two ways to draw it. The simple one is enough to read and to print the ink, and the exact one gives the same shape as Trilium.

Both ways use the decoded [points](#points), with positions in units and pressures from 0 to 1. `T` is the influence of the pressure: `k / 100` for a pen, 0.6 without `k`, and 0 for a highlighter.

### The simple way

Draw a line with round ends from each point to the next. The width at a point depends on its pressure, and it changes evenly between two points:

```
width = w * (1 - 2 * T * (0.5 - pressure))
```

With the default of 60 for `k`, a pressure of 0 gives 40% of `w`, a pressure of 0.5 gives `w`, and a pressure of 1 gives 160% of `w`. A stroke with a single point is a dot with this width.

For a pen stroke with `s`, the pressure follows from the speed. The first point has the pressure 0.5. For each further point, `d` is the distance to the point before, and `before` is the pressure of that point:

```
speed    = min(1, d / w)
pressure = min(1, before + (1 - speed - before) * speed * 0.275)
```

A highlighter stroke, together with all of its [pieces](#cut-highlighter-strokes), must be drawn as one shape. When each line is drawn with an opacity of 50%, the ink is too dark where the lines meet.

For handwriting with a width of 3 units, the edge of this drawing is usually less than 0.25 units away from the edge that Trilium draws, and nearly always less than 1 unit.

### The exact outline

Trilium fills a shape, and calculates its outline from the points in four steps. It uses the algorithm of the open source library [perfect-freehand](https://github.com/steveruizok/perfect-freehand) 1.2.3, with some changes. Strokes with one or two points need [some preparation](#strokes-with-one-or-two-points) first.

The text below uses this notation. Points and directions are pairs of numbers. Two pairs are added and subtracted component by component, and a pair is multiplied by a single number:

```
|a|              the length of a: the square root of a.x * a.x + a.y * a.y
a . b            a.x * b.x + a.y * b.y
side(a)          (a.y, -a.x)
turn(a, c, r)    a turned around c by the angle r, in radians. With d = a - c:
                 (c.x + d.x * cos(r) - d.y * sin(r), c.y + d.x * sin(r) + d.y * cos(r))
S                the width w of the stroke
T                the influence of the pressure, as defined above
H                pi + 0.0001, a little more than half a turn
```

**Step 1: smooth the points.** The result is a list of smooth points. Each one has a `position`, a `pressure`, the direction `back` to the previous smooth point, and `run`, the length of the path from the start.

```
the first smooth point: position and pressure of the first point, back = (1, 1), run = 0
                        with s, its pressure is 0.5
run = 0
for each other point P of the stroke:
    B = the last smooth point until now
    position = P.position                                       if P is the last point of the stroke
               B.position + (P.position - B.position) * 0.7025   otherwise
    if position = B.position: continue with the next point
    d = |position - B.position|
    run = run + d
    if there is only one smooth point, run < S, and P isn't the last point: continue with the next point
    pressure = P.pressure
    if the stroke has s:
        speed = min(1, d / S)
        pressure = min(1, B.pressure + (1 - speed - B.pressure) * speed * 0.275)
    add a smooth point with position, pressure, back = (B.position - position) / d, and run
    if this is the second smooth point: copy its pressure and its back into the first one
```

**Step 2: the two sides.** The outline has a left and a right side. Each smooth point normally adds one point to each of them. At a sharp turn, it adds half a circle to each.

```
left = empty, right = empty
total = run of the last smooth point
direction = back of the first smooth point
lastLeft = lastRight = position of the first smooth point
turned = false
for each smooth point Q, with its number i, starting with 0:
    if Q isn't the last one and total - Q.run < 0.003: continue with the next one
    radius = max(0.00001, S * (0.5 - T * (0.5 - Q.pressure)))
    next  = back of the next smooth point, or Q.back for the last one
    ahead = Q.back . next
    if ahead < 0, or if both Q.back . direction < 0 and turned = false:
        o = side(direction) * radius
        for n = 0, 1, 2, ... 13:
            add turn(Q.position - o, Q.position, H * n / 13) to left
            add turn(Q.position + o, Q.position, -H * n / 13) to right
        lastLeft = the last point of left, lastRight = the last point of right
        if ahead < 0: turned = true
        continue with the next one
    turned = false
    if Q is the last one:
        o = side(Q.back) * radius
        add Q.position - o to left, and Q.position + o to right
        stop
    o = side(next + (Q.back - next) * ahead) * radius
    L = Q.position - o, R = Q.position + o
    if i < 2 or |lastLeft - L| > S * 0.1:  add L to left,  lastLeft = L
    if i < 2 or |lastRight - R| > S * 0.1: add R to right, lastRight = R
    direction = Q.back
```

**Step 3: the ends.** Both ends are round. `first` and `last` are the positions of the first and the last smooth point, and `radius` is the radius of the last smooth point from step 2.

```
start = turn(first point of right, first, H * n / 13)       for n = 1, 2, ... 13
e     = last + side(-(back of the last smooth point)) * radius
end   = turn(e, last, 3 * H * n / 29)                       for n = 1, 2, ... 29
outline = left, then end, then right in reverse order, then start
```

Step 1 gives only one smooth point when all points have the same position, or when the stroke ends exactly at its start before `run` reaches `S`. The outline is a circle then:

```
outline = turn(first + (0.70710678, -0.70710678) * radius, first, 2 * H * n / 13)       for n = 1, 2, ... 13
```

**Step 4: fill the shape.** The path starts at the first point of `outline`. For each point of `outline`, a quadratic Bézier curve with this point as its control point leads to the middle between this point and the next one. After the last point, the next one is the first point again. The shape is filled with the nonzero rule. All pieces of a cut highlighter stroke are filled together.

### Strokes with one or two points

These strokes get more points before step 1:

*   **Two points** `A` and `B` become five points at `A + (B - A) * n / 4`, for `n` from 0 to 4. The same formula gives their pressures.
*   **One point** `A` gets a second point at `A + (0.001, 0.001)` with the same pressure.

Step 1 has two differences for them:

*   Each smooth point keeps the pressure of its point, even with `s`.
*   The second smooth point copies only `back` into the first one, not the pressure.

When such a pen stroke has `s`, its pressures are replaced after step 1. In this calculation, `d` is the distance to the smooth point before, and 0 for the first one:

```
follow(q, d) = min(1, q + (1 - speed - q) * speed * 0.275)       with speed = min(1, d / S)

q = pressure of the first smooth point
for each of the first ten smooth points: q = (q + follow(q, d)) / 2
for each smooth point:                   q = follow(q, d), and this is its new pressure
```

The steps 2 to 4 are the same as for all other strokes.

### Test values

With these strokes, a program can check its results. The numbers come from Trilium, rounded to three decimals.

The first stroke has a gentle curve and real pressures:

```json
{
  "stroke": {"w": 4, "p": [100, 100, 100, 60, 20, 40, 60, 0, 20, 50, -30, -30]},
  "smoothPoints": [
    {"position": [10, 10], "pressure": 0.549, "back": [-0.949, -0.316], "run": 0},
    {"position": [14.215, 11.405], "pressure": 0.549, "back": [-0.949, -0.316], "run": 4.443},
    {"position": [19.684, 11.823], "pressure": 0.627, "back": [-0.997, -0.076], "run": 9.928},
    {"position": [27, 9], "pressure": 0.51, "back": [-0.933, 0.36], "run": 17.77}
  ],
  "outline": [
    [10.67, 7.991], [14.869, 9.393], [19.762, 9.538], [26.272, 7.112], [26.912, 6.978], [27.563, 7.056], [28.154, 7.338],
    [28.624, 7.793], [28.925, 8.375], [29.023, 9.022], [28.91, 9.667], [28.597, 10.242], [28.117, 10.687], [27.52, 10.956],
    [26.868, 11.019], [26.23, 10.871], [25.673, 10.528], [25.255, 10.024], [25.019, 9.413], [24.991, 8.759], [25.173, 8.13],
    [25.546, 7.592], [26.072, 7.202], [26.695, 7], [27.35, 7.007], [27.968, 7.223], [28.484, 7.625], [28.846, 8.171],
    [29.014, 8.804], [28.971, 9.457], [28.722, 10.063], [28.293, 10.557], [27.728, 10.888], [27.728, 10.888], [19.606, 14.108],
    [13.561, 13.417], [9.33, 12.009], [8.869, 11.79], [8.473, 11.468], [8.167, 11.06], [7.966, 10.59], [7.884, 10.086],
    [7.925, 9.577], [8.086, 9.093], [8.359, 8.661], [8.727, 8.308], [9.169, 8.052], [9.66, 7.91], [10.17, 7.889],
    [10.67, 7.991]
  ]
}
```

The second one comes from a mouse, and it has a sharp turn at the third smooth point:

```json
{
  "stroke": {"w": 4, "s": 1, "p": [100, 100, 128, 100, 0, 0, 100, 0, 0, -80, 30, 0, -100, 10, 0]},
  "smoothPoints": [
    {"position": [10, 10], "pressure": 0.363, "back": [-1, 0], "run": 0},
    {"position": [17.025, 10], "pressure": 0.363, "back": [-1, 0], "run": 7.025},
    {"position": [26.14, 10], "pressure": 0.263, "back": [-1, 0], "run": 16.14},
    {"position": [23.232, 12.108], "pressure": 0.223, "back": [0.81, -0.587], "run": 19.732},
    {"position": [12, 14], "pressure": 0.162, "back": [0.986, -0.166], "run": 31.122}
  ],
  "outline": [
    [10, 8.33], [17.025, 8.33], [26.14, 8.569], [26.482, 8.611], [26.805, 8.733], [27.089, 8.929], [27.317, 9.187],
    [27.478, 9.493], [27.56, 9.828], [27.56, 10.173], [27.478, 10.507], [27.317, 10.813], [27.089, 11.071], [26.805, 11.267],
    [26.482, 11.389], [26.14, 11.431], [23.957, 13.213], [12.197, 15.172], [11.813, 15.173], [11.448, 15.052], [11.141, 14.821],
    [10.924, 14.504], [10.819, 14.134], [10.838, 13.75], [10.979, 13.392], [11.227, 13.098], [11.555, 12.898], [11.931, 12.814],
    [12.313, 12.854], [12.663, 13.014], [12.943, 13.277], [13.124, 13.616], [13.188, 13.995], [13.128, 14.375], [12.949, 14.715],
    [12.671, 14.981], [12.323, 15.144], [11.941, 15.187], [11.565, 15.106], [11.235, 14.909], [10.984, 14.617], [10.841, 14.26],
    [10.818, 13.876], [10.92, 13.506], [11.134, 13.186], [11.439, 12.952], [11.803, 12.828], [11.803, 12.828], [22.506, 11.002],
    [26.14, 8.569], [26.482, 8.611], [26.805, 8.733], [27.089, 8.929], [27.317, 9.187], [27.478, 9.493], [27.56, 9.827],
    [27.56, 10.172], [27.478, 10.507], [27.317, 10.813], [27.089, 11.071], [26.805, 11.267], [26.482, 11.389], [26.14, 11.431],
    [17.025, 11.67], [10, 11.67], [9.6, 11.621], [9.224, 11.479], [8.893, 11.25], [8.626, 10.949], [8.439, 10.592],
    [8.342, 10.201], [8.342, 9.799], [8.439, 9.408], [8.626, 9.051], [8.893, 8.75], [9.224, 8.521], [9.6, 8.378],
    [10, 8.33]
  ]
}
```

The third one also comes from a mouse, and it has only two points. The smooth points have the replaced pressures:

```json
{
  "stroke": {"w": 3, "s": 1, "p": [100, 100, 128, 200, 100, 0]},
  "smoothPoints": [
    {"position": [10, 10], "pressure": 0.278, "back": [-0.894, -0.447], "run": 0},
    {"position": [13.512, 11.756], "pressure": 0.201, "back": [-0.894, -0.447], "run": 3.927},
    {"position": [18.07, 14.035], "pressure": 0.146, "back": [-0.894, -0.447], "run": 9.022},
    {"position": [22.938, 16.469], "pressure": 0.106, "back": [-0.894, -0.447], "run": 14.465},
    {"position": [30, 20], "pressure": 0.077, "back": [-0.894, -0.447], "run": 22.361}
  ],
  "outline": [
    [10.492, 9.016], [13.943, 10.895], [18.456, 13.263], [23.292, 15.762], [30.33, 19.34], [30.524, 19.48], [30.662, 19.674],
    [30.732, 19.903], [30.724, 20.141], [30.641, 20.365], [30.491, 20.551], [30.289, 20.679], [30.057, 20.736], [29.819, 20.716],
    [29.6, 20.621], [29.423, 20.461], [29.306, 20.252], [29.262, 20.017], [29.295, 19.781], [29.402, 19.567], [29.571, 19.399],
    [29.786, 19.294], [30.023, 19.262], [30.257, 19.308], [30.464, 19.426], [30.623, 19.605], [30.717, 19.824], [30.735, 20.062],
    [30.677, 20.294], [30.548, 20.495], [30.361, 20.644], [30.137, 20.725], [29.898, 20.731], [29.67, 20.66], [29.67, 20.66],
    [22.585, 17.176], [17.684, 14.807], [13.082, 12.617], [9.508, 10.984], [9.287, 10.838], [9.107, 10.643], [8.979, 10.41],
    [8.911, 10.154], [8.906, 9.889], [8.964, 9.63], [9.083, 9.393], [9.255, 9.191], [9.47, 9.036], [9.716, 8.937],
    [9.978, 8.9], [10.242, 8.927], [10.492, 9.016]
  ]
}
```

The dot `{"w":3,"p":[100,100,128]}` has an outline of 44 points. The first one is `[11.064, 8.938]`, and the last one is `[11.062, 8.936]`.

## Attachments and attributes

A handwriting note can have these [attachments](../Content%20storage.md?bookmark=attachments):

| Attachment | `role` | `mime` | `title` |
| --- | --- | --- | --- |
| A picture on the paper | `image` | The type of the picture | The name of the file |
| A PDF under the ink | `file` | `application/pdf` | The name of the file |
| The [picture of the note](../Note%20types.md?bookmark=pictures-of-notes) | `image` | `image/svg+xml` | `handwriting-export.svg` |

The first two belong to the content, and without them a part of the note is lost. The third one is only a preview. Its SVG contains only a picture made of pixels, so a reader must not use it instead of the content.

These attributes have a special meaning for a handwriting note:

| Attribute | Meaning |
| --- | --- |
| `~annotates` | The note has the ink that the user wrote on a PDF. The value is the note with this PDF. The handwriting note must also be a child of this note, because Trilium looks for the ink only there, and creates a new handwriting note when it finds none. |
| `#annotatedAttachment` | Together with `~annotates`: the ID of the attachment with the PDF, when the PDF is an attachment of the other note and not its content |
| `#alwaysLight` | The paper is light, even in a dark theme. |
| `~internalLink` | A link to a note in a text box. This is a [derived attribute](Links%20and%20embeds.md?bookmark=derived-attributes). |
| `~includeNoteLink` | The note in a note box. This is a derived attribute too. |

A note with `~annotates` has a copy of the PDF as its own attachment. When the original file changes later, Trilium doesn't change the copy.

## Unexpected content

| Content | What Trilium does |
| --- | --- |
| Empty content, `{}`, or JSON that isn't an object | It shows empty ruled paper. |
| Invalid JSON | The same. The first stroke of the user overwrites the content. |
| An unknown value of `paper` or `layout` | It uses the default. |
| `view` in which `x`, `y` or `zoom` isn't a number, or with a `zoom` of 0 or less | It ignores the key, and shows the start of the note. |
| An entry of `objects` that isn't a JSON object | It ignores the entry, and loses it at the next save. |
| An object with an unknown `o`, a stroke without points, or another object whose `url`, `html`, `noteId`, position or size is missing or invalid, such as a width of 0 | It doesn't show the object, but keeps it at its position in `objects`. |
| An object without an `id`, or whose `id` is empty or isn't a string | It adds one: `s`, `i`, `t` or `n` for the kind, and the position in `objects`, counted from 1, such as `s3`. |
| Two objects with the same `id` | It appends `_` to the second one. |
| `w` of a stroke above 60, or `s` of a text box below 4 or above 400 | It uses the nearest allowed value. With 0 or a negative number, it uses the default instead. |

A reader should treat these cases in the same way. When it can't read an object, it should report this, and not treat the note as empty.

## Writing a handwriting note

A writer should write `version`, `paper`, `layout` and `objects`, and `w` and `p` for each stroke, as Trilium does. Readers have defaults for `version`, `paper`, `layout` and `w`, but a stroke without `p` is unreadable. This content has a single stroke:

```json
{"version":2,"paper":"ruled","layout":"pages","objects":[{"id":"s1","w":3,"p":[692,1832,128,67,96,0,66,86,0,115,-163,0,134,-190,0]}]}
```

*   **IDs.** Any text that is unique in the note is a valid `id`. It must not change later.
*   **Unknown data.** Keep all keys and objects that aren't on this page, and keep the order of the objects.
*   **Lines of a constant width.** With `"k": 0`, the width of a pen is always `w`. With `"k": 100`, the width at a point is `2 * w * pressure`, which is useful when a program knows the exact widths.
*   **A source without a pressure.** Write 128 for every point: the first point has the pressure 128, and all further differences are 0. Leave out `s`: with it, the width would depend on the distances between the points.
*   **Points that are far apart.** Trilium [smooths the points](#the-exact-outline) when it draws a stroke. When they are far apart, the line doesn't pass through them, and it cuts the corners: with points that are 40 units apart, it misses a corner of 90 degrees by 17 units. Write the points at most 2 units apart, even on straight lines and before a corner. A stroke with a width of up to 20 then stays within about 1 unit of them. Only near its start, it can miss such a corner by about 4 units, because Trilium leaves out the first points there. With a width of 60, a stroke can miss the corner by about 3 units, and near its start by about 7 units.
*   **Images and PDF files** are attachments of the same note. Add the [attachment](../Content%20storage.md?bookmark=adding-an-attachment) before the content that mentions it.
*   **The picture of the note** is out of date after a change. A writer [marks it as deleted](../Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted), and [Trilium draws a new one](../Note%20types.md?bookmark=pictures-of-notes) when the user opens the note.

The [steps for every type of note](../Writing%20to%20a%20database.md?bookmark=changing-the-content-of-a-note) apply too.

## Older forms

Trilium has had handwriting notes since v0.108, and older content is still valid. v0.109 added the versions `3` and `4`, `r` for all boxes and images, `c` for images, and the papers `isometric_grid` and `isometric_dots`.