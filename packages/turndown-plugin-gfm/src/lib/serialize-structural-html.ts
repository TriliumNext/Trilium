// Serializes an element into indented, multi-line HTML so raw-HTML blocks that
// Markdown has no native syntax for (tables kept as HTML, <details> disclosure
// widgets) stay readable inside the exported Markdown file.
//
// `containerTags` lists the tag names that are recursed into and laid out one
// child per line; every other element is a leaf whose inner HTML is emitted
// verbatim on a single line, so whitespace-significant content such as <pre>
// code survives untouched. No blank lines are produced, so the result stays a
// single raw-HTML block on reimport. Inter-element whitespace text nodes are
// dropped, which makes the output stable across repeated export/import cycles.
//
// The `$` around text that reads as a formula become `&#36;`, because the Markdown renderer
// reads formulas inside HTML too, where a backslash is ordinary text.
export function serializeStructuralHtml(node: Element, containerTags: string[]): string {
  return escapeFormulas(serializeElement(node, containerTags, 0));
}

// `$$x$$` or `$x$`. Mirrors `extractFormulas()` in `packages/commons/src/lib/markdown_renderer.ts`,
// so `$15 and $6` doesn't match.
const FORMULA = /(?<![\\$])\$\$(?!\$)(?:(?!\n{2,})[^$])+?\$\$(?!\$)|(?<![\\$])\$(?![\s$])[^$\n]*?[^\s$]\$(?![$\d])/g;

// The renderer reads no formula in a code span, so the spans are set aside, as it does. Escaping a
// formula can leave the `$` before and after it as a pair, as in `$5 or $x$ or 6$`, so the
// replacement repeats until no formula is left.
function escapeFormulas(html: string): string {
  const codeSpans: string[] = [];
  let escaped = html.replace(/`[^`\n]+`/g, (span) => `\0${codeSpans.push(span) - 1}\0`);
  let previous: string;
  do {
    previous = escaped;
    escaped = previous.replace(FORMULA, (formula) => formula.replaceAll('$', '&#36;'));
  } while (escaped !== previous);
  return escaped.replace(/\0(\d+)\0/g, (_match, index) => codeSpans[Number(index)]);
}

function serializeElement(node: Element, containerTags: string[], depth: number): string {
  const indent = '    '.repeat(depth);
  const closeTag = '</' + node.nodeName.toLowerCase() + '>';

  // Use the DOM's own serializer for the opening tag so attribute quoting/escaping
  // matches the rest of the output. A shallow clone has no children, so its
  // outerHTML is exactly the opening tag plus (for non-void elements) the closing tag.
  const shallowHtml = (node.cloneNode(false) as Element).outerHTML;
  const isVoid = !shallowHtml.endsWith(closeTag);
  const openTag = isVoid ? shallowHtml : shallowHtml.slice(0, shallowHtml.length - closeTag.length);

  // A container with significant direct text (e.g. a pasted <details>text</details>)
  // is emitted verbatim so the text is not dropped when we recurse over elements only.
  const hasDirectText = hasSignificantTextChild(node);

  if (containerTags.indexOf(node.nodeName) === -1 || hasDirectText) {
    // Leaf element (td/th/caption/col, or a <details> body child): keep it on one line.
    return isVoid ? indent + openTag : indent + openTag + withoutBlankLines(node.innerHTML.trim()) + closeTag;
  }

  const lines = [indent + openTag];
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 1) { // ELEMENT_NODE — whitespace-only text nodes are skipped
      lines.push(serializeElement(child as Element, containerTags, depth + 1));
    }
  }
  lines.push(indent + closeTag);
  return lines.join('\n');
}

// A blank line ends a raw-HTML block in CommonMark, so one inside a leaf (an empty line of
// <pre> code) is joined to the line before it through a `&#10;` reference. Each such line
// break decodes to the same newline, so the text is unchanged.
function withoutBlankLines(html: string): string {
  return html.replace(/\n(?=[ \t]*(?:\n|$))/g, '&#10;');
}

function hasSignificantTextChild(node: Element): boolean {
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (child.nodeType === 3 && (child.textContent || '').trim() !== '') { // TEXT_NODE
      return true;
    }
  }
  return false;
}
