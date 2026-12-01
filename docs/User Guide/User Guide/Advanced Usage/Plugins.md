# Plugins
A plugin is a package of code written by a third party that extends Trilium. At the moment a plugin can add new note types, each with its own editor or viewer.

> [!IMPORTANT]
> Plugins are experimental and disabled by default.
> 
> *   **The plugin API is unstable.** It can change in any release without notice, so a plugin written for one version of Trilium might stop working in the next.
> *   **Plugins are not sandboxed yet.** See [Security](#security) before enabling them.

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

A plugin currently runs inside the application itself, with the same access as a [frontend script](../Scripting/Frontend%20Basics.md). This means that a plugin can:

*   read, change and delete every note, including protected notes while a protected session is open;
*   send data to any server on the internet;
*   act on the server with the permissions of the logged-in user.

The permissions of a plugin cannot be restricted, so only install plugins whose author you trust.

> [!WARNING]
> Because plugins synchronize, enabling plugins on a device runs every plugin that any other synchronized device has installed.

Plugins do not run in <a class="reference-link" href="Safe%20mode.md">Safe mode</a>, which is the way to start Trilium if a plugin prevents the application from working.

### Planned: sandboxing

The plan is to run each plugin isolated from the rest of the application, so that it only has access to the note it displays and cannot reach the network unless it declares that it needs to. This requires changes to the plugin API, which is one of the reasons it is not stable yet. Until the sandbox is in place, plugins remain disabled by default.

## Developing plugins

Plugins are built with the plugin SDK, which is part of the Trilium repository (`packages/plugin-sdk`) and is not published as a separate package yet. Given that the API is unstable and is going to change with the sandbox, writing plugins meant for other people to use is not recommended at this stage.