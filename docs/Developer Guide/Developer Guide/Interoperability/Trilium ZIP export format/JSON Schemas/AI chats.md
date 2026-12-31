# AI chats
The data file of a note of the type `llmChat` is a chat with an AI model. The page about [AI chats in the database format](../../Trilium%20database%20format/Note%20types/AI%20chats.md) explains the meaning of the fields. A new chat has an empty file, which isn't valid JSON.

## Example

```json
{
  "version": 1,
  "messages": [
    {
      "id": "Rk4vT8wLq2Zn7Hx0",
      "role": "user",
      "content": "When do I sow the beans?",
      "createdAt": "2026-05-04T18:02:11.000Z"
    },
    {
      "id": "c9PdY3mUe6Jb1KsA",
      "role": "assistant",
      "content": [
        { "type": "text", "content": "Let me look at your garden plan." },
        {
          "type": "tool_call",
          "toolCall": {
            "id": "call_1",
            "toolName": "get_note_content",
            "input": { "noteId": "fH2kQ9xWbT4z" },
            "result": "{\"noteId\":\"fH2kQ9xWbT4z\",\"content\":\"Beans after the last frost\"}",
            "isError": false
          }
        },
        { "type": "text", "content": "**In May**, after the last frost. See [[fH2kQ9xWbT4z]]." }
      ],
      "createdAt": "2026-05-04T18:02:20.000Z",
      "usage": {
        "promptTokens": 1200,
        "completionTokens": 90,
        "totalTokens": 1290,
        "model": "Claude Sonnet 5.5",
        "provider": "anthropic"
      }
    }
  ],
  "selectedModel": "claude-sonnet-5-5",
  "selectedProvider": "anthropic",
  "enableWebSearch": false,
  "enableNoteTools": true
}
```

A chat from another program needs only `messages`. Add `enableWebSearch` and `enableNoteTools` too, usually as `false`. Without them, the chat takes over these settings from the chat that was open in the same tab before. The `content` of a message can also be a string with Markdown.

## Rules that the schema can't check

*   Every message has a different `id`, which has only letters and digits.
*   The messages are in the order of the conversation. Trilium doesn't sort them by `createdAt`.
*   The import [doesn't replace the identifiers](../Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) of notes and attachments in a chat. To show a picture, write a `data:` address into `url`. The user then sees the picture, but the model doesn't get it when the chat goes on.
*   `selectedProviderId`, `permissionMode` and `allowedTools` are settings of the user. Leave them out, as well as `selectedModel` and `selectedProvider`. If the user hasn't set up this model, Trilium doesn't send the next question until the user chooses another one.

## Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Content of an AI chat note (type llmChat)",
  "type": "object",
  "required": ["messages"],
  "properties": {
    "version": {
      "type": "integer",
      "description": "Trilium writes 1 and never reads it."
    },
    "messages": {
      "type": "array",
      "description": "The conversation, from the first message to the last.",
      "items": { "$ref": "#/$defs/message" }
    },
    "selectedModel": {
      "type": "string",
      "description": "The ID of the model that answers next, such as claude-sonnet-5-5."
    },
    "selectedProvider": {
      "type": "string",
      "description": "The type of the provider of that model, such as anthropic."
    },
    "selectedProviderId": {
      "type": "string",
      "description": "The ID of a provider in the options of one Trilium instance."
    },
    "enableWebSearch": { "type": "boolean" },
    "enableNoteTools": {
      "type": "boolean",
      "description": "Whether the model can use tools that read and change notes."
    },
    "enableExtendedThinking": { "type": "boolean" },
    "reasoningEffort": {
      "type": "string",
      "enum": ["none", "minimal", "low", "medium", "high", "xhigh", "max"]
    },
    "permissionMode": {
      "type": "string",
      "enum": ["always_ask", "ask_before_changes", "dont_ask"],
      "description": "Which tool calls wait until the user allows them."
    },
    "allowedTools": {
      "type": "array",
      "description": "The names of the tools that run without asking.",
      "items": { "type": "string" }
    }
  },
  "$defs": {
    "message": {
      "type": "object",
      "required": ["id", "role", "content", "createdAt"],
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique in the chat. Quotes link only to an ID of letters and digits."
        },
        "role": {
          "type": "string",
          "enum": ["user", "assistant", "system"],
          "description": "Trilium itself writes only user and assistant."
        },
        "content": {
          "type": ["string", "array"],
          "description": "Markdown, or a list of blocks.",
          "items": { "$ref": "#/$defs/block" }
        },
        "createdAt": {
          "type": "string",
          "format": "date-time",
          "description": "The time in UTC, such as 2026-05-04T18:02:11.000Z."
        },
        "type": {
          "type": "string",
          "description": "error marks a failed reply, thinking marks reasoning in older chats."
        },
        "citations": {
          "type": "array",
          "description": "The sources of the reply.",
          "items": { "$ref": "#/$defs/citation" }
        },
        "usage": { "$ref": "#/$defs/usage" },
        "errorDetails": { "$ref": "#/$defs/errorDetails" },
        "highlights": {
          "type": "array",
          "items": { "$ref": "#/$defs/highlight" }
        }
      }
    },
    "block": {
      "oneOf": [
        { "$ref": "#/$defs/textBlock" },
        { "$ref": "#/$defs/toolCallBlock" },
        { "$ref": "#/$defs/imageBlock" },
        { "$ref": "#/$defs/fileBlock" }
      ]
    },
    "textBlock": {
      "type": "object",
      "required": ["type", "content"],
      "properties": {
        "type": {
          "enum": ["text", "thinking"],
          "description": "thinking marks the reasoning of the model."
        },
        "content": {
          "type": "string",
          "description": "Markdown."
        }
      }
    },
    "toolCallBlock": {
      "type": "object",
      "required": ["type", "toolCall"],
      "properties": {
        "type": { "const": "tool_call" },
        "toolCall": {
          "type": "object",
          "required": ["toolName", "input", "result"],
          "properties": {
            "id": { "type": "string" },
            "toolName": { "type": "string" },
            "input": {
              "type": ["object", "array", "string", "number", "boolean"],
              "description": "The arguments, normally an object. Anything else is a mistake of the model."
            },
            "result": {
              "type": "string",
              "minLength": 1,
              "description": "The output of the tool as text, often JSON."
            },
            "isError": { "type": "boolean" },
            "approval": {
              "const": "declined",
              "description": "Present when the user didn't allow the call."
            }
          }
        }
      }
    },
    "imageBlock": {
      "type": "object",
      "required": ["type", "url"],
      "properties": {
        "type": { "const": "image" },
        "url": {
          "type": "string",
          "description": "api/attachments/<attachmentId>/image/<title>, or a data: or web URL."
        },
        "attachmentId": { "$ref": "#/$defs/attachmentId" },
        "mime": { "type": "string" },
        "title": { "type": "string" }
      }
    },
    "fileBlock": {
      "type": "object",
      "required": ["type", "title", "url"],
      "properties": {
        "type": {
          "enum": ["file", "text_file"],
          "description": "The model gets a text_file as text and a file, such as a PDF, as it is."
        },
        "title": {
          "type": "string",
          "description": "The file name, which is the text of the link."
        },
        "url": {
          "type": "string",
          "description": "#root/<noteId>?viewMode=attachments&attachmentId=<ID>, or a web URL."
        },
        "attachmentId": { "$ref": "#/$defs/attachmentId" },
        "mime": { "type": "string" }
      }
    },
    "attachmentId": {
      "type": "string",
      "description": "The attachment of the chat note that the model gets."
    },
    "citation": {
      "type": "object",
      "properties": {
        "url": { "type": "string" },
        "title": { "type": "string" },
        "citedText": { "type": "string" }
      }
    },
    "usage": {
      "type": "object",
      "properties": {
        "promptTokens": { "type": "integer" },
        "completionTokens": { "type": "integer" },
        "totalTokens": { "type": "integer" },
        "cost": {
          "type": "number",
          "description": "The estimated price in US dollars."
        },
        "model": {
          "type": "string",
          "description": "The name of the model, as the chat shows it."
        },
        "provider": {
          "type": "string",
          "description": "The type of the provider, such as anthropic."
        }
      }
    },
    "errorDetails": {
      "type": "object",
      "description": "The answer of the provider to a request that failed.",
      "properties": {
        "statusCode": { "type": "integer" },
        "url": { "type": "string" },
        "responseBody": { "type": "string" }
      }
    },
    "highlight": {
      "type": "object",
      "required": ["id", "quotedText"],
      "properties": {
        "id": {
          "type": "string",
          "description": "Unique in the chat."
        },
        "quotedText": {
          "type": "string",
          "minLength": 1,
          "description": "The marked text as displayed, without the Markdown characters."
        },
        "start": {
          "type": "integer",
          "description": "The position of quotedText in the displayed text, in UTF-16 units."
        },
        "end": {
          "type": "integer",
          "description": "The position after quotedText."
        },
        "prefix": {
          "type": "string",
          "description": "Some text before quotedText, to find it when it occurs more than once."
        },
        "suffix": {
          "type": "string",
          "description": "Some text after quotedText."
        }
      }
    }
  }
}
```