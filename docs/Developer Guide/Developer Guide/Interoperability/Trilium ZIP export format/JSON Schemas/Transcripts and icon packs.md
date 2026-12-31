# Transcripts and icon packs
Two special kinds of notes have JSON of their own: text notes with the transcript of a meeting, and notes with the icons of an icon pack.

## Transcript

The desktop app can [write down what is said in a meeting](https://docs.triliumnotes.org/user-guide/transcription). The transcript is an attachment of a text note, with the role `transcript`, the MIME type `application/json` and any title. For the meaning of the fields, see [Transcripts](../../Trilium%20database%20format/Note%20types/Files%20and%20images.md?bookmark=transcripts).

Example:

```json
{
  "version": 1,
  "startedAt": "2026-10-14T09:30:00.000Z",
  "speakers": { "system:1": "Ben" },
  "utterances": [
    {
      "source": "microphone",
      "offsetMs": 1200,
      "durationMs": 1800,
      "text": "Good morning, can you hear me?"
    },
    {
      "source": "system",
      "offsetMs": 3400,
      "durationMs": 1500,
      "speaker": 1,
      "text": "Yes, good morning."
    },
    {
      "source": "system",
      "offsetMs": 6000,
      "durationMs": 2500,
      "speaker": 2,
      "text": "Let us start with the garden plan."
    }
  ]
}
```

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Transcript of a meeting (attachment with the role transcript)",
  "type": "object",
  "required": ["version", "utterances"],
  "properties": {
    "version": { "type": "integer", "const": 1 },
    "startedAt": {
      "type": "string",
      "description": "When the recording started. Without a valid time, Trilium shows the offsets.",
      "format": "date-time"
    },
    "speakers": {
      "type": "object",
      "description": "The names of the speakers, by microphone, system:1, system:2 and so on.",
      "propertyNames": { "pattern": "^(microphone|system:[0-9]+)$" },
      "additionalProperties": { "type": "string" }
    },
    "utterances": {
      "type": "array",
      "description": "The pieces of speech. Trilium sorts them by offsetMs.",
      "items": { "$ref": "#/$defs/utterance" }
    }
  },
  "$defs": {
    "utterance": {
      "type": "object",
      "required": ["source", "offsetMs", "text"],
      "properties": {
        "source": {
          "type": "string",
          "description": "microphone for the user, system for all others.",
          "enum": ["microphone", "system"]
        },
        "offsetMs": {
          "type": "number",
          "description": "The time from startedAt to the start of the speech, in milliseconds."
        },
        "durationMs": {
          "type": "number",
          "description": "The length of the speech in milliseconds."
        },
        "speaker": {
          "type": "integer",
          "description": "Which of the others speaks, from 1. It is missing when it isn't known."
        },
        "text": { "type": "string" }
      }
    }
  }
}
```

## Icon pack

The data file of a note with the label `#iconPack` lists the icons of a font. The `type` is `code` or `file`, and the `mime` is `application/json`. For more information, see [Creating an icon pack](https://docs.triliumnotes.org/user-guide/theme-development/creating-icon-pack).

> [!WARNING]
> Validate the file before you import it. If the field `icons` is missing, Trilium's interface doesn't start any more.

Example:

```json
{
  "icons": {
    "garden-leaf": { "glyph": "\ue900", "terms": ["leaf", "plant"] },
    "garden-drop": { "glyph": "\ue901", "terms": ["drop", "water"] }
  },
  "metrics": { "ascent": 0.875, "descent": 0.125 }
}
```

The schema can't check these rules:

*   The value of `#iconPack` is the prefix of the CSS classes of the pack, such as `garden`. It has only letters, digits, `_` and `-`, and starts with a letter. It isn't `bx`, `cke`, `tn-brand` or the prefix of another pack.
*   Neither the prefix nor the name of an icon is a class that Trilium's interface uses, such as `table` or `collapse`. Start every name with the prefix, as in `garden-leaf`.
*   The font is an attachment of the note with the role `file` and the MIME type `font/woff2`, `font/woff` or `font/ttf`. It has every character that a `glyph` names.
*   [Safe import](../Importing%20an%20archive.md?bookmark=safe-import) disables the label, so the user has to enable the icon pack after the import.

Schema:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Manifest of an icon pack (content of a note with the label iconPack)",
  "type": "object",
  "required": ["icons"],
  "properties": {
    "icons": {
      "type": "object",
      "description": "The icons, by name. The name is the CSS class after the prefix of the pack.",
      "propertyNames": { "pattern": "^(-?([a-zA-Z_]|[^\\x00-\\x7F])|--)([a-zA-Z0-9_-]|[^\\x00-\\x7F])*$" },
      "additionalProperties": {
        "type": "object",
        "required": ["glyph", "terms"],
        "properties": {
          "glyph": {
            "type": "string",
            "description": "The character of the icon in the font, or its CSS escape."
          },
          "terms": {
            "type": "array",
            "description": "Words to find the icon by. The first is its name in the icon picker.",
            "items": { "type": "string" }
          }
        }
      }
    },
    "metrics": {
      "type": "object",
      "description": "The box of the glyphs above and below the baseline, in parts of the em.",
      "required": ["ascent", "descent"],
      "properties": {
        "ascent": { "type": "number", "minimum": 0, "maximum": 2 },
        "descent": { "type": "number", "minimum": 0, "maximum": 2 }
      }
    }
  }
}
```