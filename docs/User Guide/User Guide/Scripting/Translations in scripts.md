# Translations in scripts
A script can show its text in the language in which Trilium is displayed. The translations are in JSON files, one for each language, and `api.useCustomTranslations()` returns a function that reads them. This works in frontend scripts, including JSX, and in backend scripts.

To let the users of a script change and translate its text without opening the code, use [labels](#translations-in-labels) instead.

## Adding translations to a script

1.  On your computer, create a JSON file for each language. All files have the same keys, such as `greet` in the English file `translation.json`:
    
    ```json
    {
        "greet": "Hello, {{name}}!"
    }
    ```
    
    In the German file `translation-de.json`, only the value is different:
    
    ```json
    {
        "greet": "Hallo, {{name}}!"
    }
    ```
2.  Upload the files as <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Attachments.md">Attachments</a> of the script note.
3.  Name the files in the script, and get each translation with `t()`:
    
    ```javascript
    const t = api.useCustomTranslations({
        en: "translation.json",
        de: "translation-de.json"
    }, "en");
    
    api.showMessage(t("greet", { name: "Ada" }));
    ```

If Trilium is displayed in German, the script shows _Hallo, Ada!_. The `"en"` at the end is the fallback language, so the script shows _Hello, Ada!_ in all other languages.

In JSX, import the function first:

```jsx
import { useCustomTranslations } from "trilium:api";

const t = useCustomTranslations({
    en: "translation.json",
    de: "translation-de.json"
}, "en");

export default function Greeting() {
    return <p>{t("greet", { name: "Ada" })}</p>;
}
```

## Where to keep the translations

For each language, the list has one of these values:

| Value | Where the translations are |
| --- | --- |
| `"translation-de.json"` | In the attachment of the script note with this title |
| `"rel:germanTranslation"` | In the <a class="reference-link" href="../Note%20Types/Code.md">Code</a> note of the type _JSON_ that the relation `~germanTranslation` of the script note points to |
| `{ greet: "Hallo" }` | In the script itself |

*   Use attachments for a script that you give to others, because they are always exported together with the script note. To change a translation, edit the file on your computer and select _Upload new revision..._ in the menu of the attachment.
*   Use a JSON note while you are still writing the translations, because you can edit it in Trilium. Several scripts can use the same note. Place it below the script note, so that it is exported together with the script.

> [!IMPORTANT]
> Trilium sends the files to a frontend script together with its code. For this reason, the list must be in the note that calls the function, with the complete name of each file. Trilium does not find a name that the script puts together, such as `"translation-" + language + ".json"`. The files of a script can have 2 MB together.

## Writing the translations

A file can group its keys, and a translation can depend on a number:

```json
{
    "dialog": {
        "title": "Settings"
    },
    "items_one": "{{count}} item",
    "items_other": "{{count}} items"
}
```

| Code | Result |
| --- | --- |
| `t("dialog.title")` | _Settings_ |
| `t("items", { count: 1 })` | _1 item_ |
| `t("items", { count: 5 })` | _5 items_ |

*   A placeholder, such as `{{name}}`, gets its value from the second argument of `t()`.
*   `count` selects the plural form by the rules of the language. English has the forms `_one` and `_other`. Other languages have more of them, such as `_few` in Romanian. For more information, see [Plurals](https://www.i18next.com/translation-function/plurals) in the documentation of i18next, the library that Trilium uses for translations.
*   A translation that is missing in a language comes from the fallback language. If it is missing there too, `t()` returns the key.

> [!WARNING]
> `t()` inserts the values of placeholders unchanged. Do not show the result with `$element.html()`, because a value, such as the title of a note, can contain HTML that runs code. Use `$element.text()` instead.

## Languages

For each key, the script tries the language in which Trilium is displayed, then the same language without its region, and then the fallback language. For example, one file for `pt` is enough for users in Portugal and in Brazil.

The code of a language usually has two letters, such as `de` for German. For these languages, the script tries several codes in this order:

| Language | Codes |
| --- | --- |
| English (United Kingdom) | `en-GB`, `en` |
| Portuguese (Portugal) | `pt-PT`, `pt` |
| Portuguese (Brazil) | `pt-BR`, `pt` |
| Chinese (simplified) | `zh-CN`, `zh-Hans`, `zh` |
| Chinese (traditional) | `zh-TW`, `zh-Hant`, `zh` |

If the file of a language is missing or damaged, the script continues with the next language and writes the reason to its [log](Logging.md). The file of the fallback language is required: without it, the script fails with an error that names the file.

To test a translation, select the language in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Language & Region_ and restart Trilium.

## Elements in a translation

In JSX, `Trans` shows a translation that contains an element, such as a key or a link. The translation decides where the element is in the sentence:

```jsx
import { useCustomTranslations } from "trilium:api";
import { Trans } from "trilium:preact";

const t = useCustomTranslations({
    en: { hint: "Press <Key>Esc</Key> to close." },
    de: { hint: "Zum Schließen <Key>Esc</Key> drücken." }
}, "en");

export default function Hint() {
    return (
        <p>
            <Trans t={t} i18nKey="hint" components={{ Key: <kbd /> }} />
        </p>
    );
}
```

`components` has an element for each tag in the translation. Start the name of a tag with a capital letter, because some names in lower case, such as `link`, do not work. To fill placeholders, add `values`, such as `values={{ name: "Ada" }}`.

## Trilium's own strings

`api.getAppTranslation()` returns one of Trilium's own strings, so a script doesn't have to translate common words itself:

```javascript
const label = api.getAppTranslation("common.save", { defaultValue: "Save" });
```

The keys can change with each version of Trilium. For this reason, always give a `defaultValue`, and prefer the strings in `common`, which are the least likely to change: `save`, `cancel`, `close`, `fullscreen`, `exit_fullscreen`, `open_in_new_tab` and `more_actions`. The other keys are in [the English strings of the app](https://github.com/TriliumNext/Trilium/blob/main/apps/client/src/translations/en/translation.json).

Backend scripts have other strings, such as `weekdays.monday`. Their keys are in [the English strings of the server](https://github.com/TriliumNext/Trilium/blob/main/apps/server/src/assets/translations/en/server.json).

## The current language

`api.getCurrentLanguage()` returns the code of the language in which Trilium is displayed, such as `de` or `pt-BR`. With this code, a script can show a date in the same language as its text:

```javascript
const today = new Date();
const text = today.toLocaleDateString(api.getCurrentLanguage(), {
    weekday: "long",
    month: "long",
    day: "numeric"
});

api.showMessage(text);
```

## Translations in labels

The text of a script can also be in [labels](../Advanced%20Usage/Attributes/Labels.md) of the script note. Users can then change and translate it like any other label. Add each label together with its translations:

```
#greeting="Hello" #greeting=<ro>"Salut"
```

For the other way of adding translations and for the codes of the languages, see _Translations_ in <a class="reference-link" href="../Advanced%20Usage/Attributes/Labels.md">Labels</a>. The codes differ from those of the files in two ways: the general codes for Chinese, `zh`, `zh-Hans` and `zh-Hant`, do not work in labels, and `pt-PT` is the same as `pt`, which users in Brazil also get if there is no translation for `pt-BR`.

`getLabelValue()` then returns the text in the right language. For example, this frontend script shows _Salut_ if Trilium is displayed in Romanian, and _Hello_ if it is displayed in any other language:

```javascript
api.showMessage(api.currentNote.getLabelValue("greeting"));
```

A backend script can read and change the label in these ways:

| Purpose | Code |
| --- | --- |
| Get the text in the language of Trilium | `note.getLabelValue("greeting")` |
| Get the default | `note.getLabel("greeting")?.value` |
| Change the default, but not its translations | `note.setLabel("greeting", "Hi")` |
| Add or change the Romanian translation | `note.setLabel("locale:ro:greeting", "Salut")` |

The first two also work in a frontend script. To change a label there, use `api.setLabel(noteId, name, value)` with the same names.

> [!IMPORTANT]
> Translate only the text that the user reads. If a script compares, sorts or saves the value of a label, use `getLabel()` to read it. Otherwise, the script works differently in each language.

## Limitations

*   On a [shared page](../Advanced%20Usage/Sharing.md) and in an exported website, a render note uses the language in which Trilium is displayed, not the language of the visitor. If the fallback language is in a JSON note, share or export this note too. Otherwise, the page shows an error.
*   The [bulk action](../Advanced%20Usage/Bulk%20Actions.md) _Execute script_ looks for the files on each note that it changes. Write the translations in the script instead, such as `{ en: { greet: "Hello" } }`.