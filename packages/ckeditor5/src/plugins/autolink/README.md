# AutoLink

Turns a URL typed into a text note into a link: on a space after it, on Enter or Shift+Enter, and
on pasting a URL over selected text. Backspace right after the link undoes it.

Besides upstream's `http(s)://`, `ftp://`, `www.` and e-mail addresses, it links
`<scheme>:<target>` for every scheme in `link.allowedProtocols` — the client passes
`ALLOWED_PROTOCOLS` from `@triliumnext/commons` — so `gemini://…`, `obsidian://…`, `tel:…` or
`file:///…` link as well. Such a URL keeps its own scheme instead of receiving
`link.defaultProtocol`. `http`, `https` and `ftp` stay on upstream's pattern, which checks the host.
An editor configured without `link.allowedProtocols` behaves like upstream.

## Registration

CKEditor's `Link` is a glue plugin that requires its own `AutoLink`, and CKEditor can neither remove
nor substitute a required plugin that has dependencies of its own. `plugins.ts` therefore registers
`LinkEditing` and `LinkUI` instead of `Link`, next to this plugin. Its `pluginName` is `AutoLink`,
so an editor that also loads CKEditor's `Link` fails with `plugincollection-plugin-name-conflict`.

## Provenance

`autolink.ts` is **derived** from `AutoLink` in `@ckeditor/ckeditor5-link` 49.2.1 (copyright
CKSource Holding sp. z o.o.). The triggers, the range handling and the undo-on-backspace are
upstream's; the per-editor URL pattern with the allowed schemes is ours. Upstream keeps its URL
pattern and helpers module-private, so the plugin could not be extended in place.

CKEditor 5 is dual-licensed; the file is used under its
[GPL-2.0-or-later arm](https://ckeditor.com/legal/ckeditor-licensing-options), which combines with
this repository's AGPL-3.0-or-later license. GPL-2.0 §2(a) requires derived files to carry notice that
they were changed, which is what the header of `autolink.ts` does.

When upgrading `ckeditor5`, compare upstream's `autolink.ts` against this copy.
