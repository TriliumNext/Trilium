# AI chats
An AI chat is a conversation between the user and an AI model. Each note has one conversation, as JSON in its content. The `type` of the note is `llmChat`, and its `mime` is `application/json`.

In this chat, the user asked for a label on another note. The model used a tool of Trilium to add the label, and then answered:

<details>
    <summary>The content of the chat</summary>
    <pre><code class="language-application-json">{
    "version": 1,
    "messages": [
        {
            "id": "C1KiQwqRaEAVOyYO",
            "role": "user",
            "content": "Mark the Colosseum as visited.",
            "createdAt": "2026-12-26T11:11:27.161Z"
        },
        {
            "id": "MvrtKwZCg2IleGbg",
            "role": "assistant",
            "content": [
                {"type": "thinking", "content": "A label fits best."},
                {
                    "type": "tool_call",
                    "toolCall": {
                        "id": "toolu_01",
                        "toolName": "set_attribute",
                        "input": {"noteId": "joK9gaLppb41", "type": "label", "name": "visited", "value": "true"},
                        "result": "{\"success\":true,\"noteId\":\"joK9gaLppb41\",\"type\":\"label\",\"name\":\"visited\",\"value\":\"true\"}",
                        "isError": false
                    }
                },
                {"type": "text", "content": "Done. [[joK9gaLppb41]] now has the label **visited**."}
            ],
            "createdAt": "2026-12-26T11:11:31.325Z",
            "usage": {
                "promptTokens": 2000,
                "completionTokens": 100,
                "totalTokens": 2100,
                "cost": 0.0075,
                "model": "Claude Sonnet 5",
                "provider": "anthropic"
            }
        }
    ],
    "selectedModel": "claude-sonnet-5",
    "selectedProvider": "anthropic",
    "selectedProviderId": "anthropic_1",
    "enableWebSearch": true,
    "enableNoteTools": true,
    "permissionMode": "ask_before_changes",
    "enableExtendedThinking": false
}</code></pre>
</details>

Trilium writes this JSON in one line without white space. The line breaks on this page are only for reading.

## The content

A _provider_ is the service or the program that runs the model. The content is an object with these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | Number | The version of the format. It is always `1`. |
| `messages` | Array | The conversation: see [Messages](#messages) |
| `selectedModel` | String | The ID of the chosen model, as the provider calls it |
| `selectedProvider` | String | The kind of the provider, such as `anthropic`, `openai`, `google` or `ollama` |
| `selectedProviderId` | String | The `id` of the provider in the option [`llmProviders`](../Option%20reference.md?bookmark=ai-providers) |
| `enableWebSearch` | Boolean | Whether the model can search the web |
| `enableNoteTools` | Boolean | Whether the model can read and change notes with the [tools of Trilium](#tools-of-trilium) |
| `permissionMode` | String | Which tool calls need the approval of the user. `always_ask`: all calls that read or change notes. `ask_before_changes`: the calls that change something. `dont_ask`: none. A web search never needs it, nor does a call that only reads what comes with Trilium, such as the help. |
| `allowedTools` | Array of strings | The names of the tools whose calls the user allowed for the whole chat |
| `enableExtendedThinking` | Boolean | Whether the model reasons before it answers |
| `reasoningEffort` | String | How much the model reasons: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` |

*   **The conversation is only in `messages`.** The other fields are settings for the next question. A program that exports a chat doesn't need them.
*   Every setting can be missing. A reader ignores a setting that has another type or an unknown value. Without `permissionMode`, the [option](../Option%20reference.md?bookmark=ai-and-transcription) `llmPermissionMode` applies, and without `reasoningEffort` the default level of the model.
*   A new chat has empty content, or `{"version":1,"messages":[]}`. A reader treats `{}` in the same way.
*   When the user continues or changes a chat, Trilium writes the content again. It drops all top-level fields that aren't in this table, but keeps unknown fields inside a message.
*   If the content isn't valid JSON, Trilium shows an empty chat, and the next question of the user replaces the content.

## Messages

`messages` has an object for each message, in the order of the conversation. On this page, a message of the user is a _question_, and a message of the model is an _answer_:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `id` | String | Always | 16 random letters and digits, unique in the chat. A [quote](#quotes) names the message by this ID, so the ID must not have other characters. |
| `role` | String | Always | `user` for a question, `assistant` for an answer. Trilium writes no other role, but it shows a message with another one, such as `system`. |
| `content` | String or array | Always | The text, or an array of [blocks](#blocks) |
| `createdAt` | String | Always | When the user sent the question, or when the answer was complete. The time is UTC, in the form `2026-12-26T11:11:27.161Z`. |
| `type` | String | For an error | `error`: the request [failed](#errors). For all other messages, the field is missing or `message`. |
| `errorDetails` | Object | For some errors | What the provider said about the [error](#errors) |
| `citations` | Array | After some web searches | The [web pages](#web-searches) that the search found |
| `usage` | Object | For most answers | The [size and the cost](#usage) of the answer |
| `highlights` | Array | When the user highlighted text | The [highlighted parts](#highlights) of the text |

Whether `content` is a string or an array depends on the message:

| Message | `content` |
| --- | --- |
| A question | A string with Markdown |
| A question with files | An array: a `text` block, if the user wrote something, and then a block for each file |
| An answer | An array: the blocks in the order in which the model produced them |
| An error | A string: the text of the error, without formatting |

A reader must accept both forms in every message. The Markdown is the same as in a [Markdown note](Code%20notes.md?bookmark=markdown-notes).

*   Questions and answers don't always alternate. The user can delete any message, so a chat can start with an answer, or have two questions in a row.
*   When the user asks for a new answer to the same question, it replaces the earlier one. The chat doesn't show that there was another answer.
*   If the user stopped an answer, the message has the part that had already arrived, and no `usage`.
*   Trilium saves a question together with its answer. While the model is still working, the question isn't in the database.

### Blocks

| `type` | Used in | Other fields | Meaning |
| --- | --- | --- | --- |
| `text` | Questions and answers | `content`: string | Markdown |
| `thinking` | Answers | `content`: string | The reasoning of the model, as Markdown. It isn't a part of the answer. |
| `tool_call` | Answers | `toolCall`: object | The use of a [tool](#tool-calls) |
| `image`, `file`, `text_file` | Questions | `attachmentId`, `mime`, `title` and `url`: strings | An [attached file](#attached-files) |

An answer can have several blocks of the same type. Each `text` block is separate Markdown, so a reader that joins them puts an empty line in between.

> [!IMPORTANT]
> Trilium shows only the messages before the first one that breaks one of these rules, and doesn't change the content:
> 
> *   Every message has a `content`.
> *   Every `text` and `thinking` block has a `content`, every `tool_call` block a `toolCall`, and every `toolCall` a `toolName` and an `input`. A block whose type isn't in this table has a `content` too, because Trilium shows it like a `text` block.
> *   When [`usage`](#usage) has a `cost`, it is a number.

A reader skips a block of an unknown type. A program that [changes the chat](#writing-a-chat) keeps it.

### Tool calls

A model can use tools to work with the notes of the user, or to [search the web](#web-searches). Each use is a block with a `toolCall`:

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | String | The ID of this call, from the provider. A writer can use any text that no other call of the chat has. |
| `toolName` | String | The name of the tool, such as `search_notes`, `get_note`, `create_note`, `set_attribute` or `web_search` |
| `input` | Object | The arguments, which [depend on the tool](#tools-of-trilium). In rare cases, it is a string: the text that the model wrote, because it wasn't valid JSON. |
| `result` | String | What the tool returned. It is usually JSON, written as a string. |
| `isError` | Boolean | `true` when the call didn't succeed |
| `approval` | String | `declined` when the user didn't allow the call. In all other cases, the field is missing. |

The last three fields show how the call ended:

| What happened | `result` | `isError` | `approval` |
| --- | --- | --- | --- |
| The tool worked. | The result, such as `{"success":true}` | `false` | Missing |
| The tool failed. | An object with the error, such as `{"error":"Note not found"}` | `true` | Missing |
| The user didn't allow the call. | Usually `{"error":"The user declined this tool call."}`. A program such as Claude Code can give other text. | `true` | `declined` |
| There is no result, because the user stopped the answer, the model called a tool that doesn't exist or gave wrong arguments, or the web search of the provider failed. | `[Stopped]` | `true` | Missing |

*   The tools differ between the versions of Trilium, and a provider can have tools of its own. A reader shows the name, the input and the result of an unknown tool.
*   A chat only records what a tool did. The label, the note or the text that the tool changed is in the database like every other change, and the user might have changed it again since then.
*   A `result` can have the text of other notes. It stays in the chat when the user deletes these notes.
*   A writer gives every call a `result`. It is always a string, even when it is a list or an object in JSON. Without a `result`, Trilium shows the call as if it were still running. When it isn't a string, Trilium can hide the message and all later ones.

### Tools of Trilium

These are the main tools that read notes, and the ones that change notes. Other tools of Trilium work with reminders, attachments, icons and the help. The calls `web_search` and `read_web_page` are in [Web searches](#web-searches). Fields such as `noteId`, `type`, `mime` and `branchId` have the same meaning as the [columns](../Tables.md) with these names.

| Tool | `input` | `result` |
| --- | --- | --- |
| `search_notes` | `query`; optional: `limit`, `ancestorNoteId`, `fastSearch`, `includeArchivedNotes` | `totalResults`, and `results` with an object for each note: `noteId`, `title`, `type`, `parentTitle`, `contentPreview` |
| `get_note` | `noteId` | `noteId`, `title`, `type`, `mime`, `dateCreated`, `dateModified`, `parentNoteIds`, `contentPreview`, and `childNotes`, `attributes` and `attachments`, which are objects with `totalCount` and `results` |
| `get_note_content` | `noteId` | `noteId`, `content` |
| `create_note` | `parentNoteId`, `title`, `type`, `content`; optional: `mime` | `noteId` of the new note, `title`, `type`, `content` |
| `set_note_content` | `noteId`, `content`; optional: `type`, `mime` | `noteId`, `title`, `content`, and `type` and `mime` if they changed |
| `append_to_note` | `noteId`, `content` with the added text | `noteId`, `title`, `content` with the whole text |
| `edit_note_content` | `noteId`, and `edits` with objects that have `oldText` and `newText` | `noteId`, `title`, `content` |
| `edit_note_data`, for spreadsheets | `noteId`, `expectedBlobId`, and `operations` with the new values of cells | `noteId`, `blobId`, `results` |
| `rename_note` | `noteId`, `newTitle` | `noteId`, `title`, `oldTitle` |
| `move_note` | `noteId`, `newParentNoteId` | `noteId`, `title`, `newParentNoteId`, `newParentTitle`, `oldParentNoteId` |
| `clone_note` | `noteId`, `parentNoteId`; optional: `prefix` | `noteId`, `title`, `parentNoteId`, `parentTitle`, `branchId` |
| `delete_note` | `noteId` | `noteId`, `deletedTitle` |
| `set_attribute` | `noteId`, `type`, `name`; optional: `value`, `isInheritable`, `mode`, `attributeId` | `noteId`, `type`, `name`, `value`, and `previousValue` if there was another value |
| `delete_attribute` | `noteId`, `attributeId` | `attributeId`, `type`, `name`, `value` |

*   After a change, the `result` also has `"success":true`, except for `edit_note_data`. When a call failed, it has an `error` in English instead of these fields.
*   For a text note, `content` and `contentPreview` are Markdown, although the note itself has HTML.
*   The `name` in the `result` of `set_attribute` is the one in the database. It has the prefix `disabled:` when Trilium [turned off](../Attributes.md?bookmark=disabled-attributes) the new attribute, for example because it runs code.
*   A tool of Trilium whose name starts with `get_`, `search_`, `read_` or `load_` only reads. All other ones, except `web_search`, change something.
*   Chats from earlier versions can lack some of these fields.
*   When the `provider` in [`usage`](#usage) ends with `-agent`, another program ran the model. The `result` can then be any text, even for these tools.
*   A writer that converts chats from another application can keep the names of the tools there. Trilium shows an unknown name as it is, and the user can look at the `input` and the `result`. A writer should use a name from this table only with the fields from this table, because Trilium takes the details that it shows from these fields.

### Attached files

The files of a question are [attachments](../Content%20storage.md?bookmark=attachments) of the chat note. The content has a block for each one:

```json
{
    "id": "ncNvgRMUNxGcprFF",
    "role": "user",
    "content": [
        {"type": "text", "content": "Which hotel is cheaper?"},
        {
            "type": "image",
            "attachmentId": "vkNLSpHRAqrl",
            "mime": "image/png",
            "title": "map.png",
            "url": "api/attachments/vkNLSpHRAqrl/image/map.png"
        },
        {
            "type": "file",
            "attachmentId": "6c9sMUkUvUfm",
            "mime": "application/pdf",
            "title": "hotels.pdf",
            "url": "#root/kXxwaiAwTylS?viewMode=attachments&attachmentId=6c9sMUkUvUfm"
        },
        {
            "type": "text_file",
            "attachmentId": "D2XkdXFyD603",
            "mime": "text/csv",
            "title": "prices.csv",
            "url": "#root/kXxwaiAwTylS?viewMode=attachments&attachmentId=D2XkdXFyD603"
        }
    ],
    "createdAt": "2026-12-26T11:29:44.273Z"
}
```

| Block | Files | `role` of the attachment | `url` |
| --- | --- | --- | --- |
| `image` | PNG, JPEG, GIF, WebP and SVG | `image` | `api/attachments/<attachmentId>/image/<name>`, the [address of an image](Links%20and%20embeds.md?bookmark=images) |
| `file` | PDF | `file` | `#root/<noteId>?viewMode=attachments&attachmentId=<attachmentId>`, a [link to an attachment](Links%20and%20embeds.md?bookmark=links-to-attachments) of the chat note |
| `text_file` | Text of any kind, such as CSV, JSON or source code | `file` | The same as for `file` |

There is no block for other files, such as a Word document. A writer must not use `file` for them, because the user then can't continue the chat with some models, such as those of Anthropic and OpenAI.

*   `title` and `mime` are the name and the MIME type of the file that the user chose. The `title` and the `mime` of the attachment can be different, for example because Trilium converted a large picture. Only the `mime` of the attachment describes its content.
*   **In a [revision](../Content%20storage.md?bookmark=attachments-in-revisions)** of a chat, only the ID in the `url` names the attachment of the revision. The `attachmentId` still names the attachment of the note. The same is true for a chat that the user restored from a revision.
*   **In a duplicate** that Trilium made of a chat, both IDs name the attachments of the original chat.
*   Trilium never removes the attachments of a chat, even when the user deletes the message with the file.

A reader therefore takes the ID from the `url`, and looks for the attachment by this ID alone, whatever its `ownerId` is. If there is no such attachment, the reader shows the `title`. A writer always puts the same ID into both fields. When a block has no `attachmentId`, for example because its `url` is a `data:` address, the user sees the file, but the model doesn't get it with the next question.

### Quotes

The user can quote a message in a later question. The quote is a Markdown quote, and its last line names the message:

```json
{
    "id": "BWPrt1PoPpwnm5ki",
    "role": "user",
    "content": "> 95 euros a night  \n> (Quoted from <<mid:eeRfeB4EOlObY8jm>>)\n\nWith breakfast?",
    "createdAt": "2026-12-26T11:29:53.838Z"
}
```

This line consists of `> (`, the words `Quoted from` in the language of the interface, a space, `<<mid:`, the `id` of the quoted message, and `>>)`. A reader turns the line into a link to that message, or leaves it out. The message can be missing, because the user can delete it.

### Highlights

The user can highlight a part of a message. This changes nothing in the text, and adds an entry to `highlights`. Here, the end of the answer is highlighted:

```json
{
    "id": "eeRfeB4EOlObY8jm",
    "role": "assistant",
    "content": [
        {"type": "thinking", "content": "The prices are in the CSV file."},
        {"type": "text", "content": "The hotel in **Via Cavour** is cheaper, at 95 euros a night."}
    ],
    "createdAt": "2026-12-26T11:29:44.407Z",
    "highlights": [
        {
            "id": "go4ToXV3akELtgMd",
            "start": 39,
            "end": 55,
            "quotedText": "95 euros a night",
            "prefix": "a Cavour is cheaper, at ",
            "suffix": "."
        }
    ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | String | 16 random letters and digits |
| `quotedText` | String | The highlighted text, as the user saw it, without the Markdown |
| `prefix`, `suffix` | String | Up to 24 characters before and after the highlighted text |
| `start`, `end` | Number | The position of the first character, counted from 0, and the position after the last one |

*   Positions count the UTF-16 code units of the text that the user sees. This is the text of all `text` blocks together, without code, formulas and diagrams. Paragraphs, list items and blocks follow each other directly, without a space or a line break. Only in a table do the line breaks count. A link such as `[[joK9gaLppb41]]` counts as the title of the note.
*   When the text between `start` and `end` isn't `quotedText`, Trilium looks for `quotedText` in the whole message. If the message has this text several times, Trilium uses the occurrence whose surroundings are most like `prefix` and `suffix`. A highlight whose text is missing has no effect.
*   For a reader, `quotedText`, `prefix` and `suffix` are enough. A writer that can't compute the positions leaves out `start` and `end`.

### Usage

| Field of `usage` | Type | Meaning |
| --- | --- | --- |
| `promptTokens`, `completionTokens`, `totalTokens` | Number | How many tokens the model read, how many it wrote, and the sum of both. An answer with tool calls takes several requests, and all of them count. |
| `cost` | Number | The estimated cost in US dollars |
| `model` | String | The name of the model that answered. It is the name that the user sees, and not the ID in `selectedModel`. If Trilium knows no name for the model, it is the ID. |
| `provider` | String | The kind of the provider, as in `selectedProvider` |

Each of these fields can be missing, because some providers don't give the numbers.

### Web searches

For this answer, the model searched the web, and the message has the page that the search found:

```json
{
    "id": "Oz313h8fAtz9uVRH",
    "role": "assistant",
    "content": [
        {
            "type": "tool_call",
            "toolCall": {
                "id": "srvtoolu_01",
                "toolName": "web_search",
                "input": {"query": "Colosseum opening hours"},
                "result": "[{\"url\":\"https://example.org/rome/colosseum\",\"title\":\"Colosseum: opening hours\",\"pageAge\":null,\"encryptedContent\":\"RW5jcnlwdGVk\",\"type\":\"web_search_result\"}]",
                "isError": false
            }
        },
        {"type": "text", "content": "The Colosseum opens at **8:30**."}
    ],
    "createdAt": "2026-12-26T14:07:42.583Z",
    "citations": [
        {"url": "https://example.org/rome/colosseum", "title": "Colosseum: opening hours"}
    ],
    "usage": {
        "promptTokens": 1000,
        "completionTokens": 50,
        "totalTokens": 1050,
        "cost": 0.00375,
        "model": "Claude Sonnet 5",
        "provider": "anthropic"
    }
}
```

The pages are in the `result` of the call, in the `citations` of the message, or in both. What Trilium writes depends on who ran the search. A reader can tell the forms apart by the `result` itself:

| Search by | `result` of the call `web_search` | `citations` |
| --- | --- | --- |
| Anthropic | A JSON array with an object for each page, as in the example | All pages that the search found |
| OpenAI | A JSON object with the pages in `sources`. Its `action` has the `query` or a list of `queries`, because the `input` is `{}`. | All pages that the search found, often without a `title` |
| Google | There is no call. | The pages on which the answer is based |
| DeepSeek, or a search provider that the user set up | A JSON object with the pages in `sources`. For a search provider, `searchProvider` has its `type` and `name`. | Missing |
| A program that runs the model, such as Claude Code or Codex | Text. It can have a line with `Links:`, a space and a JSON array of the pages. | From Codex, the pages that the answer cites. Otherwise missing. |

*   Every page has a `url`, and usually a `title`. The other fields are only for the model: `snippet` is an excerpt of the page, and `encryptedContent` a long text that only the provider can read.
*   `citations` has each address once. These pages belong to the whole answer, and not to a place in its text. An entry can also have `citedText`, the passage of the page that the model used. Trilium reads this field, but doesn't write it.
*   A model can also read a page. This call has the name `read_web_page` and the address in `input.url`. Its `result` is the page as Markdown, not as JSON.

A reader that lists the web pages of an answer takes them from both places. A writer doesn't need a call for `citations`: Trilium lists these pages below the answer, with or without a search. If the writer adds the search too, a `result` with these two fields is enough: `[{"url":"https://example.org/rome/colosseum","title":"Colosseum: opening hours"}]`.

### Errors

A request can fail, for example because the provider can't be reached. Trilium then drops the part of the answer that had already arrived, and adds a message with the error. When the provider itself reports an error in the middle of an answer, Trilium might instead keep the part that had arrived, without a message about the error and usually without `usage`. This is a message with an error:

```json
{
    "id": "r63OoFTwiwuL0nFP",
    "role": "assistant",
    "content": "The request was too long.",
    "createdAt": "2026-12-26T11:29:58.550Z",
    "type": "error",
    "errorDetails": {
        "statusCode": 400,
        "url": "https://api.example.com/v1/messages",
        "responseBody": "{\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"The request was too long.\"}}"
    }
}
```

| Field of `errorDetails` | Type | Meaning |
| --- | --- | --- |
| `statusCode` | Number | The HTTP status of the response |
| `url` | String | The address of the request |
| `responseBody` | String | The response of the provider. Trilium cuts it after 500 characters, and then adds `…`. |

`errorDetails` is missing when there was no response at all, and when Trilium repeated the request without success, as it does for the statuses 408, 409, 429, and 500 or higher. Each of its fields can be missing too. When the user repeats the request, Trilium removes the message with the error.

## Links to notes

| Place | Form | Derived attribute |
| --- | --- | --- |
| A `text` block of an answer | `[[<noteId>]]`: a [reference link](Links%20and%20embeds.md?bookmark=reference-links) | `~internalLink` |
| The `input` of a tool call | The values of `noteId` and `parentNoteId` | `~internalLink` |
| A question | A Markdown link to the path of the note, such as `#root/GZ2ZK0kagyru/74tS0zk1lhki`: an [internal link](Links%20and%20embeds.md?bookmark=internal-links), whose last ID is the target. Its text is the title that the note had. | None |

*   The [derived attributes](Links%20and%20embeds.md?bookmark=derived-attributes) are relations of the chat note. For a link in an answer, Trilium creates one only when an ID alone is between the brackets, without a path and without parameters.
*   Answers can also link to pages of the in-app help, whose IDs start with `_help`. These notes [aren't in the database](../Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database).
*   A model can write an ID that doesn't exist. A reader then shows the text as it is.

## Outside the content

| What | Where it is |
| --- | --- |
| The title | The `title` of the note. A new chat has a default title, such as `Chat: 2026-12-26 13:11:03.170+0200` or `New note`. After the first answer, Trilium replaces it with a title from the model. |
| The files | [Attachments](#attached-files) of the note |
| The parent of the chat | A chat from the sidebar is in a note for the month, under the [built-in note](../Built-in%20notes.md?bookmark=unsaved-searches-and-chats) `_llmChat`, until the user saves it. All other chats are anywhere in the tree. |
| Whether the user can continue the chat | The [flag](../Attributes.md?bookmark=values) `#readOnly` prevents it. |
| The icon | The label `iconClass` with `bx bx-message-square-dots`, which only a chat from the sidebar gets |
| Answers that the user saved as notes | [Text notes](Text%20notes.md), usually children of the chat |

The instructions that Trilium gives to the model, and the information about the note that the user had open, aren't in the database.

## Writing a chat

1.  [Add a note](../Notes%20and%20branches.md?bookmark=adding-a-note) of the type `llmChat`, with the MIME type `application/json`.
2.  Write `version` and `messages` into its content. Every message needs its `id`, `role`, `content` and `createdAt`. Without a valid `createdAt`, Trilium can't show the time.
3.  Write `enableWebSearch`, `enableNoteTools` and `enableExtendedThinking`, usually all as `false`, and leave out the other settings. When one of these three is missing, the chat takes its value from the chat that the same tab showed before. Without a `selectedModel`, it also uses the model of that chat. With a `selectedModel` that isn't set up in this document, the user must first choose another one.
4.  Store the files as [attachments](../Content%20storage.md?bookmark=adding-an-attachment) of the note.
5.  Add the [derived attributes](Links%20and%20embeds.md?bookmark=what-a-writer-does) of the [links](#links-to-notes).

No label is required, and no option. In a new document, the option [`aiEnabled`](../Option%20reference.md?bookmark=ai-and-transcription) is `false`, but this only means that Trilium doesn't offer new chats and its other AI features. It still shows an existing chat completely. Below the chat, the user sees a message that no AI provider is set up, and a button for adding one. With a provider, they can continue the chat, even while the option is `false`. Don't change this option, because the user decides whether to use AI features.

When the user continues a chat, the model gets the text and the files of the earlier messages, but no thoughts, no tool calls and no `citations`. What it must know belongs in a `text` block.

When you change a chat, keep the `id` of every message, and all unknown fields and blocks. When you remove a message with files, also delete their attachments, because Trilium doesn't do this itself.

## Older forms

| Form | How to read it |
| --- | --- |
| A message with the role `assistant` and the `type` `thinking` | The thoughts of the model before the next answer. `content` is a string. The versions 0.103 to 0.106 wrote such a message instead of a `thinking` block. |
| `content` of an answer as a string | The answer, as Markdown |
| A tool call without `isError` | The call failed if its `result` is a JSON object with the field `error`. |
| A tool call with the name `update_note_content` | The version 0.103 used this name for [`set_note_content`](#tools-of-trilium). |
| A note of the type `file` with a chat as its content | It is a chat. An earlier version of Trilium [didn't know the type](../Note%20types.md?bookmark=older-forms) `llmChat` and changed it to `file`, but not the content. |

### The earlier AI chat

The versions 0.94 to 0.101 had another AI chat, with a format of its own. Trilium doesn't read it anymore, and shows these notes as JSON. They are notes of the type `code` with the MIME type `application/json`. In a revision, the type can still be `aiChat`.

Most of these notes have no label, so a reader recognizes them by the content: an object with `messages`, but without `version`. The other ones have the label `triliumChat`, and are under a text note with the label `triliumChatRoot`. The JSON is usually indented by two spaces, and has these fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `messages` | Array | The conversation, in its order |
| `messages[].role` | String | `user` or `assistant`, and rarely `system`, or `tool` for the result of a tool |
| `messages[].content` | String | A question as plain text, or an answer as Markdown |
| `messages[].timestamp` | String | When the answer arrived, such as `2025-06-20T09:41:12.345Z`. Questions don't have it. |
| `messages[].mentions` | Array | The notes that the user mentioned in a question: objects with `noteId`, `title` and `notePath` |
| `messages[].tool_calls` | Array | The tools that the model asked for: objects with an `id` and a `function`, which has a `name` and `arguments` |
| `noteId` or `chatNoteId` | String | The ID of the chat note itself |
| `sources`, `metadata.sources` | Array | The notes that Trilium gave to the model: objects with `noteId` and `title`, which can also have `similarity` and `content` |
| `toolSteps` | Array | The steps of the tools that the interface showed: objects with `type`, `name` and `content`, which can be HTML |
| `metadata` | Object | `model`, `provider`, `temperature` and other settings, and `lastUpdated` with the time of the last change |
| `metadata.toolExecutions` | Array | The tools that the model used: objects with `id`, `name`, `arguments`, `result`, `error` and `timestamp` |
| `createdAt`, `updatedAt` | String | When the chat was created and changed |

Only `messages` is always present. A program that converts such a chat to the current format needs the `role` and the `content` of each message, and uses the `timestamp` or the dates of the note for `createdAt`.