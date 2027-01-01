# Script API
For [script code notes](../Scripting.md), Trilium offers an API that gives them access to various features of the application.

There are two APIs:

*   One for the front-end scripts: <a class="reference-link" href="Script%20API/Frontend%20API.md">Frontend API</a>
*   One for the back-end scripts: <a class="reference-link" href="Script%20API/Backend%20API.md">Backend API</a>

In both cases, the API resides in a global variable, `api`, that can be used anywhere in the script.

For example, to display a message to the user the following front-end script can be used:

```
api.showMessage("Hello world.");
```

To show such a message in the language of the user, see <a class="reference-link" href="Translations%20in%20scripts.md">Translations in scripts</a>.

> [!NOTE]
> **Note**  
> The Script API is currently experimental and may undergo changes in future updates.