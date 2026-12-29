# Code blocks
<figure class="image image-style-align-center"><img style="aspect-ratio:873/261;" src="Code blocks_image.png" width="873" height="261"></figure>

Code blocks display pieces of code in <a class="reference-link" href="../../Text.md">Text</a> notes, with syntax highlighting, code folding and optional line numbers.

They are meant for generally small snippets of code. For larger files such as an entire log, see the <a class="reference-link" href="../../Code.md">Code</a> note type instead.

## Inserting a code block

*   Via the <a class="reference-link" href="../Formatting%20toolbar.md">Formatting toolbar</a>, look for the <span class="tn-icon cke cke-code-block"></span> button.
    *   Pressing directly on the icon will insert a code block with the language that was selected most recently. If this is the first time a code block is inserted, the language will be _Plain text_.
    *   Pressing the arrow next to the icon will show a popup with the available languages.
*   Type ` ``` ` (as in Markdown).
    *   Note that it's not possible to specify the language, as it will default to the last selected language.
*   Paste several lines of code copied from Visual Studio Code.
    *   The code block uses the language of the file in Visual Studio Code. If Trilium does not know this language, it detects one from the code.
    *   The colors of the Visual Studio Code theme are removed.
    *   A single line becomes inline code instead of a code block.
    *   In Firefox, the language is always detected from the code. Firefox can't read the language from Visual Studio Code.

## Exiting out of the code block

*   The arrow keys move the cursor out of the code block from its first and last line, into the text around it.
*   To continue with a paragraph below a code block, move the cursor to the end of the code and press <kbd>Enter</kbd> three times. The first two presses add empty lines; the third removes them and moves the cursor to a new paragraph below the block.
*   To insert a paragraph above a code block, move the cursor to the beginning of the code and press <kbd>Enter</kbd>, which adds an empty first line. Move the cursor up to that line and press <kbd>Enter</kbd> again: the line is removed and the cursor moves to a new paragraph above the block.
*   To turn an empty code block back into a paragraph, press <kbd>Backspace</kbd>.

## Interaction

While the cursor is in a code block, a toolbar is displayed above it:

*   The first button shows the language of the code block. Pressing it opens the list of languages, from which another one can be selected.
*   <span class="tn-icon cke cke-trilium-copy"></span> _Copy to clipboard_ copies the entire code.
*   <span class="tn-icon cke cke-three-vertical-dots"></span> _More actions_ opens a menu with the settings of this code block:
    *   Unchecking _Editable_ protects the code from accidental changes.
    *   _Word wrap_, _Line numbers_ and _Tab width_ replace the settings described in _Changing the appearance_ below.
    *   _Re-indent content to_, in the _Tab width_ submenu, converts the indentation of the code itself.
    *   In the _Size_ submenu, _Full_ shows the entire code, while _Resizable_ shows it in a box that can be resized and in which the code scrolls.
    *   A _Resizable_ code block can be placed at the left or at the right, or with the text running beside it, from the _Position_ submenu. For more information, see _Positioning_ in <a class="reference-link" href="../Include%20Note.md">Include Note</a>.
    *   <span class="tn-icon bx bx-trash"></span> _Delete block_ removes the code block from the note.

The <span class="tn-icon cke cke-plus"></span> _Insert_ menu of the <a class="reference-link" href="../Formatting%20toolbar.md">Formatting toolbar</a> can insert the date and time, special characters and emoji at the cursor in the code. To insert a table, an image or an attachment, place the cursor outside the code block first.

On the <a class="reference-link" href="../../../Installation%20%26%20Setup/Mobile%20Frontend.md">Mobile Frontend</a>, the toolbar of the code block also has buttons that decrease and increase the indentation of the selected lines, since the keyboard of a phone has no <kbd>Tab</kbd> key.

In <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md">Read-Only Notes</a>, a <span class="tn-icon bx bx-copy"></span> button in the corner of the code block copies the entire code.

## Syntax highlighting

The colors of the code depend on the language of the code block. To change the language, press its name in the top-right corner of the code block, or use the first button in the toolbar of the code block. With _Plain text_, there is no syntax highlighting.

Some code blocks have no language, for example the ones that were created as _Auto-detected_ in an earlier version of Trilium, or the ones in an imported note. When the note is opened for editing, Trilium detects the language of such a code block and saves it. The language is detected only once, so it remains the same until you change it. If no language matches the code, the code block becomes _Plain text_.

Only the languages in the list are detected (see _Adjusting the list of languages_ below).

When printed, in an [exported Word document](../../../Basic%20Concepts%20and%20Features/Import%20%26%20Export.md), on a [shared page](../../../Advanced%20Usage/Sharing.md), in a <a class="reference-link" href="../../Markdown.md">Markdown</a> note or in an <a class="reference-link" href="../../../AI.md">AI</a> chat, only the first 500 lines or 50,000 characters of a code block have syntax highlighting. These limits are not configurable.

In an exported Word document, code blocks in footnotes and code blocks with very long lines have no syntax highlighting. If a note has a lot of code, some of its code blocks have no syntax highlighting either.

## Changing the appearance

The following can be changed for all the code blocks in <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Text Notes_ → _Code Blocks_, where a sample shows the result:

*   The color scheme. By default, there is one for the light and one for the dark theme of the application. It is also possible to always use the same one, by selecting _Always use one theme_.
*   _Word wrapping_, which is disabled by default.
*   _Line numbers_, which are disabled by default.
*   _Tab width_.

These settings also apply to the code in <a class="reference-link" href="../../Markdown.md">Markdown</a> notes and in the <a class="reference-link" href="../../../AI.md">AI</a> chats. The color scheme is not synced, so it can be different on each device.

## Adjusting the list of languages

Syntax highlighting is available for the following languages: ABAP (SAP), APL, ASN.1, Asterisk, Batch file (DOS), Brainfuck, C, C#, C++, Clojure, ClojureScript, Closure Stylesheets (GSS), CMake, Cobol, CoffeeScript, Common Lisp, CQL, Crystal, CSS, Cypher, Cython, D, Dart, diff, Dockerfile, DTD, Dylan, EBNF, ECL, edn, Eiffel, Elixir, Elm, Erlang, Esper, F#, Factor, FCL, Forth, Fortran, Gas, GDScript (Godot), Gherkin, GitHub Flavored Markdown, Go, Groovy, Haskell, Haskell (Literate), Haxe, HTML, HTTP, HXML, IDL, INI, Java, JavaScript, Jinja2, JSON, JSON-LD, JSX, Julia, Kotlin, LaTeX, LESS, LiveScript, Lua, MariaDB SQL, Markdown, Mathematica, mbox, mIRC, Modelica, MS SQL, mscgen, msgenny, MUMPS, MySQL, Nginx, Nim, Nix, NSIS, NTriples, Objective-C, OCaml, Octave, Oz, Pascal, PEG.js, Perl, PGP, PHP, Pig, PLSQL, PostgreSQL, PowerShell, Properties files, ProtoBuf, Pug, Puppet, Python, Q, R, RegEx, RPM Changes, RPM Spec, Ruby, Rust, SAS, Sass, Scala, Scheme, SCSS, Shell (bash), Sieve, Smalltalk, Smarty, SML, Solr, SPARQL, Spreadsheet, SQL, SQLite, SQLite (Trilium), Squirrel, sTeX, Stylus, Swift, SystemVerilog, Tcl, Terraform (HCL), Textile, TiddlyWiki, Tiki wiki, TOML, Trilium Log, Trilium Search Query, troff, TTCN, TTCN\_CFG, Turtle, Twig, TypeScript, TypeScript-JSX, VB.NET, VBScript, Velocity, Verilog, VHDL, Vue.js Component, Web IDL, XML, XQuery, xu, Yacas, YAML, Z80.

The code blocks feature shares the list of languages with the <a class="reference-link" href="../../Code.md">Code</a> note type.

The supported languages, and the order in which they are listed, can be adjusted by going to <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Code Notes_ → _Available MIME types in the dropdown_. See <a class="reference-link" href="../../Code.md">Code</a> for how to add, remove and reorder them.

Note that the list of languages is not immediately refreshed, you'd have to manually [refresh the application](../../../Troubleshooting/Refreshing%20the%20application.md).

## Text replacements and ligatures

<a class="reference-link" href="../Automatic%20replacements.md">Automatic replacements</a> are a feature of text notes which converts some character sequences into another and some of them interfere with programming text, such as the conversion of quotes. While in a code block, the automatic replacements **are not in effect**. The only way the automatic replacements can interfere is if the text is typed/pasted before being put in a code block.

A different feature is _programming ligatures_, which is simply a display affordance which turns `!=` into `≠` or `->` as `→` . These come from the [font](../../../Basic%20Concepts%20and%20Features/Themes/Personalizing%20the%20font.md). The underlying text is not actually changed, and copying it out gives you back `!=` and `->`.

Ligatures can be disabled in <a class="reference-link" href="../../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a>_→ Appearance → Fonts → Programming ligatures._