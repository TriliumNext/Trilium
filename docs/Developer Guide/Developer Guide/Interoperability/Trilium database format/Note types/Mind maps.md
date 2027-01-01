# Mind maps
A mind map is a tree of nodes with short text, which starts at one root. The note has the `type` `mindMap` and the `mime` `application/json`. The content is JSON in the format of the library Mind Elixir 6.0.3 (MIT license), with one field that Trilium adds: [`memo`](#memos).

This is a complete map. Trilium stores the content without line breaks:

<details>
    <summary>The content of the mind map Trip to Rome</summary>
    <pre><code class="language-application-json">{
  "nodeData": {
    "id": "root",
    "topic": "Trip to Rome",
    "children": [
      {
        "id": "sights",
        "topic": "Sights",
        "direction": 1,
        "branchColor": "#e64553",
        "children": [
          {"id": "colosseum", "topic": "The Colosseum", "hyperLink": "#root/joK9gaLppb41", "memo": "&lt;p&gt;Opens at &lt;strong&gt;9:00&lt;/strong&gt;.&lt;/p&gt;"},
          {"id": "forum", "topic": "Roman Forum"},
          {"id": "hill", "topic": "Palatine Hill"}
        ]
      },
      {
        "id": "packing",
        "topic": "Packing",
        "direction": 0,
        "style": {"fontSize": "24px", "background": "#4d99e640"},
        "icons": ["bx bx-briefcase"],
        "tags": ["to do", {"text": "urgent", "style": {"background": "#ffc9c9"}}],
        "children": [
          {
            "id": "tickets",
            "topic": "Tickets",
            "image": {"url": "api/attachments/6tc8gRCG5VN2/image/tickets.png", "width": 120, "height": 60},
            "hyperLink": "https://example.com/tickets"
          }
        ]
      }
    ]
  },
  "arrows": [
    {
      "id": "link1",
      "label": "needed for",
      "from": "tickets",
      "to": "colosseum",
      "delta1": {"x": 263, "y": 0},
      "delta2": {"x": -275, "y": 0},
      "bidirectional": false,
      "style": {"stroke": "#1971c2", "strokeWidth": "3", "strokeDasharray": "4,4", "labelColor": "#1971c2"}
    }
  ],
  "summaries": [
    {"id": "sum1", "parent": "sights", "start": 1, "end": 2, "label": "One ticket for both"}
  ],
  "direction": 2,
  "compact": false
}</code></pre>
</details>

```mermaid
flowchart LR
    tickets["Tickets<br/>(picture, link)"] --- packing["Packing<br/>(icon, two tags)"]
    packing --- root(["Trip to Rome"])
    root --- sights["Sights"]
    sights --- colosseum["The Colosseum<br/>(link, memo)"]
    sights --- forum["Roman Forum"]
    sights --- hill["Palatine Hill"]
    forum --- both["One ticket for both"]
    hill --- both
    tickets -. "needed for" .-> colosseum
```

The root is in the middle. _Packing_ is at its left side and _Sights_ at its right side, because of their `direction`. The dashed line is an [arrow](#arrows) between two nodes. _One ticket for both_ isn't a node, but the text of a [summary](#summaries): a bracket beside two nodes.

## The map

| Key | Type | Meaning | When it is missing |
| --- | --- | --- | --- |
| `nodeData` | Object, required | The root. It is a [node](#nodes), and has all other nodes inside. | See [Unexpected content](#unexpected-content) |
| `arrows` | Array of objects | The [arrows](#arrows) | None |
| `summaries` | Array of objects | The [summaries](#summaries) | None |
| `direction` | Number | The [side](#sides) of the nodes: `0` for left, `1` for right, `2` for both sides, `3` for below. A writer must write it. | `1`. A value other than `0` to `3` means `1` too. But in v0.110.0, in a tab of Trilium that already shows a map, Trilium takes the value of that map, and stores it at the next save. |
| `compact` | Boolean | `true` draws the nodes closer together. In v0.110.0, in a tab that already shows a map, Trilium takes the value of that map instead, and stores it at the next save. | `false` |
| `theme` | Object | The colors of the theme in which Trilium last saved the map. Trilium writes them at each save and never reads them, so a reader ignores this key, and a writer leaves it out. | Nothing |
| `meta` | Any value | Data of another program. Trilium keeps it. v0.110.0 can also copy it into another map without `meta` that the user opens afterward in the same tab. | Nothing |

At the next save, Trilium removes all other keys at this level.

## Nodes

A node is an object with these fields. To read a simple map, a program needs only `topic` and `children`:

| Field | Type | Meaning | When it is missing |
| --- | --- | --- | --- |
| `topic` | String | The text of the node, as plain text. `\n` is a line break. | A node without text |
| `id` | String | The identifier, which must be unique in the map. [Arrows](#arrows) and [summaries](#summaries) refer to it. A writer must write it. | Trilium shows the node, but nothing can refer to it. When several nodes have no `id`, the user can't undo some of the changes of these nodes. |
| `children` | Array of nodes | The child nodes in their order, from top to bottom | None |
| `expanded` | Boolean | `false`: the children are hidden until the user opens the node. | `true` |
| `direction` | Number | The [side](#sides) of a child of the root: `0` for left, `1` for right | See [Sides](#sides) |
| `style` | Object | The [look](#style) of the node | The default look |
| `icons` | Array of strings | Icons beside the text. Each string is an emoji, or the CSS classes of an [icon](Text%20notes.md?bookmark=icons), such as `bx bx-star`. | None |
| `tags` | Array | The tags below the topic. Each one is a string, or an object with `text`, and optionally with `style` and `className`. `style` has CSS properties, as in a [node](#style). | None |
| `hyperLink` | String | The [link](#links) of the node | No link |
| `image` | Object | The [picture](#pictures) of the node | No picture |
| `branchColor` | String | A CSS color for the lines to this node and to all its descendants | See [Colors](#colors) |
| `memo` | String | Longer text about the node, as [HTML](#memos) | None |
| `dangerouslySetInnerHTML` | String | HTML that Trilium shows in place of all other parts of the node. It removes scripts from it. Trilium never writes this field, and a reader can show the `topic` instead. | Nothing |
| `note`, `metadata` | Any value | Fields of Mind Elixir. Trilium keeps them, but doesn't show them. | Nothing |

*   The order of the fields has no meaning.
*   When the user clears a setting, Trilium often writes an empty string, such as `"branchColor":""`. It means the same as a missing field.
*   Trilium keeps unknown fields in nodes, [arrows](#arrows) and [summaries](#summaries). A program can store its own data in such a field, but not under the name `parent`. Trilium removes this field from every node. Inside other data, it removes every `parent` whose value isn't a string.
*   Trilium creates an `id` from the time and some random characters, for example `my4942vz6tw7c6`. It doesn't add one to an existing node without an `id`.

### Style

The keys of `style` are CSS properties in camel case: `fontSize` is `font-size`. All values are strings.

| Key | Value |
| --- | --- |
| `fontSize` | The size of the text. The user can choose `12px`, `24px` and `32px`. An empty string is the normal size, 16 pixels. The normal size of the root is 25 pixels. |
| `color` | The color of the text |
| `background` | The fill of the node. The colors that the user chooses are three quarters transparent, such as `#4d99e640`. |
| Any other CSS property | For example, `fontFamily`, `fontWeight`, `textDecoration`, `border` and `width` work. Trilium keeps them and applies them. |

### Pictures

| Field of `image` | Type | Meaning |
| --- | --- | --- |
| `url` | String, required | The address. The usual one is `api/attachments/<attachmentId>/image/<name>`, for an [attachment](Links%20and%20embeds.md?bookmark=addresses) of this note. Another address or a `data:` URL is possible, and Trilium doesn't change it. Only an attachment of another note is [copied into this note](Links%20and%20embeds.md?bookmark=what-trilium-changes-when-it-saves-a-note) at the next save. |
| `width`, `height` | Number, required | The size of the box for the picture, in pixels. The widths that the user can choose are 120, 240 and 400. |
| `fit` | String | How the picture fills the box when it has another shape. `cover`: it covers the box, and Trilium cuts off the rest. `contain`: the whole picture is visible. `fill`: Trilium stretches it. The default is `cover`. |

When one of the required fields is missing, the node has no picture.

### Links

A node has at most one link. `hyperLink` has one of these forms:

| Value | Target |
| --- | --- |
| `#root/<noteId>`, or `#root/<noteId>/.../<noteId>` | A note. The last ID is the target, as in every [internal link](Links%20and%20embeds.md?bookmark=internal-links). `#root` alone is the root note of the document. |
| `https://example.com/tickets` | An address outside of Trilium, with at least the schemes of [external links](Links%20and%20embeds.md?bookmark=external-links) in text notes. When it has no scheme, such as `example.com`, Trilium opens it with `https://`. |
| An empty string | No link |

A link to a note must not have parameters after the path, because Trilium then doesn't recognize it as a link to a note.

### Memos

A memo is longer text that the user wrote about a node. The map only marks the node with a small dot. The memo is HTML, as in a [text note](Text%20notes.md), with these elements:

| Element | Meaning |
| --- | --- |
| `<p>`, `<br>` | Paragraphs and line breaks |
| `<strong>`, `<em>`, `<del>`, `<code>` | Bold, italic, struck text and code |
| `<a>` with an `href` | [Links](Links%20and%20embeds.md?bookmark=internal-links), with the class `reference-link` too |
| `<ul>`, `<ol>`, `<li>` | Lists |
| `<blockquote>`, `<pre><code class="language-...">` | Quotes and code blocks |

When the user edits the memo, Trilium removes all other elements. The rest of the map can change without any effect on a memo.

A memo without HTML elements is plain text, in which every line is a paragraph. It is HTML as soon as it has a `<` followed by a letter, and a `>` somewhere after it.

## Arrows

An arrow connects two nodes anywhere in the map. It has no effect on the tree:

| Field | Type | Meaning | When it is missing |
| --- | --- | --- | --- |
| `from`, `to` | String, required | The IDs of the nodes at the start and at the end | Trilium doesn't show the arrow. |
| `id` | String | The identifier of the arrow. A writer must write it. | Trilium shows the arrow. When the user deletes it, all arrows without an `id` disappear. |
| `label` | String | The text at the middle of the arrow | No text |
| `delta1`, `delta2` | Objects with the numbers `x` and `y` | The [curve](#the-shape-of-an-arrow) | Trilium computes them, and stores them at the next save. The arrow is then [nearly straight](#the-shape-of-an-arrow). |
| `bidirectional` | Boolean | `true`: an arrowhead at both ends | `false`: an arrowhead only at `to` |
| `style` | Object | The look, see the next table | The default values |

The user can't change the look of an arrow, so only other programs write a `style`. Trilium applies it and keeps it:

| Key in `style` | Value | Default |
| --- | --- | --- |
| `stroke` | The color of the line | `rgb(227, 125, 116)` |
| `strokeWidth` | The width of the line in pixels, as a string | `2` |
| `strokeDasharray` | The lengths of the dashes and of the gaps in pixels, separated by a comma. The string `"0"` is a solid line, and the number `0` counts as missing. | `8,2` |
| `opacity` | `0` to `1`, as a number or a string | `1` |
| `labelColor` | The color of the text | `rgb(235, 95, 82)` |

### The shape of an arrow

The arrow is a cubic Bézier curve. `delta1` and `delta2` give its two control points, in pixels from the centers of the nodes:

```
control point 1 = center of the node "from" + delta1
control point 2 = center of the node "to"   + delta2
```

The curve starts where the line from the center of `from` to the first control point leaves the box of this node. It ends in the same way at the box of `to`. The label is at the point `t = 0.5` of the curve. The two lines of an arrowhead are 12 pixels long, at an angle of 30 degrees to the curve.

The values depend on the size of the nodes in Trilium. A program with another layout ignores them and draws its own line.

When a writer leaves the two fields out, an arrow between nodes on the two sides of the root goes through the root, and its label covers the text there. To lead it above the root, move both control points up and toward the middle, such as `{"x":150,"y":-150}` for the node at the left and `{"x":-150,"y":-150}` for the node at the right.

## Summaries

A summary is a bracket beside some neighboring nodes, with text of its own:

| Field | Type | Meaning |
| --- | --- | --- |
| `parent` | String, required | The ID of the parent of the nodes beside the bracket |
| `start`, `end` | Number, required | The first and the last of these children, counted from 0. Both are included. |
| `label` | String | The text |
| `id` | String, required | The identifier, unique among the summaries |
| `style` | Object | `stroke` is the color of the bracket and `labelColor` the color of the text. Both are gray by default, `#777777` in a light theme. |

In the example, `start` is 1 and `end` is 2, so the bracket is beside the second and the third child of _Sights_. The bracket is on the side of the nodes that is away from the root, or below them when `direction` is 3.

When a program adds, removes or moves children of a node, it must change `start` and `end` of its summaries too.

## Drawing a map

The content has no coordinates. Trilium computes the position of each node from the order of the nodes and from the size of their text. A program can use a layout of its own. These rules give the sides, the colors and the parts of the nodes as in Trilium:

### Sides

| `direction` of the map | Where the children of the root are |
| --- | --- |
| `0` | At the left, from top to bottom |
| `1` | At the right, from top to bottom |
| `2` | At both sides, from top to bottom. The `direction` of each child is its side. |
| `3` | Below the root, from left to right |

*   All other nodes are farther from the root than their parent, on the same side of it. With `3`, they are below their parent.
*   The `direction` of a child of the root has a meaning only when the map has the `direction` `2`. A child without one gets the side with fewer children so far, or the left side when both are equal. Trilium stores this choice at the next save.

### Colors

*   The line to a node, and the lines to all its descendants, have its `branchColor`. When it is missing, they have the same color as the line to its parent.
*   A child of the root without a `branchColor` gets a color from a list. The children of the root are counted from 0, first all children at the left side, and then those at the right side. The number modulo 10 is the position in the list, which also starts at 0:
    
    ```
    light theme: #dd7878 #ea76cb #8839ef #e64553 #fe640b #df8e1d #40a02b #209fb5 #1e66f5 #7287fd
    dark theme:  #848FA0 #748BE9 #D2F9FE #4145A5 #789AFA #706CF4 #EF987F #775DD5 #FCEECF #DA7FBC
    ```
*   The box of a child of the root has a border in the same color. The root is a filled box, and the other nodes have a line below their text, or a gray border when `direction` is 3. In a light theme, the root has white text on `#4c4f69`, its children have text in `#444446` on white, and all other nodes have text in `#777777`.
*   When a source has one color for a node and everything below it, write it into `branchColor`. The `color` and the `background` of a [style](#style) apply only to the text and to the box of one node.

### Parts of a node

The picture is above the text, and the tags are below it. The first icon is before the text. The other icons and the sign for a link are after it.

The box of a node is at most 35 times as wide as its font size: 560 pixels at the normal size, and 875 pixels for the root. A longer topic gets line breaks between its words. The labels of arrows and summaries get them at 200 pixels.

## Outside the content

| What | Where it is |
| --- | --- |
| The pictures of the nodes | [Attachments](../Content%20storage.md?bookmark=attachments) with the role `image`. `image.url` has their IDs. |
| A picture of the whole map | The attachment [`mindmap-export.svg`](../Note%20types.md?bookmark=pictures-of-notes) |
| The links to other notes | For each target, the note has a relation [`internalLink`](Links%20and%20embeds.md?bookmark=derived-attributes). Trilium reads the links from every key `hyperLink` in the content, even outside of a node, but not from the memos. |

## Unexpected content

This table describes Trilium v0.110.0. Another version can behave differently:

| Content | What Trilium does |
| --- | --- |
| Empty content | It shows a map with one node, _New topic_ in the language of the user. This node is stored with the first change. |
| `{}`, `null`, `[]`, invalid JSON, or JSON without `nodeData` | In a new tab, it shows nothing, the user can't edit the map, and Trilium doesn't change the content. In a tab that already shows a mind map, it goes on showing that map, and a change overwrites this content. `{}`, `[]` and JSON without `nodeData` also damage the maps that the user opens later in the same tab: each of them loses its nodes at its first change. |
| An arrow from or to a node that doesn't exist | It doesn't show the arrow. It removes it at the next save, but only when the map is the first one that the tab shows. |
| A summary whose `end` is beyond the last child of its `parent` | It doesn't show the summary, and removes it at the next save. |
| A summary whose `parent` doesn't exist | It keeps the summary, but doesn't show it. |
| An arrow or a summary for nodes that are hidden in a collapsed node, whose `expanded` is `false` | It keeps them, and shows them when the user opens the node. |
| The same `id` for two nodes | It shows both nodes. An arrow leads to only one of them. |

A reader treats a map without `nodeData` as empty, and keeps its content. A writer that finds [`{}`](../Note%20types.md?bookmark=empty-and-unexpected-content) replaces it with empty content, because it can damage other maps.

## Writing a map

*   The smallest map is `{"nodeData":{"id":"root","topic":"Trip to Rome"},"direction":1}`. For an empty map, a writer writes empty content, and never `{}`, `[]` or `null`.
*   The `mime` must be `application/json`, because it decides whether Trilium treats the content of a mind map as [text](../Content%20storage.md?bookmark=text-and-binary-content).
*   Give every node, every arrow and every summary a unique `id`, with only letters, digits, `-` and `_`. When the `id` of a node has a `"` or a `\`, Trilium doesn't show the arrows and the summaries at this node. When a node beside the bracket of a summary has no `id`, Trilium can draw the bracket beside other nodes.
*   Write `direction` in the map, and also in each child of the root when the map has nodes on both sides.
*   Write `topic` as plain text, without HTML and without Markdown.
*   When you change a map, keep all unknown fields.
*   For a picture, [add an attachment](../Content%20storage.md?bookmark=adding-an-attachment) with the role `image`, and use its ID in `url`.
*   Update the [`internalLink` relations](Links%20and%20embeds.md?bookmark=what-a-writer-does) when a `hyperLink` to a note has changed.
*   Mark the [picture of the map](../Note%20types.md?bookmark=pictures-of-notes) as deleted. Trilium draws it again when the user changes the map.

To convert a map into an outline or into plain text, go through `nodeData` and its `children` in their order, including the children of collapsed nodes. The tags, the memos, the links, and the labels of the arrows and of the summaries are text of the user, too.

## Older forms

| Form | What a reader does |
| --- | --- |
| A summary with `text` instead of `label` | It uses `text` as the label. Trilium itself shows such a summary without its text. |
| A memo as plain text | It reads each line as a [paragraph](#memos). |
| `fontSize` without a unit, such as `"32"` | It can read the number as pixels. Trilium ignores it, and shows the normal size. |
| `"root":true` in the root | It ignores the field. |
| `"expanded":true` in open nodes | It is the same as a missing field. |