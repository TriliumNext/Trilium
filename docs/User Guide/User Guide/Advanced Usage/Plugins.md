# Plugins
A plugin is a package of code written by a third party that extends Trilium. At the moment a plugin can add new note types, each with its own editor or viewer.

> [!IMPORTANT]
> Plugins are experimental and disabled by default.
> 
> *   **The plugin API is unstable.** It can change in any release without notice, so a plugin written for one version of Trilium might stop working in the next.
> *   **Not every plugin is sandboxed.** See [Security](#security) before enabling them.

## Enabling plugins

Plugins are enabled through the configuration of the instance, not from the application:

1.  Open the `config.ini` file in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>.
2.  In the `[Security]` section, set `pluginsEnabled=true`. Add the section if the file does not have it.
3.  Restart Trilium.

Alternatively, set the `TRILIUM_SECURITY_PLUGINS_ENABLED` environment variable to `true`. See <a class="reference-link" href="Configuration%20(config.ini%20or%20environment%20variables).md">Configuration (config.ini or environment variables)</a> for how the two interact.

The setting applies to the server and to the desktop application. Plugins cannot be enabled in the mobile application or in the version of Trilium that runs entirely in the browser.

### What a disabled instance does

While plugins are disabled:

*   No plugin runs, including the ones that are already installed.
*   No plugin can be installed.
*   The note types of plugins are not offered when creating a note.
*   A note that belongs to a plugin keeps its content, but Trilium shows a message that it cannot be displayed.

Installed plugins are stored in the database and are synchronized with it. A plugin installed on one device is therefore present on every synchronized device, but it only runs on the devices where plugins are enabled.

## Installing a plugin

A plugin is distributed as a `.triliumplugin` file. There is no screen to install one from yet; a plugin is installed by sending the file to the `POST /etapi/plugins` endpoint of the <a class="reference-link" href="ETAPI%20(REST%20API).md">ETAPI (REST API)</a>. Installing a plugin that is already installed replaces it.

Reload the application afterwards for the plugin to load.

## Security

A plugin runs in one of two ways, which its author chooses. Trilium does not show yet which way an installed plugin runs, so treat a plugin as unrestricted unless its author states that it is sandboxed.

### Unrestricted plugins

An unrestricted plugin runs inside the application itself, with the same access as a [frontend script](../Scripting/Frontend%20Basics.md). This means that it can:

*   read, change and delete every note, including protected notes while a protected session is open;
*   send data to any server on the internet;
*   act on the server with the permissions of the logged-in user.

The permissions of such a plugin cannot be restricted, so only install plugins whose author you trust.

> [!WARNING]
> Because plugins synchronize, enabling plugins on a device runs every plugin that any other synchronized device has installed.

Plugins do not run in <a class="reference-link" href="Safe%20mode.md">Safe mode</a>, which is the way to start Trilium if a plugin prevents the application from working.

### Sandboxed plugins

A sandboxed plugin runs isolated from the rest of the application. It can:

*   read and change the note that it displays (its title and its content), and save a picture of it;
*   read the additional files that come with it, such as the sounds of an instrument;
*   ask to download the additional files that it declares, which Trilium asks you to confirm;
*   play sound once you have clicked somewhere in Trilium.

It cannot read any other note, use the session of the logged-in user or reach any server on the internet. The files that a plugin downloads, such as an editor that it embeds, are isolated in the same way.

The part of a plugin that colors the source of a note in the code editor is isolated for every plugin, including an unrestricted one. It receives the text to color and nothing else: it does not know which note the text belongs to.

The same applies to the part of a plugin that prepares a note for printing. It receives the content of the note and returns a page, from which Trilium removes anything that could run or that would be loaded from a server before printing it.

The plan is to run every plugin this way. This requires changes to the plugin API, which is one of the reasons it is not stable yet. Until then, plugins remain disabled by default.

## Developing plugins

Plugins are built with the plugin SDK, which is part of the Trilium repository (`packages/plugin-sdk`) and is not published as a separate package yet. Given that the API is unstable and is going to change with the sandbox, writing plugins meant for other people to use is not recommended at this stage.