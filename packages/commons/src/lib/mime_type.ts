/**
 * A pseudo-MIME type which is used in the editor to automatically determine the language used in code blocks via heuristics.
 */
export const MIME_TYPE_AUTO = "text-x-trilium-auto";

/**
 * The MIME type of the Trilium backend log (and code notes that want the same log highlighting).
 * Highlighted only in CodeMirror via the {@link https://github.com/TriliumNext/Notes Trilium Log Highlighter}
 * extension; it has no highlight.js equivalent, so shared/read-only Markdown rendering shows it plain.
 */
export const MIME_TYPE_TRILIUM_LOG = "text/x-trilium-log";

/**
 * The MIME type of a Trilium search query, as entered in a saved search. Highlighted only in
 * CodeMirror, by the same highlighter as the search field.
 */
export const MIME_TYPE_TRILIUM_SEARCH = "text/x-trilium-search";

export interface MimeTypeDefinition {
    default?: boolean;
    title: string;
    mime: string;
    /** The name of the language/mime type as defined by highlight.js (or one of the aliases), in order to be used for syntax highlighting such as inside code blocks. */
    mdLanguageCode?: string;
    /**
     * Other language names that resolve to this entry in `getMimeTypeFromMarkdownName()`: Markdown
     * fence names, PrismJS and VS Code language IDs. An alias takes precedence over another entry's
     * `mdLanguageCode`.
     */
    aliases?: string[];
    /** The extension of a file in this language, without the dot, such as `py` for Python. */
    extension?: string;
    icon?: string;
}

export interface MimeType extends MimeTypeDefinition {
    /**
     * True if this mime type was enabled by the user in the "Available MIME types in the dropdown" option in the Code Notes settings.
     */
    enabled: boolean;
}

/**
 * Given a MIME type in the usual format (e.g. `text/csrc`), it returns a MIME type that can be passed down to the CKEditor
 * code plugin.
 *
 * @param mimeType The MIME type to normalize, in the usual format (e.g. `text/c-src`).
 * @returns the normalized MIME type (e.g. `text-c-src`).
 */
export function normalizeMimeTypeForCKEditor(mimeType: string) {
    return mimeType.toLowerCase().replace(/[\W_]+/g, "-");
}

/** A code block language as Trilium saves it: what {@link normalizeMimeTypeForCKEditor} returns. */
const CODE_BLOCK_LANGUAGE = /^(?:application|message|text)-/;

/**
 * The language of a code block that is saved with `savedLanguage`. A language that this version
 * does not know stays, as a later version can have set it. A block without a language, or with a
 * name from elsewhere, such as the `js` of a web page, is {@link MIME_TYPE_AUTO}.
 */
export function getCodeBlockLanguage(savedLanguage: string | null | undefined) {
    return savedLanguage && CODE_BLOCK_LANGUAGE.test(savedLanguage)
        ? savedLanguage
        : MIME_TYPE_AUTO;
}

/**
 * For highlight.js-supported languages, see https://github.com/highlightjs/highlight.js/blob/main/SUPPORTED_LANGUAGES.md.
 */

const MIME_TYPES_DICT_RAW = [
    { title: "Plain text", mime: "text/plain", extension: "txt", mdLanguageCode: "plaintext", default: true, icon: "bx bx-file" },

    // Keep sorted alphabetically.
    { title: "ABAP (SAP)", mime: "text/x-abap", extension: "abap", mdLanguageCode: "abap" },
    { title: "APL", mime: "text/apl", extension: "apl", aliases: ["apl"] },
    { title: "ASN.1", mime: "text/x-ttcn-asn", extension: "asn", aliases: ["asn.1"] },
    { title: "ASP.NET", mime: "application/x-aspx", extension: "aspx", aliases: ["aspx", "asp.net"] },
    { title: "Asterisk", mime: "text/x-asterisk", extension: "conf" },
    { title: "Batch file (DOS)", mime: "application/x-bat", extension: "bat", mdLanguageCode: "dos", aliases: ["bat", "batch"], icon: "bx bx-terminal" },
    { title: "Brainfuck", mime: "text/x-brainfuck", extension: "bf", mdLanguageCode: "brainfuck" },
    { title: "C", mime: "text/x-csrc", extension: "c", mdLanguageCode: "c", aliases: ["clike"], default: true },
    { title: "C#", mime: "text/x-csharp", extension: "cs", mdLanguageCode: "csharp", default: true },
    { title: "C++", mime: "text/x-c++src", extension: "cpp", mdLanguageCode: "cpp", default: true, icon: "bx bxl-c-plus-plus" },
    { title: "Clojure", mime: "text/x-clojure", extension: "clj", mdLanguageCode: "clojure" },
    { title: "ClojureScript", mime: "text/x-clojurescript", extension: "cljs", aliases: ["clojurescript", "cljs"] },
    { title: "Closure Stylesheets (GSS)", mime: "text/x-gss", extension: "gss" },
    { title: "CMake", mime: "text/x-cmake", extension: "cmake", mdLanguageCode: "cmake" },
    { title: "Cobol", mime: "text/x-cobol", extension: "cob", aliases: ["cobol"] },
    { title: "CoffeeScript", mime: "text/coffeescript", extension: "coffee", mdLanguageCode: "coffeescript", icon: "bx bx-coffee" },
    { title: "Common Lisp", mime: "text/x-common-lisp", extension: "lisp", mdLanguageCode: "lisp" },
    { title: "CQL", mime: "text/x-cassandra", extension: "cql", aliases: ["cql"] },
    { title: "Crystal", mime: "text/x-crystal", extension: "cr", mdLanguageCode: "crystal" },
    { title: "CSS", mime: "text/css", extension: "css", mdLanguageCode: "css", default: true, icon: "bx bxs-file-css" },
    { title: "Cypher", mime: "application/x-cypher-query", extension: "cypher", aliases: ["cypher"] },
    { title: "Cython", mime: "text/x-cython", extension: "pyx", aliases: ["cython", "pyrex"] },
    { title: "D", mime: "text/x-d", extension: "d", mdLanguageCode: "d" },
    { title: "Dart", mime: "application/dart", extension: "dart", mdLanguageCode: "dart" },
    { title: "diff", mime: "text/x-diff", extension: "diff", mdLanguageCode: "diff" },
    { title: "Django", mime: "text/x-django", mdLanguageCode: "django", icon: "bx bxl-django" },
    { title: "Dockerfile", mime: "text/x-dockerfile", extension: "dockerfile", mdLanguageCode: "dockerfile", default: true, icon: "bx bxl-docker" },
    { title: "DTD", mime: "application/xml-dtd", extension: "dtd", aliases: ["dtd"], icon: "bx bx-code" },
    { title: "Dylan", mime: "text/x-dylan", extension: "dylan", aliases: ["dylan"] },
    { title: "EBNF", mime: "text/x-ebnf", extension: "ebnf", mdLanguageCode: "ebnf" },
    { title: "ECL", mime: "text/x-ecl", extension: "ecl", aliases: ["ecl"] },
    { title: "edn", mime: "application/edn", extension: "edn", aliases: ["edn"] },
    { title: "Eiffel", mime: "text/x-eiffel", extension: "e", aliases: ["eiffel"] },
    { title: "Elixir", mime: "text/x-elixir", extension: "ex", mdLanguageCode: "elixir" },
    { title: "Elm", mime: "text/x-elm", extension: "elm", mdLanguageCode: "elm" },
    { title: "Embedded Javascript", mime: "application/x-ejs", extension: "ejs", aliases: ["ejs"] },
    { title: "Embedded Ruby", mime: "application/x-erb", extension: "erb", mdLanguageCode: "erb" },
    { title: "Erlang", mime: "text/x-erlang", extension: "erl", mdLanguageCode: "erlang" },
    { title: "Esper", mime: "text/x-esper", extension: "epl" },
    { title: "F#", mime: "text/x-fsharp", extension: "fs", mdLanguageCode: "fsharp" },
    { title: "Factor", mime: "text/x-factor", extension: "factor", aliases: ["factor"] },
    { title: "FCL", mime: "text/x-fcl", extension: "fcl" },
    { title: "Forth", mime: "text/x-forth", extension: "fth", aliases: ["forth"] },
    { title: "Fortran", mime: "text/x-fortran", extension: "f90", mdLanguageCode: "fortran" },
    { title: "Gas", mime: "text/x-gas", extension: "s", aliases: ["gas", "unix-assembly"] },
    { title: "GDScript (Godot)", mime: "text/x-gdscript", extension: "gd", aliases: ["gdscript"] },
    { title: "Gherkin", mime: "text/x-feature", extension: "feature", mdLanguageCode: "gherkin" },
    { title: "GitHub Flavored Markdown", mime: "text/x-gfm", extension: "md", mdLanguageCode: "markdown", icon: "bx bxl-markdown" },
    { title: "Go", mime: "text/x-go", extension: "go", mdLanguageCode: "go", default: true, icon: "bx bxl-go-lang" },
    { title: "Groovy", mime: "text/x-groovy", extension: "groovy", mdLanguageCode: "groovy" },
    { title: "HAML", mime: "text/x-haml", extension: "haml", mdLanguageCode: "haml" },
    { title: "Haskell (Literate)", mime: "text/x-literate-haskell", extension: "lhs", aliases: ["literate-haskell", "lhaskell", "lhs"] },
    { title: "Haskell", mime: "text/x-haskell", extension: "hs", mdLanguageCode: "haskell" },
    { title: "Haxe", mime: "text/x-haxe", extension: "hx", mdLanguageCode: "haxe" },
    { title: "HTML", mime: "text/html", extension: "html", mdLanguageCode: "html", default: true, icon: "bx bxl-html5" },
    { title: "HTTP", mime: "message/http", extension: "http", mdLanguageCode: "http" },
    { title: "HXML", mime: "text/x-hxml", extension: "hxml", aliases: ["hxml"] },
    { title: "IDL", mime: "text/x-idl", extension: "idl", aliases: ["idl"] },
    { title: "Java Server Pages", mime: "application/x-jsp", extension: "jsp", mdLanguageCode: "java", aliases: ["jsp", "java-server-pages"], icon: "bx bxl-java" },
    { title: "Java", mime: "text/x-java", extension: "java", mdLanguageCode: "java", aliases: ["java"], default: true, icon: "bx bxl-java" },
    { title: "JavaScript", mime: "text/javascript", extension: "js", mdLanguageCode: "javascript", aliases: ["js"], default: true, icon: "bx bxl-javascript" },
    { title: "JavaScript (Trilium backend)", mime: "application/javascript;env=backend", extension: "js", mdLanguageCode: "javascript", default: true, icon: "bx bxl-javascript" },
    { title: "JavaScript (Trilium frontend)", mime: "application/javascript;env=frontend", extension: "js", mdLanguageCode: "javascript", default: true, icon: "bx bxl-javascript" },
    { title: "Jinja2", mime: "text/jinja2", extension: "jinja", aliases: ["jinja", "html+jinja"] },
    { title: "JSON-LD", mime: "application/ld+json", extension: "jsonld", mdLanguageCode: "json", aliases: ["jsonld"], icon: "bx bxs-file-json" },
    { title: "JSON", mime: "application/json", extension: "json", mdLanguageCode: "json", aliases: ["json", "jsonc"], default: true, icon: "bx bxs-file-json" },
    { title: "JSX", mime: "text/jsx", extension: "jsx", mdLanguageCode: "jsx", aliases: ["javascriptreact"], default: true },
    { title: "Julia", mime: "text/x-julia", extension: "jl", mdLanguageCode: "julia" },
    { title: "Kotlin", mime: "text/x-kotlin", extension: "kt", mdLanguageCode: "kotlin", default: true },
    { title: "KDL", mime: "application/vnd.kdl", extension: "kdl", mdLanguageCode: "kdl" },
    { title: "LaTeX", mime: "text/x-latex", extension: "tex", mdLanguageCode: "latex" },
    { title: "LESS", mime: "text/x-less", extension: "less", mdLanguageCode: "less", icon: "bx bxl-less" },
    { title: "LiveScript", mime: "text/x-livescript", extension: "ls", mdLanguageCode: "livescript" },
    { title: "Lua", mime: "text/x-lua", extension: "lua", mdLanguageCode: "lua" },
    { title: "MariaDB SQL", mime: "text/x-mariadb", extension: "sql", mdLanguageCode: "sql" },
    { title: "Markdown", mime: "text/x-markdown", extension: "md", mdLanguageCode: "markdown", default: true, icon: "bx bxl-markdown" },
    { title: "Mathematica", mime: "text/x-mathematica", extension: "wl", mdLanguageCode: "mathematica" },
    { title: "mbox", mime: "application/mbox", extension: "mbox", aliases: ["mbox", "email", "eml"] },
    { title: "MIPS Assembler", mime: "text/x-asm-mips", extension: "asm", mdLanguageCode: "mips" },
    { title: "mIRC", mime: "text/mirc", extension: "mrc", aliases: ["mirc", "mrc"] },
    { title: "Modelica", mime: "text/x-modelica", extension: "mo", aliases: ["modelica"] },
    { title: "MS SQL", mime: "text/x-mssql", extension: "sql", mdLanguageCode: "sql", aliases: ["tsql", "t-sql"], icon: "bx bx-data" },
    { title: "mscgen", mime: "text/x-mscgen", extension: "msc", aliases: ["mscgen"] },
    { title: "msgenny", mime: "text/x-msgenny", extension: "msgenny" },
    { title: "MUMPS", mime: "text/x-mumps", aliases: ["mumps"] },
    { title: "MySQL", mime: "text/x-mysql", extension: "sql", mdLanguageCode: "sql", aliases: ["mysql"], icon: "bx bx-data" },
    { title: "Nginx", mime: "text/x-nginx-conf", extension: "conf", mdLanguageCode: "nginx" },
    { title: "Nim", mime: "text/x-nim", extension: "nim", mdLanguageCode: "nim" },
    { title: "Nix", mime: "text/x-nix", extension: "nix", mdLanguageCode: "nix" },
    { title: "NSIS", mime: "text/x-nsis", extension: "nsi", mdLanguageCode: "nsis" },
    { title: "NTriples", mime: "application/n-triples", extension: "nt" },
    { title: "Objective-C", mime: "text/x-objectivec", extension: "m", mdLanguageCode: "objectivec", aliases: ["objective-c", "objc"] },
    { title: "OCaml", mime: "text/x-ocaml", extension: "ml", mdLanguageCode: "ocaml" },
    { title: "Octave", mime: "text/x-octave", extension: "m", aliases: ["octave", "matlab"] },
    { title: "Oz", mime: "text/x-oz", extension: "oz", aliases: ["oz"] },
    { title: "Pascal", mime: "text/x-pascal", extension: "pas", mdLanguageCode: "delphi" },
    { title: "PEG.js", mime: "text/x-pegjs", extension: "pegjs", aliases: ["peg.js"] },
    { title: "Perl", mime: "text/x-perl", extension: "pl", aliases: ["perl"] },
    { title: "PGP", mime: "application/pgp", extension: "asc" },
    { title: "PHP", mime: "text/x-php", extension: "php", aliases: ["php"], default: true, icon: "bx bxl-php" },
    { title: "Pig", mime: "text/x-pig", extension: "pig", aliases: ["piglatin"] },
    { title: "PLSQL", mime: "text/x-plsql", extension: "sql", mdLanguageCode: "sql", aliases: ["plsql"] },
    { title: "PostgreSQL", mime: "text/x-pgsql", extension: "sql", mdLanguageCode: "pgsql", icon: "bx bxl-postgresql" },
    { title: "PowerShell", mime: "application/x-powershell", extension: "ps1", mdLanguageCode: "powershell", default: true, icon: "bx bxs-terminal" },
    { title: "Properties files", mime: "text/x-properties", extension: "properties", mdLanguageCode: "properties" },
    { title: "ProtoBuf", mime: "text/x-protobuf", extension: "proto", mdLanguageCode: "protobuf" },
    { title: "Pug", mime: "text/x-pug", extension: "pug", aliases: ["pug"] },
    { title: "Puppet", mime: "text/x-puppet", extension: "pp", mdLanguageCode: "puppet" },
    { title: "Python", mime: "text/x-python", extension: "py", mdLanguageCode: "python", aliases: ["py"], default: true, icon: "bx bxl-python" },
    { title: "Q", mime: "text/x-q", extension: "q", mdLanguageCode: "q" },
    { title: "R", mime: "text/x-rsrc", extension: "r", mdLanguageCode: "r" },
    { title: "reStructuredText", mime: "text/x-rst", extension: "rst", aliases: ["restructuredtext", "rst"] },
    { title: "RPM Changes", mime: "text/x-rpm-changes", extension: "changes" },
    { title: "RPM Spec", mime: "text/x-rpm-spec", extension: "spec", aliases: ["rpm-spec", "specfile"] },
    { title: "Ruby", mime: "text/x-ruby", extension: "rb", mdLanguageCode: "ruby", default: true },
    { title: "Rust", mime: "text/x-rustsrc", extension: "rs", mdLanguageCode: "rust", default: true },
    { title: "SAS", mime: "text/x-sas", extension: "sas", mdLanguageCode: "sas" },
    { title: "Sass", mime: "text/x-sass", extension: "sass", aliases: ["sass"], icon: "bx bxl-sass" },
    { title: "Scala", mime: "text/x-scala", extension: "scala", aliases: ["scala"] },
    { title: "Scheme", mime: "text/x-scheme", extension: "scm", aliases: ["scheme"] },
    { title: "SCSS", mime: "text/x-scss", extension: "scss", mdLanguageCode: "scss" },
    { title: "Shell (bash)", mime: "text/x-sh", extension: "sh", mdLanguageCode: "sh", aliases: ["bash", "shell", "shellscript", "zsh"], default: true, icon: "bx bx-terminal" },
    { title: "Sieve", mime: "application/sieve", extension: "siv", aliases: ["sieve"] },
    { title: "Slim", mime: "text/x-slim", extension: "slim", aliases: ["slim"] },
    { title: "Smalltalk", mime: "text/x-stsrc", extension: "st", mdLanguageCode: "smalltalk" },
    { title: "Smarty", mime: "text/x-smarty", extension: "tpl", aliases: ["smarty"] },
    { title: "SML", mime: "text/x-sml", extension: "sml", mdLanguageCode: "sml" },
    { title: "Solr", mime: "text/x-solr" },
    { title: "Soy", mime: "text/x-soy", extension: "soy", aliases: ["soy", "closure-templates"] },
    { title: "SPARQL", mime: "application/sparql-query", extension: "rq", aliases: ["sparql"] },
    { title: "Spreadsheet", mime: "text/x-spreadsheet", aliases: ["excel", "formula"] },
    { title: "SQL", mime: "text/x-sql", extension: "sql", mdLanguageCode: "sql", aliases: ["sql"], default: true, icon: "bx bx-data" },
    { title: "SQLite (Trilium)", mime: "text/x-sqlite;schema=trilium", extension: "sql", mdLanguageCode: "sql", default: true, icon: "bx bx-data" },
    { title: "SQLite", mime: "text/x-sqlite", extension: "sql", mdLanguageCode: "sql", icon: "bx bx-data" },
    { title: "Squirrel", mime: "text/x-squirrel", extension: "nut", aliases: ["squirrel"] },
    { title: "sTeX", mime: "text/x-stex", extension: "tex", aliases: ["tex"] },
    { title: "Stylus", mime: "text/x-styl", extension: "styl", mdLanguageCode: "stylus" },
    { title: "Swift", mime: "text/x-swift", extension: "swift", aliases: ["swift"], default: true },
    { title: "SystemVerilog", mime: "text/x-systemverilog", extension: "sv", aliases: ["systemverilog"] },
    { title: "Tcl", mime: "text/x-tcl", extension: "tcl", mdLanguageCode: "tcl" },
    { title: "Terraform (HCL)", mime: "text/x-hcl", extension: "tf", mdLanguageCode: "terraform", aliases: ["hcl"] },
    { title: "Textile", mime: "text/x-textile", extension: "textile", aliases: ["textile"] },
    { title: "TiddlyWiki ", mime: "text/x-tiddlywiki", extension: "tid" },
    { title: "Tiki wiki", mime: "text/tiki" },
    { title: "TOML", mime: "text/x-toml", extension: "toml", mdLanguageCode: "ini", aliases: ["toml"], icon: "bx bx-bracket" },
    { title: "Tornado", mime: "text/x-tornado" },
    { title: "Trilium Log", mime: "text/x-trilium-log", extension: "log", icon: "bx bx-list-ul" },
    { title: "Trilium Search Query", mime: "text/x-trilium-search", icon: "bx bx-search" },
    { title: "troff", mime: "text/troff", extension: "roff", aliases: ["roff", "troff", "groff", "nroff", "manpage"] },
    { title: "TTCN_CFG", mime: "text/x-ttcn-cfg", extension: "cfg" },
    { title: "TTCN", mime: "text/x-ttcn", extension: "ttcn", aliases: ["ttcn", "ttcn3"] },
    { title: "Turtle", mime: "text/turtle", extension: "ttl", aliases: ["turtle"] },
    { title: "Twig", mime: "text/x-twig", extension: "twig", mdLanguageCode: "twig" },
    { title: "TypeScript-JSX", mime: "text/typescript-jsx", extension: "tsx", aliases: ["tsx", "typescriptreact"], default: true },
    { title: "TypeScript", mime: "application/typescript", extension: "ts", mdLanguageCode: "typescript", aliases: ["ts"], default: true, icon: "bx bxl-typescript" },
    { title: "VB.NET", mime: "text/x-vb", extension: "vb", mdLanguageCode: "vbnet", aliases: ["vb"] },
    { title: "VBScript", mime: "text/vbscript", extension: "vbs", mdLanguageCode: "vbscript" },
    { title: "Velocity", mime: "text/velocity", extension: "vm", aliases: ["velocity", "vtl"] },
    { title: "Verilog", mime: "text/x-verilog", extension: "v", mdLanguageCode: "verilog" },
    { title: "VHDL", mime: "text/x-vhdl", extension: "vhd", mdLanguageCode: "vhdl" },
    { title: "Vue.js Component", mime: "text/x-vue", extension: "vue", aliases: ["vue"] },
    { title: "Web IDL", mime: "text/x-webidl", extension: "webidl", aliases: ["webidl"] },
    { title: "XML", mime: "text/xml", extension: "xml", mdLanguageCode: "xml", default: true, icon: "bx bx-code-alt" },
    { title: "XQuery", mime: "application/xquery", extension: "xq", mdLanguageCode: "xquery" },
    { title: "xu", mime: "text/x-xu" },
    { title: "Yacas", mime: "text/x-yacas", extension: "ys" },
    { title: "YAML", mime: "text/x-yaml", extension: "yaml", mdLanguageCode: "yaml", aliases: ["yml", "dockercompose"], default: true },
    { title: "Z80", mime: "text/x-z80", extension: "z80" }
] as const satisfies readonly MimeTypeDefinition[];
export const MIME_TYPES_DICT = Object.freeze(MIME_TYPES_DICT_RAW as readonly MimeTypeDefinition[]);

/**
 * Returns a copy of every entry in {@link MIME_TYPES_DICT}, enabled when `enabledMimes` lists it.
 * `enabledMimes` is the parsed `codeNotesMimeTypes` option; without it, the entries marked
 * `default` are enabled. `text/plain` is always enabled.
 */
export function resolveEnabledMimeTypes(
    enabledMimes: readonly (string | null)[] | null | undefined
): MimeType[] {
    const enabled = enabledMimes ?? MIME_TYPES_DICT.filter((mt) => mt.default).map((mt) => mt.mime);
    return MIME_TYPES_DICT.map((mt) => ({
        ...mt,
        enabled: enabled.includes(mt.mime) || mt.mime === "text/plain"
    }));
}

/** Code longer than this many lines is not syntax-highlighted, or only up to this line. */
const HIGHLIGHT_MAX_LINE_COUNT = 500;

/**
 * Code longer than this many characters, such as one minified line, is not syntax-highlighted, or
 * only up to this character.
 */
const HIGHLIGHT_MAX_CHAR_COUNT = 50_000;

/**
 * Whether code is small enough to syntax-highlight when it is rendered. Highlighting, and
 * `highlightAuto()` most of all, grows with the size of the code and blocks the thread it runs
 * on, so code beyond {@link HIGHLIGHT_MAX_LINE_COUNT} lines or {@link HIGHLIGHT_MAX_CHAR_COUNT}
 * characters stays plain.
 */
export function shouldSyntaxHighlight(code: string) {
    return getSyntaxHighlightEnd(code) === code.length;
}

/**
 * The index where the head of `code` that is small enough to syntax-highlight ends: at the end of
 * line {@link HIGHLIGHT_MAX_LINE_COUNT} or at {@link HIGHLIGHT_MAX_CHAR_COUNT} characters,
 * whichever comes first, and at the end of `code` when it is shorter than both.
 */
export function getSyntaxHighlightEnd(code: string) {
    const maxEnd = Math.min(code.length, HIGHLIGHT_MAX_CHAR_COUNT);
    let index = -1;
    for (let lineCount = 1; lineCount <= HIGHLIGHT_MAX_LINE_COUNT; lineCount++) {
        index = code.indexOf("\n", index + 1);
        if (index === -1 || index >= maxEnd) {
            return maxEnd;
        }
    }
    return index;
}

let byMarkdownNameMappings: Record<string, MimeTypeDefinition> | null = null;
let byCKEditorLanguageMappings: Record<string, string> | null = null;
let mimeTypesByCKEditorLanguage: Map<string, string> | null = null;

export type MermaidMimeType = "text/vnd.mermaid" | "text/mermaid";
export type SupportedMimeTypes = typeof MIME_TYPES_DICT_RAW[number]["mime"] | MermaidMimeType;

/**
 * Given a Markdown language tag (e.g. `css`), it returns a corresponding {@link MimeTypeDefinition} if found.
 *
 * An entry that lists the tag in its `aliases` wins. Otherwise, if there are multiple {@link MimeTypeDefinition}s for the language tag, then only the first one is retrieved. For example for `javascript`, the plain "JavaScript" (`text/javascript`) mime type is returned rather than the Trilium frontend/backend script variants.
 *
 * @param mdLanguageCode a language tag.
 * @returns the corresponding {@link MimeTypeDefinition} if found, or `undefined` otherwise.
 */
export function getMimeTypeFromMarkdownName(mdLanguageCode: string) {
    if (!byMarkdownNameMappings) {
        byMarkdownNameMappings = {};
        for (const mimeType of MIME_TYPES_DICT) {
            for (const alias of mimeType.aliases ?? []) {
                byMarkdownNameMappings[alias] = mimeType;
            }
        }
        for (const mimeType of MIME_TYPES_DICT) {
            if (mimeType.mdLanguageCode && !byMarkdownNameMappings[mimeType.mdLanguageCode]) {
                byMarkdownNameMappings[mimeType.mdLanguageCode] = mimeType;
            }
        }
    }

    return byMarkdownNameMappings[mdLanguageCode];
}

/**
 * The Markdown fence name of a CKEditor code block language that
 * {@link getMimeTypeFromMarkdownName} resolves back to the same entry, so the language survives an
 * export and a re-import. The last segment of the language comes first (`toml` for `text-x-toml`),
 * then the entry's `mdLanguageCode` and `aliases` (`cpp` for `text-x-c-src`).
 *
 * @param ckEditorLanguage a MIME type normalized with {@link normalizeMimeTypeForCKEditor}.
 * @returns the fence name, or `undefined` for an unknown language or one without such a name.
 */
export function getMarkdownNameFromCKEditorLanguage(ckEditorLanguage: string) {
    if (!byCKEditorLanguageMappings) {
        byCKEditorLanguageMappings = {};
        for (const mimeType of MIME_TYPES_DICT) {
            const language = normalizeMimeTypeForCKEditor(mimeType.mime);
            const names = [
                language.split("-").at(-1), mimeType.mdLanguageCode, ...(mimeType.aliases ?? [])
            ];
            const name = names.find((name) =>
                name && getMimeTypeFromMarkdownName(name) === mimeType);
            if (name) {
                byCKEditorLanguageMappings[language] = name;
            }
        }
    }

    return byCKEditorLanguageMappings[ckEditorLanguage];
}

/**
 * The MIME type of a CKEditor code block language, such as `text/x-python` for `text-x-python`.
 *
 * @param ckEditorLanguage a MIME type normalized with {@link normalizeMimeTypeForCKEditor}.
 * @returns the MIME type, or `undefined` for an unknown language and for {@link MIME_TYPE_AUTO}.
 */
export function getMimeTypeFromCKEditorLanguage(ckEditorLanguage: string) {
    mimeTypesByCKEditorLanguage ??= new Map(MIME_TYPES_DICT.map(({ mime }) => [
        normalizeMimeTypeForCKEditor(mime), mime
    ]));
    return mimeTypesByCKEditorLanguage.get(ckEditorLanguage);
}

/**
 * The code MIME type of a file, from its extension, such as `text/x-python` for `script.py`, or
 * `undefined` for a file without a known language.
 */
export function getMimeTypeFromFileName(fileName: string) {
    const lowerCaseName = fileName.toLowerCase();
    const extension = lowerCaseName.includes(".")
        ? lowerCaseName.slice(lowerCaseName.lastIndexOf(".") + 1)
        : lowerCaseName;
    return getMimeTypeFromMarkdownName(LANGUAGES_BY_EXTENSION[extension] ?? extension)?.mime;
}

/** The extension of a file of the given code MIME type, without the dot, or `undefined` if it has none. */
export function getExtensionForMime(mime: string) {
    return MIME_TYPES_DICT.find((mimeType) => mimeType.mime === mime)?.extension;
}

/** The Markdown language names of the file extensions that are not language names themselves. */
const LANGUAGES_BY_EXTENSION: Record<string, string> = {
    cc: "cpp",
    cjs: "javascript",
    clj: "clojure",
    cs: "csharp",
    cxx: "cpp",
    erl: "erlang",
    ex: "elixir",
    exs: "elixir",
    h: "c",
    hpp: "cpp",
    hs: "haskell",
    htm: "html",
    kt: "kotlin",
    kts: "kotlin",
    m: "objectivec",
    md: "markdown",
    mjs: "javascript",
    pl: "perl",
    ps1: "powershell",
    rb: "ruby",
    rs: "rust"
};
