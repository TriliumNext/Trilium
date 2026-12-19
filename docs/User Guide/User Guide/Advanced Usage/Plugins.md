# Plugins
A plugin is a package of code written by a third party that extends Trilium. At the moment a plugin can add new note types, each with its own editor or viewer.

> [!IMPORTANT]
> Plugins are experimental and disabled by default.
> 
> *   **The plugin API is unstable.** It can change in any release without notice, so a plugin written for one version of Trilium might stop working in the next.
> *   **Plugins run isolated from your notes**, but the isolation is new. See [Security](#security) before enabling them.

## Enabling plugins

In the desktop application, go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Security_, turn on _Plugins_, confirm the dialog and restart Trilium. The setting is stored outside the database, in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>, so that a script or a note cannot enable plugins by itself.

In the version of Trilium that runs entirely in the browser, and in the mobile application, the same switch is in Options → _Security_, from the tab that owns the database (usually the first Trilium tab you opened). Confirm the browser's dialog and reload the page. Plugins that come with files of their own, such as the editor of the draw.io plugin, cannot use them there yet.

On a server, plugins are enabled through the configuration of the instance:

1.  Open the `config.ini` file in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>.
2.  In the `[Security]` section, set `pluginsEnabled=true`. Add the section if the file does not have it.
3.  Restart Trilium.

Alternatively, set the `TRILIUM_SECURITY_PLUGINS_ENABLED` environment variable to `true`. See <a class="reference-link" href="Configuration%20(config.ini%20or%20environment%20variables).md">Configuration (config.ini or environment variables)</a> for how the two interact.

The desktop application reads `config.ini` too, but once the switch in the security settings has been used, the switch takes precedence.

### What a disabled instance does

While plugins are disabled:

*   No plugin runs, including the ones that are already installed.
*   No plugin can be installed, disabled or removed.
*   The note types of plugins are not offered when creating a note.
*   A note that belongs to a plugin keeps its content, but Trilium shows a message that it cannot be displayed.

Installed plugins are stored in the database and are synchronized with it. A plugin installed on one device is therefore present on every synchronized device, but it only runs on the devices where plugins are enabled.

## Managing plugins

Plugins are managed from <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Plugins_, which lists the installed plugins with their version and note types.

*   To install a plugin, press _Install plugin..._ and choose its `.triliumplugin` file. Before anything is installed, Trilium shows what the plugin declares: whether it needs internet access or works offline, its note types (with the file extensions they import and export), the other permissions it asks for and the additional files it uses. Press _Install_ to confirm. If the plugin is already installed, Trilium warns that the installed version is replaced and the button reads _Replace_.
*   To disable a plugin without removing it, turn off its switch. Nothing of a disabled plugin runs, and its notes show that they cannot be displayed until it is enabled again. A disabled plugin stays disabled when it is updated.
*   To remove a plugin, press its <span class="tn-icon bx bx-trash"></span> button. Its notes are kept, and can be displayed again once the plugin is installed again.

Changes to plugins take effect once the application is reloaded, which the page offers to do. Installing, disabling and removing a plugin are synchronized to the other devices.

A plugin can also be installed by sending its file to the `POST /etapi/plugins` endpoint of the <a class="reference-link" href="ETAPI%20(REST%20API).md">ETAPI (REST API)</a>.

## Importing and exporting

The note type of a plugin can have file extensions of its own (for example `.drawio` for draw.io diagrams). Importing a file with such an extension creates a note of that type instead of a file note, and an exported or downloaded note of that type is saved with that extension.

This needs the plugin to be installed and plugins to be enabled at the time. Without them, such a file is imported as a file note, and is not converted when the plugin is installed later.

## Security

Every plugin runs in a sandbox: an isolated frame that is separate from the rest of the application. A plugin can:

*   read and change the note that it displays (its title and its content), and save a picture of it;
*   read the additional files that come with it, such as the sounds of an instrument;
*   ask to download the additional files that it declares, which Trilium asks you to confirm;
*   keep settings of its own;
*   play sound once you have clicked somewhere in Trilium;
*   save a file to your device (such as an export of a diagram), but only if it declares the `downloads` permission. Trilium saves the file in its place, as a plugin cannot start a download itself.
*   reach servers on the internet, but only if it declares the `network` permission. Such a plugin can send the content of the notes it displays to those servers. Its code still comes only from the plugin file, never from the internet.
*   print pages that it laid out itself (such as the sheets that the print dialog of the draw.io editor makes), through the print dialog of Trilium. Trilium removes from them anything that could run or that would be loaded from a server before printing them.

It cannot read any other note or use the session of the logged-in user, and without the `network` permission it works offline: it reaches no server on the internet. The files that a plugin downloads, such as an editor that it embeds, are isolated in the same way and share its internet access.

Two parts of a plugin receive even less:

*   The part that colors the source of a note in the code editor receives the text to color and nothing else: it does not know which note the text belongs to.
*   The part that prepares a note for printing receives the content of the note and returns a page, from which Trilium removes anything that could run or that would be loaded from a server before printing it.

Neither of them can reach the internet, even for a plugin with the `network` permission.

A plugin that does not provide a note type has nothing to run.

> [!WARNING]
> Because plugins synchronize, enabling plugins on a device runs every plugin that any other synchronized device has installed.

Plugins do not run in <a class="reference-link" href="Safe%20mode.md">Safe mode</a>, which is the way to start Trilium if a plugin prevents the application from working. The plugins are still listed in the _Plugins_ options there, so that the plugin at fault can be disabled or removed.

The sandbox has been tested in Chromium-based browsers only so far, which is one of the reasons plugins remain disabled by default.

## Developing plugins

Plugins are built with the plugin SDK, which is part of the Trilium repository (`packages/plugin-sdk`) and is not published as a separate package yet. Given that the API is unstable, writing plugins meant for other people to use is not recommended at this stage.