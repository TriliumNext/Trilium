# Canvas
A canvas is a drawing on an area of unlimited size, with shapes, lines, text, pen strokes and pictures. The note has the `type` `canvas` and the `mime` `application/json`. The content is JSON in the format of the drawing program Excalidraw, version 0.18.1 (MIT license). This page defines the whole format, so a program can read, draw and write a canvas without Excalidraw. A [drawing in a text note](#drawings-in-text-notes) has the same content.

This is the content of a canvas without elements. Trilium stores it without line breaks:

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [],
  "files": {},
  "appState": {"scrollX": 0, "scrollY": 0, "zoom": {"value": 1}, "gridModeEnabled": false, "viewBackgroundColor": "transparent"}
}
```

Each shape, text, line, pen stroke and picture is one object in `elements`. [Writing a canvas](#writing-a-canvas) has a complete example. A reader uses the default for a missing field, but a writer writes every field.

## The scene

| Key | Type | Meaning | When it is missing |
| --- | --- | --- | --- |
| `elements` | Array of objects | The [elements](#fields-of-every-element) of the drawing | The drawing is empty. |
| `appState` | Object | The [view](#the-view) | The default values |
| `files` | Object | The pictures of a [drawing in a text note](#drawings-in-text-notes). In a canvas, it is `{}`, because the pictures are [attachments](#pictures). | No pictures |
| `type`, `version` | String, number | The name of the format, `excalidraw`, and its version, `2` | Trilium doesn't check them. |
| `frame` | Object | Only in a [drawing in a text note](#drawings-in-text-notes): the part that the note shows | The view in `appState`, or the whole drawing when `appState` has no `zoom` |

At the next save, Trilium removes all other keys at this level.

### The view

| Key in `appState` | Type | Meaning | Default |
| --- | --- | --- | --- |
| `viewBackgroundColor` | String | The color of the background | `transparent` |
| `gridModeEnabled` | Boolean | `true` shows a grid with a line every 20 units. | `false` |
| `scrollX`, `scrollY` | Number | How far the drawing is moved in the window | `0` |
| `zoom` | Object | `{"value":1}`. The `value` is the zoom factor, from `0.1` to `30`, and `1` is 100%. | `1` |

The last two rows are the view at the last change of the drawing, and a reader can ignore them. With this view, a point is at this position on the screen:

```
x on the screen = (x + scrollX) * zoom.value
y on the screen = (y + scrollY) * zoom.value
```

Trilium opens the canvas at this view. When no element is visible there, the canvas looks empty. When a key other than `viewBackgroundColor` is missing, Trilium uses the default only [in the first canvas that the user opens in a tab](#unexpected-content). After another canvas in the same tab, it keeps the value of that canvas. A writer therefore writes all five keys, with [a view that shows the drawing](#writing-a-canvas). It leaves out other keys of Excalidraw, such as `currentItemStrokeColor`, because Trilium applies them to its editor and removes them at the next save.

### Units and colors

*   Positions and sizes have the same unit, which is one CSS pixel at a zoom of 100%. `x` grows to the right, and `y` grows downward. The values can be negative and can have decimals.
*   Angles are in radians, clockwise.
*   Colors are CSS colors, usually in the form `#rrggbb`. `transparent` means that nothing is drawn.
*   All colors are meant for a light background. In a dark theme, Trilium inverts them on the screen, unless the note has the label [`alwaysLight`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note). The stored colors stay the same. To show a drawing on a dark page in this way, a reader applies the CSS filter `invert(100%) hue-rotate(180deg)` to everything except the pictures. Among the pictures, Trilium inverts only the SVG files.

## Fields of every element

An element is an object. The fields of the next four tables belong to all types. The last column has the value that a reader uses when the field is missing.

Trilium keeps unknown fields. The order of the fields has no meaning.

### Position and size

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `x`, `y` | Number | The top left corner of the box around the element. For a line, an arrow and a pen stroke, it is the position of the first point instead. | `0` |
| `width`, `height` | Number | The size of this box | `0` |
| `angle` | Number | The rotation of the element around its [center](#order-and-rotation). The position and the size are the values before the rotation. | `0` |

### Look

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `strokeColor` | String | The color of the outline, of the line or of the text | `#1e1e1e` |
| `backgroundColor` | String | The color of the [fill](#outlines-and-fills). `transparent` is no fill. | `transparent` |
| `fillStyle` | String | The pattern of the fill: `solid`, `hachure`, `cross-hatch` or `zigzag` | `solid` |
| `strokeWidth` | Number | The width of the line. The user can choose 1, 2 and 4. `0` counts as missing. For a shape without an outline, a writer uses the `strokeColor` `transparent`. | `2` |
| `strokeStyle` | String | `solid`, `dashed` or `dotted` | `solid` |
| `roundness` | Object or `null` | `null`: sharp corners and straight lines. An object: [round corners](#round-corners) and [curved lines](#curved-lines). | `null` |
| `roughness` | Number | How much the lines look as if drawn by hand: `0` for exact lines, `1` for slightly uneven ones, `2` for more | `1` |
| `seed` | Integer | The seed of the random numbers for `roughness`. With the same `seed`, an element always looks the same. With `0`, it looks different each time that Trilium draws it. | `1` |
| `opacity` | Number | `0` is invisible, and `100` has no transparency. | `100` |

### Connections

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `groupIds` | Array of strings | The [groups](#groups) to which the element belongs | `[]` |
| `frameId` | String or `null` | The `id` of the [frame](#frames) around the element | `null` |
| `boundElements` | Array or `null` | The [text](#text-in-a-shape) in the element and the [arrows](#arrows-at-shapes) at it. Each entry has an `id` and the `type` `text` or `arrow`. | `[]` |
| `link` | String or `null` | A [link](#links) | `null` |
| `customData` | Object | Data of another program. Trilium keeps it. | None |

### Identity and changes

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `type` | String, required | The [type](#types-of-elements) of the element | None. Trilium removes the element. |
| `id` | String | The identifier, unique in the drawing. Trilium uses 21 random characters from `A-Z`, `a-z`, `0-9`, `_` and `-`, and accepts any other text. A writer uses [random text](#writing-a-canvas) too. | A random one |
| `index` | String or `null` | The [position in the order](#the-order-of-the-elements), as a sort key | A new one |
| `version` | Integer | A number that grows with every change of the element | `1` |
| `versionNonce` | Integer | A random number, new with every change | `0` |
| `updated` | Integer | The time of the last change, in milliseconds since 1970-01-01 00:00 UTC | The current time |
| `locked` | Boolean | `true`: the user must unlock the element before changing it. | `false` |
| `isDeleted` | Boolean | `true`: the element is deleted, and a reader ignores it. Trilium removes such elements when it saves the drawing. | `false` |

### The order of the elements

The order in the array is the order of drawing: a later element covers an earlier one. `index` repeats this order as a string, such as `a0`, `a1` or `a1V`, which Excalidraw needs to merge two versions of a drawing.

A reader ignores `index`. A writer leaves it out, or writes `null`, and Trilium then creates it when it loads the drawing. Such an element also gets a new `version`, `versionNonce` and `updated`. Trilium stores the new values only at the next save, usually after the first change of the user, so opening a canvas without `index` doesn't change its content.

A writer can also write the values itself. They count up in the order of the array: `a0` to `a9`, `aA` to `aZ`, `aa` to `az`, then `b00` to `bzz`, then `c000` to `czzz`, and so on. These rules apply to every value:

*   The digits are `0` to `9`, `A` to `Z` and `a` to `z`, in this order. After `a9` comes `aA`.
*   The first letter gives the number of digits: `a` for one digit, `b` for two and `c` for three.
*   For a position between two values, more digits can follow, but the last one isn't `0`. For example, `a1V` is between `a1` and `a2`, and `a10` isn't valid.
*   A value before `a0` starts with a capital letter: `Z` for one digit, `Y` for two. The value directly before `a0` is `Zz`.

When a program inserts or moves elements, it can keep the values of the others and leave out the `index` of the new ones, because Trilium corrects a wrong order. The program must not write a value of another form, such as `1`, `b` or `a10`. With such a value, the user might not be able to add elements to the drawing, or Trilium might not show it at all.

## Types of elements

| `type` | Element | Fields of its own |
| --- | --- | --- |
| `rectangle`, `diamond`, `ellipse` | A [shape](#shapes) | None |
| `text` | [Text](#text) | `text`, `originalText`, `fontSize`, `fontFamily`, `lineHeight`, `textAlign`, `verticalAlign`, `containerId`, `autoResize` |
| `line`, `arrow` | A [line or an arrow](#lines-and-arrows) | `points`, `startArrowhead`, `endArrowhead`, `startBinding`, `endBinding`, `lastCommittedPoint`. An arrow also has `elbowed`, and an elbow arrow `fixedSegments`, `startIsSpecial` and `endIsSpecial`. |
| `freedraw` | A [pen stroke](#pen-strokes) | `points`, `pressures`, `simulatePressure`, `lastCommittedPoint` |
| `image` | A [picture](#pictures) | `fileId`, `scale`, `crop`, `status` |
| `frame`, `magicframe` | A [frame](#frames) around other elements | `name` |
| `embeddable`, `iframe` | A [web page or a note](#web-pages-and-notes) | None |

A reader ignores an element of any other type. Trilium removes it at the next save.

The text that the user typed is in the `originalText` of the `text` elements and in the `name` of the frames. A program that doesn't draw, such as a search, needs only these two fields.

### Shapes

A shape touches all four sides of its box. The corners of a diamond are at the middles of the four sides of the box. When the user draws a shape, the `roundness` is `{"type":3}` for a rectangle and `{"type":2}` for a diamond or an ellipse, or `null` for sharp corners.

### Text

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `text` | String, required | The lines of the text as they are drawn, with `\n` between them | None. Trilium removes the element. |
| `originalText` | String | The text as the user typed it. When Trilium breaks a long line, the break is only in `text`. | The value of `text` |
| `fontSize` | Number, required | The size of the font. The user can choose 16, 20, 28 and 36. | None. Trilium doesn't draw the text. |
| `fontFamily` | Number, required | The font, see the next table | None. Trilium uses the same font as for an unknown number. |
| `lineHeight` | Number | The height of a line, as a factor of `fontSize` | `height` divided by the number of lines and by `fontSize`. Without a `height`, the value of the font. |
| `textAlign` | String | `left`, `center` or `right`: the position of the lines in the box | `left` |
| `verticalAlign` | String | `top`, `middle` or `bottom`: the position in a [shape](#text-in-a-shape). Without a shape, it has no meaning. | `top` |
| `containerId` | String or `null` | The `id` of the [shape or arrow](#text-in-a-shape) that has this text | `null` |
| `autoResize` | Boolean | `true`: the box is as wide as the text. `false`: the user chose the width, and Trilium breaks the lines there. | `true` |

*   To draw the text, a program uses `text`, because it has all line breaks. To get the words of the user, it reads `originalText`.
*   When a line is wider than the box, Trilium draws at most half of the `fontSize` beyond each side of the box, and cuts off the rest.
*   The color of the text is the `strokeColor`. The `backgroundColor` has no effect.

`fontFamily` is one of these numbers. The last two columns help to [draw the text](#lines-of-text) without the font:

| `fontFamily` | Font | Look | `lineHeight` | Ascent | Descent |
| --- | --- | --- | --- | --- | --- |
| `5` | Excalifont | Handwriting, the default | 1.25 | 0.886 | 0.374 |
| `6` | Nunito | Sans serif | 1.35 | 1.011 | 0.353 |
| `8` | Comic Shanns | Code | 1.25 | 0.750 | 0.250 |
| `7` | Lilita One | Headings | 1.15 | 0.923 | 0.220 |
| `9` | Liberation Sans | Sans serif | 1.15 | 0.905 | 0.212 |
| `1` | Virgil | Handwriting, the default of earlier versions | 1.25 | 0.886 | 0.374 |
| `2` | Helvetica | Sans serif | 1.15 | 0.770 | 0.230 |
| `3` | Cascadia | Code | 1.2 | 0.928 | 0.234 |

For any other number, Trilium keeps the number and uses the font Segoe UI Emoji, or the default font of the browser when the device doesn't have this font. The fonts aren't in the database.

### Lines and arrows

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `points` | Array of `[x, y]`, required | The points of the line, as distances from the `x` and `y` of the element. The first point is `[0, 0]`. There are at least two. | None. Without `points`, Trilium can't open the canvas at all. It removes an element with fewer than two points. |
| `startArrowhead`, `endArrowhead` | String or `null` | The [arrowheads](#arrowheads). `null` is none, and a `line` has none. | `null` at the start. At the end, `arrow` for an arrow. |
| `startBinding`, `endBinding` | Object or `null` | The [shapes](#arrows-at-shapes) to which the ends of an arrow are attached | `null` |
| `elbowed` | Boolean | Only for arrows. `true`: an elbow arrow, which has only horizontal and vertical lines. Its `points` are the corners. | `false` |
| `fixedSegments` | Array or `null` | Only for elbow arrows: the lines that the user moved. Each entry has `index`, the number of the end point in `points`, and `start` and `end`, which are copies of the two points. | `null` |
| `startIsSpecial`, `endIsSpecial` | Boolean or `null` | Only for elbow arrows. They have no meaning for a reader. | `null` |
| `lastCommittedPoint` | `[x, y]` or `null` | Excalidraw needs it while the user draws a line with several clicks, and the value can remain in the content afterward. A reader ignores it, and a writer writes `null`. | `null` |

*   With a `roundness`, the line is a [curve](#curved-lines) through all points. An elbow arrow has no `roundness`.
*   A line with at least three points is _closed_ when its first and last point are at most 8 units apart. A closed line can have a [fill](#outlines-and-fills). An arrow never has one.
*   `width` and `height` are the size of the smallest box around the `points`.

### Pen strokes

| Field | Type | Meaning |
| --- | --- | --- |
| `points` | Array of `[x, y]`, required | The path of the pen, as distances from the first point. There are at least two points. Without the field, Trilium can't open the canvas at all. |
| `pressures` | Array of numbers, required | The pressure of the pen at each point, from `0` to `1`. It is `[]` when the device doesn't measure the pressure. |
| `simulatePressure` | Boolean | `true`: a reader ignores `pressures`, and the [width](#the-width-of-a-pen-stroke) comes from the speed of the pen. `false`: the width comes from `pressures`. A missing field means `false`. |
| `lastCommittedPoint` | `[x, y]` or `null` | The same field as in [a line](#lines-and-arrows) |

*   A stroke is about six times as wide as its `strokeWidth`. A simple reader draws a line of this width through the points.
*   Trilium [smooths the path](#the-width-of-a-pen-stroke). When the points are far apart, the drawn stroke doesn't pass through them, and it ends before the last one. A writer puts the points at most 2 units apart, or uses a `line` instead.
*   Trilium stores half of the width that the user chose, so 0.5, 1 or 2. When the [option](../Option%20reference.md) `canvasThinStroke` is `false`, it stores the whole width.
*   When its first and last points are at most 8 units apart, a stroke can have a [fill](#outlines-and-fills), as a closed line can.
*   Trilium rounds the numbers of a pen stroke to three decimals.

### Pictures

The picture itself is an [attachment](../Content%20storage.md?bookmark=attachments) of the note. A reader finds it by its title. In a protected canvas, it must [decrypt the titles](../Protected%20notes.md?bookmark=reading-a-protected-row) first:

| Column | Value |
| --- | --- |
| `role` | `image` |
| `title` | The `fileId` of the element |
| `mime` | The MIME type of the picture, such as `image/png` |

| Field | Type | Meaning | Default |
| --- | --- | --- | --- |
| `fileId` | String, required | The title of the attachment. Any text is possible, but not `canvas-export.svg`. A writer uses [a different one for each picture](#writing-a-canvas). | None. Trilium shows an empty box. |
| `scale` | Array of two numbers | `-1` mirrors the picture: the first number horizontally, and the second vertically. | `[1, 1]` |
| `crop` | Object or `null` | The visible part, when the user cropped the picture. `x`, `y`, `width` and `height` are the part, and `naturalWidth` and `naturalHeight` the size of the whole picture, all in pixels of the picture. | `null` |
| `status` | String | `pending`, `saved` or `error`. It has no meaning for a reader, and pictures that Trilium shows correctly often have `pending`. | `pending` |

*   The size on the canvas is the `width` and the `height` of the element.
*   When the user inserts a picture, its `fileId` is the SHA-1 hash of the file that the user chose, in 40 hexadecimal digits, or 40 random characters when the browser is connected without HTTPS. It isn't the hash of the attachment, because Trilium writes the picture again, with at most 1,440 pixels on the longer side. For an SVG file, however, it is the hash of the attachment, because Trilium rewrites this file before it computes the hash. A picture from another note has 20 random characters and an extension.
*   Several elements can have the same `fileId`, and then they show the same attachment.
*   A writer must not change the title of the attachment. When no attachment has this title, Trilium shows an empty box, and keeps the element.

### Frames

A frame is a rectangle with a name. The elements inside it have its `id` in their `frameId`. A frame hides the parts of its elements that are outside of it.

`name` is a string, or `null` when the user gave no name. Trilium then shows _Frame_. The type `magicframe` is a frame that Excalidraw uses for its AI features, and its name is then _AI Frame_. All other fields work in the same way.

### Web pages and notes

An `embeddable` is a box that shows the target of its [`link`](#links), which is a note or a page on the web. Trilium shows the pages of these sites: YouTube, Vimeo, Figma, GitHub Gist, X, StackBlitz, Val Town, Giphy, Reddit, SimplePDF and link.excalidraw.com. For any other address, the box has only the address as text. Trilium creates the box for a note with a width of 480 and a height of 320.

An `iframe` is a box with a page that an AI feature of Excalidraw made. Trilium can't create this type, but keeps it. Its `customData` has the page:

```json
{"generationData": {"status": "done", "html": "<!DOCTYPE html><html><body>Hello</body></html>"}}
```

`status` can also be `pending`, or `error` with a `code` and a `message`. Then the object has no `html`.

## Connected elements

Elements refer to each other by their `id`, and to the attachments by their title:

```mermaid
flowchart LR
    label["Text"] -- "containerId" --> box["Shape"]
    box -- "boundElements" --> label
    arrow["Arrow"] -- "startBinding, endBinding" --> box
    box -- "boundElements" --> arrow
    any["Any element"] -- "frameId" --> frame["Frame"]
    picture["Picture"] -- "fileId = title" --> attachment[("Attachment")]
```

A shape and its text refer to each other, and so do a shape and an arrow. A writer must write both references. When the element in `containerId`, `frameId` or a binding doesn't exist, Trilium changes this field to `null`. From `boundElements`, it removes each entry whose element doesn't exist. The element that has the field stays in the drawing.

### Groups

A group has no element of its own. All elements that have the same text in `groupIds` belong to one group. When a group is inside another one, the ID of the inner group comes first, for example `["inner","outer"]`. Any text can be the ID of a group.

### Text in a shape

A rectangle, a diamond, an ellipse and an arrow can have one text. The text has the `id` of the shape in `containerId`, and the shape has the text in `boundElements`.

Such text is an element with its own `x` and `y`, and a reader draws it there. Trilium moves the text when the user moves the shape, but not when it loads a drawing. For this reason, a program that adds text to a shape, or moves the shape, computes the position:

1.  Take the inner box of the shape. For a rectangle, it is the whole box. For an ellipse, it has the same center, and the width and the height divided by the square root of 2. For a diamond, it has the same center, and half of the width and of the height.
2.  Make this box smaller by 5 on each side.
3.  Place the text in this smaller box according to `textAlign` and `verticalAlign`.

A line that is wider than this smaller box needs a line break in `text`. For a single word that is wider, use a smaller `fontSize` or a larger shape. Otherwise, Trilium divides the word between two letters when the user edits the text. When the shape has an `angle`, the text has the same one.

The text of an arrow is always at the [middle of the arrow](#lines-of-text). A reader ignores its `x` and `y`, and a writer can write any position.

### Arrows at shapes

An arrow can be attached to a shape, a `text` element, a picture, a frame or a web page. When the user moves this element, the end of the arrow follows it. The reference to the element is in `startBinding` or `endBinding` of the arrow:

| Field | Type | Meaning |
| --- | --- | --- |
| `elementId` | String | The `id` of the element. This element has the arrow in its `boundElements`. |
| `focus` | Number | The point at which the arrow aims: `0` is the center of the element. `1` is its corner at the left side of the arrow, and `-1` its corner at the right side, looking along the arrow toward the element. |
| `gap` | Number | The shortest distance between the end of the arrow and the outline of the element, at least 1 |
| `fixedPoint` | Array of two numbers | Only for elbow arrows, and required there: the position on the element, as a fraction of its width and of its height. `[0, 0.5001]` is the middle of the left side. Without it, Trilium changes the whole binding to `null`. |

To connect two shapes with a straight arrow, a writer uses a `focus` of `0` at both ends. The arrow is then on the line between the two centers, and each end is where this line leaves the shape, moved out by the `gap`:

```
a, b   = half of the width and half of the height of the shape, each plus the gap
dx, dy = the vector from the center of the shape to the center of the other shape

rectangle: t = min(a / |dx|, b / |dy|)
ellipse:   t = 1 / sqrt((dx / a)^2 + (dy / b)^2)
diamond:   t = 1 / (|dx| / a + |dy| / b)

end = center of the shape + t * (dx, dy)
```

In the formula for the rectangle, leave out the term that divides by `dx` or `dy` when this number is 0. A small difference does no harm, for example at a round corner: Trilium computes both ends again when the user moves one of the shapes.

The `points` of the arrow are always up to date, so a reader doesn't need the bindings to draw it. A program that moves a shape must move the ends of its arrows too, because Trilium doesn't correct them when it loads the drawing.

## Links

Every element can have a `link`:

| Value | Target |
| --- | --- |
| `root/<noteId>` | A note. Trilium writes this form, without a `#`. |
| `#root/<noteId>/.../<noteId>` | A note, too. The last ID is the target, as in every [internal link](Links%20and%20embeds.md?bookmark=internal-links). The `#` and the IDs between `root` and the last one are optional. In the form `#<noteId>`, a click opens the note too, but an `embeddable` shows only the address. |
| `https://example.com/` | An address on the web. It needs its scheme: with `example.com`, a click does nothing. |
| `<address>?element=<id>#root/<noteId>` | An element or a group in the canvas `<noteId>`, normally this canvas. `<id>` is the `id` of the element or the ID of the group, and `<address>` is the URL of Trilium's window at the time when the user created the link. IDs can be between `root` and the last one. Parameters such as `?ntxId=nF0tDN` can follow the note ID, and have no meaning. |

When the user clicks a link to an element, Trilium opens the whole link in a new browser window, which shows the element. A writer therefore uses the address at which the user opens Trilium, such as `http://localhost:8080/`. A link that was created in the desktop app starts with `trilium-app://app/`, and a click on it does nothing.

A note that the user adds to a canvas becomes one of these elements, always with a link to the note:

| Element | What the user added |
| --- | --- |
| `embeddable` | The note itself, in a box |
| `text` with the title of the note | A link to the note |
| `image` with a copy of the picture | An [image note](Files%20and%20images.md?bookmark=images), or a file note whose MIME type is an image |

Trilium derives [no attributes](Links%20and%20embeds.md?bookmark=derived-attributes) from these links, so the target doesn't show the canvas in its backlinks. Don't add an `internalLink` relation to a canvas, because Trilium marks it as deleted at the next save of the canvas.

## Drawing a scene

These rules give the drawing as Trilium shows it, with exact lines. The uneven lines for `roughness` are random, and a program can leave them out.

### Order and rotation

1.  Draw the elements in the order of the array, except for two cases. The text of a shape or of an arrow comes directly after it. The `embeddable` and `iframe` elements come last, above all others.
2.  Rotate each element by its `angle` around its center. The center is the middle of the box with `x`, `y`, `width` and `height`. For a line, an arrow and a pen stroke, it is the middle of the smallest box around the drawn line.
3.  Multiply the `opacity` of an element by the `opacity` of its frame.
4.  Leave out the parts of an element that are outside of its frame.

### Outlines and fills

The line is `strokeWidth` wide, and its middle is on the edge of the shape. Its ends and corners are round.

| `strokeStyle` | Dash | Gap | Width of the line |
| --- | --- | --- | --- |
| `solid` |  |  | `strokeWidth` |
| `dashed` | 8 | 8 + `strokeWidth` | `strokeWidth` + 0.5 |
| `dotted` | 1.5 | 6 + `strokeWidth` | `strokeWidth` + 0.5 |

The shapes have a fill, and so do closed lines and pen strokes. It is under the line:

| `fillStyle` | Fill in the color of `backgroundColor` |
| --- | --- |
| `solid` | The whole area. When a line crosses itself, the parts that it encloses twice stay empty. |
| `hachure` | Parallel lines from the bottom left to the top right, at an angle of 49 degrees. The distance between two lines is 4 times the `strokeWidth`, and each line is half as wide as the `strokeWidth`. |
| `cross-hatch` | The lines of `hachure`, and a second set at a right angle to them |
| `zigzag` | Two lines for each line of `hachure`. They lead from its upper end to the points `W + d` and `W - d`. `W` is its lower end, and `d` is the vector `2 * strokeWidth * (0.755, 0.656)`, which is half the distance between two lines, at a right angle to them. These points can be outside of the shape. |

### Round corners

The radius `r` of a corner depends on a length `m`:

```
roundness.type 1 or 2:  r(m) = m / 4
roundness.type 3:       r(m) = min(m / 4, roundness.value)      the value is 32 when it is missing
```

| Element | Corners |
| --- | --- |
| Rectangle, picture, `embeddable`, `iframe` | The radius is `r(m)`, where `m` is the shorter side. Each corner is a quadratic Bézier curve, whose control point is the sharp corner. The corners of a picture are quarters of a circle instead. |
| Diamond | Each side ends before the corner, by `r(width / 2)` horizontally and by `r(height / 2)` vertically. A cubic Bézier curve connects the two ends, and both control points are the sharp corner. |
| Ellipse | None. The `roundness` has no effect. |
| Line and arrow | None, but the whole line is a [curve](#curved-lines). |

### Curved lines

Between the points `P(i)` and `P(i+1)`, the line is a cubic Bézier curve with these control points:

```
C1 = P(i)   + (P(i+1) - P(i-1)) / 6
C2 = P(i+1) - (P(i+2) - P(i)) / 6
```

At both ends of the line, one of these points is missing. The first or the last point takes its place.

Without a `roundness`, a closed line with a fill also has a straight line from its last to its first point.

An elbow arrow has straight lines with round corners. Each corner is a quadratic Bézier curve, whose control point is the corner itself. The curve starts and ends 16 units before and after the corner, or half the length of the shorter of the two lines at the corner, when this is less than 16.

### Arrowheads

An arrowhead has a tip `T`, which is the first or the last point of the arrow, a direction and a length:

```
s = the length of the straight line from T to the next point of the arrow
L = min(size, s / 2)           for a diamond min(size, s / 4)
D = the direction in which the arrow points at T, as a vector with the length 1
B = T - L * D
turn(P, a, C) = the point P, turned around the point C by a degrees
```

With straight lines, `D` leads from the next point of the arrow to `T`. On a curved arrow, it leads to `T` from the point `t = 0.7` of a Bézier curve: of the last curve for the end of the arrow, and of the first curve for its start. In both curves, `t` is 0 at the point that is nearer to the start of the arrow, and 1 at the other.

| Value | Size | Shape |
| --- | --- | --- |
| `arrow` | 25 | The lines from `T` to `turn(B, 20, T)` and to `turn(B, -20, T)` |
| `bar` | 15 | The line from `turn(B, 90, T)` to `turn(B, -90, T)`, across the end of the arrow |
| `triangle`, `triangle_outline` | 15 | The triangle with the corners `T`, `turn(B, 25, T)` and `turn(B, -25, T)` |
| `circle`, `circle_outline`, `dot` | 15 | The circle around `T` with the diameter `L + strokeWidth - 2`. `dot` is the earlier name of `circle`. |
| `diamond`, `diamond_outline` | 12 | The diamond with the corners `T`, `turn(B, 25, T)`, `T - 2 * L * D` and `turn(B, -25, T)`. On a curved arrow, the third corner is at the distance `2 * L` from `T`, on the straight line to the next point of the arrow. |
| `crowfoot_one` | 20 | The line from `turn(B, 25, T)` to `turn(B, -25, T)`, across the arrow |
| `crowfoot_many` | 20 | The lines from `B` to `turn(T, 25, B)` and to `turn(T, -25, B)` |
| `crowfoot_one_or_many` | 20 | The lines of the two previous values |

*   The lines have the width and the color of the arrow. The heads of a dashed arrow are solid, except for `crowfoot_one`, which is dashed like the arrow. On a dotted arrow, the heads that consist of lines are dotted too, with a gap of 4 + `strokeWidth`. The outline of a triangle, a circle or a diamond is always solid.
*   A triangle, a circle and a diamond are filled with the `strokeColor`. With `_outline`, they are filled with the `viewBackgroundColor`.

### Lines of text

```
line height        = fontSize * lineHeight
baseline of line i = y + i * line height + (line height + fontSize * (ascent - descent)) / 2
```

The first line has the number 0. `ascent` and `descent` are in the [table of the fonts](#text). `textAlign` puts the lines at the left side, at the center or at the right side of the box.

The text of an arrow isn't rotated. The center of its box is at the middle of the arrow:

*   With an odd number of points, this is the middle point.
*   Otherwise, it is the middle of the line between the two middle points. On a curve, it divides the length of this part in half.

Trilium doesn't draw the arrow in the box of the text and in the 5 units around it.

### The width of a pen stroke

A stroke is the area that a circle covers while it moves along the points. Its radius changes with the pressure `p`:

```
size      = 4.25 * strokeWidth
radius(p) = size * sin((0.2 + 0.6 * p) * π / 2)
```

The circle doesn't follow the points themselves, but a smooth line `q`:

```
q(0) = points[0]
q(i) = q(i-1) + 0.575 * (points[i] - q(i-1))
```

*   When `simulatePressure` is `false`, the pressure at `q(i)` is `pressures[i]`. When there is no such value, it is 0.25 for the first point, and 0.5 for the others.
*   When it is `true`, a slow pen gives a wide line, and a fast pen a thin one:
    
    ```
    v(i) = min(1, |q(i) - q(i-1)| / size)
    p(i) = p(i-1) + (1 - v(i) - p(i-1)) * 0.275 * v(i)
    ```
    
    The start value `p(0)` comes from the first 10 points. Begin with `a = 0.25`. For each of these points, compute the second formula with `a` in the place of `p(i-1)`, and replace `a` with the average of `a` and the result. The last `a` is `p(0)`.
*   At the start, leave out `q(1)`, `q(2)` and so on, until the sum of their distances from `q(0)` reaches `size`. The last `q` always stays. In both formulas, `q(i-1)` and `p(i-1)` belong to the previous point that stays.
*   Before the first step, replace a stroke of two points by five points at equal distances on the same line.
*   A stroke whose points are all equal is a dot.

Fill the area with the `strokeColor`. `strokeStyle` and `roughness` have no effect on a pen stroke.

### Pictures and frames on the canvas

*   Stretch a picture to the `width` and the `height` of the element. With a `crop`, stretch only this part. Afterward, mirror the result according to `scale`.
*   The border of a frame is `#bbbbbb`, 2 units wide, with corners of the radius 8. For a `magicframe`, it is `#7affd7`. The name is above the top left corner, in gray, `#999999`, with a font size of 14. Of the other fields for the look, only `opacity` has an effect.
*   In place of an `embeddable`, a program that can't show its target draws a box with the title or the address of the link.

## Outside the content

| What | Where it is |
| --- | --- |
| The pictures in the drawing | Attachments with the role `image`: see [Pictures](#pictures) |
| A picture of the whole drawing | The attachment [`canvas-export.svg`](../Note%20types.md?bookmark=pictures-of-notes). It has a margin of 5 units. Since v0.107.0, it has a transparent background, and a style inside the SVG inverts its colors on a page with a dark color scheme. A picture from an earlier version has the background color of the drawing, white by default, and no such style. |
| Shapes for later use | The [library](#the-library) of the canvas, and the [library files](#library-files) of the document |

### The library

The user can keep shapes in a library, to use them again in this canvas. Each item is an attachment of the note:

| Column | Value |
| --- | --- |
| `role` | `canvasLibraryItem` |
| `mime` | `application/json` |
| `title` | The `id`, followed by the `name` without a separator, both from the content. When the item has no name, the word `undefined` takes its place, as in `VmHnxnEfCbT_7iM_p00x9undefined`. |
| `position` | The order of the items. Trilium puts a new item before the others, so its position is lower than theirs, and can be 0 or negative. |

```json
{"id": "VmHnxnEfCbT_7iM_p00x9", "status": "unpublished", "created": 1798280020252, "elements": [{"id": "shape", "type": "rectangle", "x": 0, "y": 0, "width": 60, "height": 40}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | String, required | The identifier of the item |
| `name` | String | The name. It is missing when the user gave none. |
| `status` | String | `unpublished` for an item of the user, `published` for one from a public library of Excalidraw |
| `created` | Integer | The time when the item was added, in milliseconds since 1970-01-01 00:00 UTC |
| `elements` | Array, required | The [elements](#fields-of-every-element) of the item. The example leaves out most of their fields. There are no elements of the types `image`, `embeddable` and `iframe` in a library. |

A reader finds the items by their role, and sorts them by their `position`. Two attachments can have the same title, because two devices can add the same item before they synchronize. Trilium then shows both items.

A writer must give each item an `id` and the exact title. When an attachment has another title, Trilium keeps it until the user changes the item, and then saves the item with the exact title. Up to v0.109.0, Trilium adds a second attachment for the item instead, at the next change of the library, and the user then sees the item twice.

> [!WARNING]
> Every item must be valid. When an item has no `elements`, or an element that Trilium can't read, Trilium doesn't show the item, and keeps its attachment. Up to v0.109.0, Trilium deletes all the items instead when the user opens the canvas.

### Library files

Every canvas also offers the items of the Excalidraw library files in the document, and so does a [drawing in a text note](#drawings-in-text-notes). Trilium reads these files when the user opens the library. A canvas has neither copies of their items nor a reference to the files.

A library file is a [file note](Files%20and%20images.md?bookmark=files), or an [attachment](Files%20and%20images.md?bookmark=attached-files) of a note with the role `file`, anywhere in the document. The copies of attachments in [revisions](../Content%20storage.md?bookmark=attachments-in-revisions) don't count. The libraries that the user added from the public list are [under `_hidden`](../Built-in%20notes.md?bookmark=excalidraw-libraries). Trilium recognizes a library file in one of these ways:

*   Its MIME type is `application/vnd.excalidrawlib+json`.
*   Its title ends with `.excalidrawlib`, in upper or lower case. A file that was imported with v0.109.0 or an earlier version usually has the MIME type `application/octet-stream`, so only its name shows that it is a library.
*   It is a file note whose label `originalFileName` has a value that ends with `.excalidrawlib`.

Trilium leaves out these files:

*   A file note with the label [`#disabled:canvasLibrary`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note), with which the user turns the library off, and a file that is attached to a note with this label.
*   A file note with an own or inherited label [`#archived`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note), and a file that is attached to such a note.
*   A [protected](../Protected%20notes.md) file, until the user enters the password.

The content is JSON, in the format in which Excalidraw saves a library:

```json
{"type": "excalidrawlib", "version": 2, "source": "https://excalidraw.com", "libraryItems": [{"id": "VmHnxnEfCbT_7iM_p00x9", "status": "published", "created": 1798280020252, "name": "Table", "elements": [{"id": "shape", "type": "rectangle", "x": 0, "y": 0, "width": 60, "height": 40}]}]}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `type` | String, required | `excalidrawlib` |
| `version` | Number, required | `2`, or `1` in an older file. Trilium doesn't read a file with another `type` or `version`. |
| `libraryItems` | Array | The items, with the same fields as [an item of a canvas](#the-library). Only `elements` is required. |
| `library` | Array of arrays | In a file with the version `1`, in place of `libraryItems`: each inner array has the [elements](#fields-of-every-element) of one item. |
| `source` | String | The program that wrote the file. It has no meaning for a reader. |

When several files have the same item, or when the canvas has it in its own library, Trilium shows it once. To offer shapes in every canvas, a writer [adds a file note](Files%20and%20images.md?bookmark=files) with this content and the MIME type `application/vnd.excalidrawlib+json`.

## Drawings in text notes

A drawing in a text note has the same JSON, but it is the content of an attachment. [Links and embeds](Links%20and%20embeds.md?bookmark=drawings) describes this attachment, its picture and the HTML that shows it. The scene has two differences: the pictures are usually in `files`, and there can be a `frame`, which is the part that the note shows.

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    {
      "id": "photo", "type": "image", "x": 0, "y": 0, "width": 40, "height": 40, "angle": 0,
      "fileId": "red", "status": "saved", "scale": [1, 1], "crop": null,
      "strokeColor": "transparent", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2,
      "strokeStyle": "solid", "roughness": 1, "opacity": 100, "roundness": null, "seed": 1,
      "groupIds": [], "frameId": null, "link": null, "locked": false, "boundElements": [],
      "index": "a0", "version": 2, "versionNonce": 1836743890, "updated": 1798280020252, "isDeleted": false
    }
  ],
  "files": {
    "red": {"id": "red", "mimeType": "image/png", "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "created": 1798280020252}
  },
  "appState": {"scrollX": 30, "scrollY": 20, "zoom": {"value": 1}, "gridModeEnabled": false, "viewBackgroundColor": "transparent"},
  "frame": {"x": -30, "y": -20, "width": 720, "height": 320, "scale": 1}
}
```

| Field of an entry in `files` | Type | Meaning |
| --- | --- | --- |
| The key, and `id` | String, required | The `fileId` of the elements that show the picture |
| `mimeType` | String, required | The MIME type of the picture |
| `dataURL` | String, required | The picture as a data URL: `data:<mimeType>;base64,`, and then the bytes of the picture in Base64 |
| `created`, `lastRetrieved` | Integer | Times in milliseconds since 1970-01-01 00:00 UTC. They have no meaning for a reader. |

When `files` has no entry for a `fileId`, the picture is an attachment of the text note, as [in a canvas](#pictures). Trilium creates this form when the user turns an image into a drawing. The image is then the first element, and it is `locked`. Trilium accepts both forms, and keeps the one that it finds. When the first element of any drawing in a text note is a locked picture, the user can neither zoom out beyond the whole picture nor move the view away from it. Elements beside the picture are visible only where the embed is wider or higher than the picture.

| Field of `frame` | Type | Meaning |
| --- | --- | --- |
| `x`, `y` | Number | The top left corner of the visible part, in units of the drawing |
| `width`, `height` | Number, above 0 | The size of the visible part |
| `scale` | Number, above 0 | The zoom at which the user saw the drawing, `1` for 100% |

To show the whole drawing, a writer leaves out `frame`, and also the keys `scrollX`, `scrollY` and `zoom` of `appState`. Trilium then fits the drawing into the embed, and adds a `frame` when the user opens the note and can edit the drawing. The zoom is always from 10% to 3,000%. So a small drawing becomes larger, and of a drawing that is more than 10 times as large as the embed, the user sees only the middle. Without a `frame`, but with a `zoom`, it shows the view in `appState`. When one of the five numbers is missing or not valid, Trilium ignores the whole `frame`.

A writer that adds a `frame` also writes the same view into `appState`: `scrollX` and `scrollY` are the `x` and the `y` of the `frame` with the opposite sign, and `zoom.value` is its `scale`. Trilium does this too, because its earlier versions ignore the `frame` and open the drawing at this view. A drawing in a text note has no [library](#the-library) of its own, but it offers the items of the [library files](#library-files).

## Unexpected content

This table describes Trilium v0.110.0. Another version can behave differently:

| Content | What Trilium does |
| --- | --- |
| Empty content, or invalid JSON | It shows an empty canvas, and doesn't change the content. The first change of the user replaces the content. |
| JSON without an array in `elements`, such as `{}`, `[]`, `null` or the content of a mind map | In a new tab, it shows an empty canvas. With `null`, or when `elements` is an object, a string or a number, it doesn't finish loading. In a tab that already shows a canvas, it goes on showing that drawing, and the first change stores that drawing in this note. |
| A line, an arrow or a pen stroke without `points` | It doesn't finish loading the canvas. |
| A field that is missing | It uses the default. |
| An element of an unknown type, a line with fewer than two points, an element with empty `text`, or any other element with the `width` 0 and the `height` 0 | It removes the element at the next save. |
| The same `id` in two elements | It gives the second one a new `id`. |
| A negative `width` or `height` | It moves `x` or `y` and makes the size positive, so that the box covers the same area. |
| `points` of a line or an arrow that don't start at `[0, 0]` | It moves the first point into `x` and `y`. It doesn't change the points of a pen stroke. |
| A pen stroke without `pressures` | It draws this stroke only when `simulatePressure` is `true`. It shows the other elements, but can't save any change of the canvas. |

Trilium has one canvas editor for each of its tabs, and for each part of a split tab. It uses the defaults and makes these repairs only in the first canvas that the user opens there. It loads every later canvas into the same editor without them, and stores the elements again as it found them. In a [drawing in a text note](#drawings-in-text-notes), it uses the defaults only when the embed has `data-editable="true"`. A reader therefore finds elements with missing or wrong fields even in content that Trilium saved recently.

Some of the repairs change the stored content when the user opens the canvas, unless it is read-only. A deleted element and an empty `text` have this effect.

A reader uses the default for a missing field and for an unknown value. It leaves out an element that it can't draw, and still shows the others.

## Writing a canvas

This canvas has the elements that most converters need, namely a rectangle with text in it, an ellipse, an arrow between these two shapes, a title, a line, a pen stroke and a picture:

```json
{
  "type": "excalidraw",
  "version": 2,
  "elements": [
    {"id": "hotel", "type": "rectangle", "x": 0, "y": 80, "width": 160, "height": 80, "angle": 0, "strokeColor": "#1e1e1e", "backgroundColor": "#a5d8ff", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": {"type": 3}, "roughness": 1, "seed": 1, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [{"type": "text", "id": "hotel-name"}, {"type": "arrow", "id": "way"}], "link": null, "index": "a0", "version": 1, "versionNonce": 593330958, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "hotel-name", "type": "text", "x": 49, "y": 107.5, "width": 62, "height": 25, "angle": 0, "text": "Hotel", "originalText": "Hotel", "fontSize": 20, "fontFamily": 5, "lineHeight": 1.25, "textAlign": "center", "verticalAlign": "middle", "containerId": "hotel", "autoResize": true, "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 2, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a1", "version": 1, "versionNonce": 1836743890, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "forum", "type": "ellipse", "x": 320, "y": 80, "width": 160, "height": 80, "angle": 0, "strokeColor": "#1e1e1e", "backgroundColor": "#ffec99", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": {"type": 2}, "roughness": 1, "seed": 3, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [{"type": "arrow", "id": "way"}], "link": null, "index": "a2", "version": 1, "versionNonce": 454422862, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "way", "type": "arrow", "x": 165, "y": 120, "width": 150, "height": 0, "angle": 0, "points": [[0, 0], [150, 0]], "startArrowhead": null, "endArrowhead": "arrow", "startBinding": {"elementId": "hotel", "focus": 0, "gap": 5}, "endBinding": {"elementId": "forum", "focus": 0, "gap": 5}, "elbowed": false, "lastCommittedPoint": null, "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 4, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a3", "version": 1, "versionNonce": 1207694273, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "title", "type": "text", "x": 0, "y": 0, "width": 207.2, "height": 35, "angle": 0, "text": "Trip to Rome", "originalText": "Trip to Rome", "fontSize": 28, "fontFamily": 5, "lineHeight": 1.25, "textAlign": "left", "verticalAlign": "top", "containerId": null, "autoResize": true, "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 5, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a4", "version": 1, "versionNonce": 78122541, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "underline", "type": "line", "x": 0, "y": 45, "width": 480, "height": 0, "angle": 0, "points": [[0, 0], [480, 0]], "startArrowhead": null, "endArrowhead": null, "startBinding": null, "endBinding": null, "lastCommittedPoint": null, "strokeColor": "#1e1e1e", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 6, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a5", "version": 1, "versionNonce": 1650948332, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "tick", "type": "freedraw", "x": 388, "y": 120, "width": 24, "height": 16, "angle": 0, "points": [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 7], [10, 6], [11, 5], [12, 4], [13, 3], [14, 2], [15, 1], [16, 0], [17, -1], [18, -2], [19, -3], [20, -4], [21, -5], [22, -6], [23, -7], [24, -8]], "pressures": [], "simulatePressure": true, "lastCommittedPoint": null, "strokeColor": "#2f9e44", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 1, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 7, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a6", "version": 1, "versionNonce": 901346217, "updated": 1798285097517, "locked": false, "isDeleted": false},
    {"id": "photo", "type": "image", "x": 320, "y": 190, "width": 160, "height": 120, "angle": 0, "fileId": "077be675637588c8f86b5a0c2d6f2bf10ec3a9b0", "scale": [1, 1], "crop": null, "status": "saved", "strokeColor": "transparent", "backgroundColor": "transparent", "fillStyle": "solid", "strokeWidth": 2, "strokeStyle": "solid", "roundness": null, "roughness": 1, "seed": 8, "opacity": 100, "groupIds": [], "frameId": null, "boundElements": [], "link": null, "index": "a7", "version": 1, "versionNonce": 332087654, "updated": 1798285097517, "locked": false, "isDeleted": false}
  ],
  "files": {},
  "appState": {"scrollX": 20, "scrollY": 60, "zoom": {"value": 1}, "gridModeEnabled": false, "viewBackgroundColor": "transparent"}
}
```

The picture itself is an [attachment](#pictures) of the note, with the `fileId` as its title.

Write every element with all the fields of the tables, as in this example: the [fields of every element](#fields-of-every-element) and the fields of its [type](#types-of-elements). Only these fields can be missing: `index` and `customData`, `elbowed` in a line, and `fixedSegments`, `startIsSpecial` and `endIsSpecial`, which belong only to elbow arrows.

Trilium uses the defaults only [in the first canvas that the user opens in a tab](#unexpected-content). When the user comes from another canvas in the same tab, an element without one of the fields is invisible or looks different, and Trilium stores it like this. The same happens when the content changes while the canvas is open in Trilium, for example through synchronization.

*   **Identifiers.** Use random text for the `id` of each element, so that it is unique even among several canvases. The example has words only to make the references easy to follow. When the user selects an arrow or a line in one canvas, and an element of another type has the same `id` in the next canvas of the tab, the user can't move anything in that canvas.
*   **The view.** Trilium [opens the canvas](#the-view) at the `scrollX`, `scrollY` and `zoom` that you write. With 0, 0 and 1, everything at a negative position is outside of the window, and a toolbar covers the first 41 units at the top. Compute the view from the smallest box around all elements instead, so that the user sees the drawing. This box starts at `left` and `top`:
    
    ```
    zoom.value = max(0.1, min(1, 700 / width, 500 / height))
    scrollX    = 20 / zoom.value - left
    scrollY    = 60 / zoom.value - top
    ```
    
    A drawing of up to 7,000 × 5,000 units then fits into a window of 720 × 560 pixels. In a smaller window, the user sees its top left part.
*   **The size of text.** Trilium doesn't measure the text when it loads the drawing. The `height` is the number of lines × `fontSize` × `lineHeight`. The `width` must be large enough, because Trilium cuts off the rest. A program that can't measure the text can count 0.6 × `fontSize` for each character of the longest line. For a capital letter, it counts 0.7 × `fontSize`, for a Chinese, Japanese or Korean character 1 × `fontSize`, and for an emoji 1.4 × `fontSize`. Wide characters such as `m`, `w`, `@` and `%` can need more. A box that is too wide does no harm. In the example, the width of `Hotel` is 0.7 × 20 + 4 × 0.6 × 20 = 62.
*   **Connections.** Write [both references](#connected-elements).
*   **Pictures.** [Add an attachment](../Content%20storage.md?bookmark=adding-an-attachment) for each picture. Two attachments of the note must not have the same `fileId` as their title. When different pictures in two canvases have the same `fileId`, and the user opens both canvases in the same tab, the second one shows the picture of the first. Use the SHA-1 hash of the picture as its `fileId`, in 40 hexadecimal digits, so that different pictures have different ones. When you remove a picture, Trilium later [erases the attachment](../Content%20storage.md?bookmark=attachments-that-are-no-longer-used).
*   **Changes.** When you change an element, increase its `version`, and write a new `versionNonce` and the current time in `updated`. When a drawing in a text note is open on another device, Trilium compares the `version` and the `versionNonce` there, and doesn't show a change when both are the same as before. Keep all unknown fields.
*   **The picture of the drawing.** Mark [`canvas-export.svg`](../Note%20types.md?bookmark=pictures-of-notes) as deleted. Trilium draws a new one when the user opens the canvas.
*   **An empty canvas.** Write empty content, and never `{}`, `[]` or `null`.

## Older forms

| Form | What a reader does |
| --- | --- |
| Pictures in `files` of a canvas note | It reads them [as in a drawing in a text note](#drawings-in-text-notes). Trilium stored them there before v0.104.0, and imported drawings can have them too. It turns them into attachments at the next save, usually after the first change of the user. |
| `strokeSharpness` with `round` or `sharp`, and no `roundness` | `round` is `{"type":1}` for a rectangle, a picture, an `embeddable` and an `iframe`, and `{"type":2}` for all others. `sharp` is `null`. |
| Elements with `isDeleted` | It ignores them. |
| `baseline` in a `text` element | It ignores the field. |
| `height` with `null` or `0` in a `text` element | It takes the number of lines × `fontSize` × `lineHeight` as the height. The demo document of the versions before v0.108.0 has such text, and Trilium shows only the upper part of it. |
| `svg` in the scene | It is the picture of the drawing, from before `canvas-export.svg` existed. |
| `zoom` as a number | The number is the `value`. |
| Many other keys in `appState`, such as `theme` or `currentItemStrokeColor` | It ignores them. |
| `font` in a `text` element, such as `20px Virgil` | It is the `fontSize` and the name of the font. This form and the next two occur only in old drawings that were imported. |
| `boundElementIds` with a list of IDs | It is a list of arrows in `boundElements`. |
| The type `draw` | It is a `line`. |