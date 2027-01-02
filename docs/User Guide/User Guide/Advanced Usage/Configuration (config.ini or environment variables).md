# Configuration (config.ini or environment variables)
Trilium supports configuration via a file named `config.ini` and environment variables. This document provides a comprehensive reference for all configuration options.

## Location of the configuration file

The configuration file is not located in the same directory as the application. Instead, the `config.ini` is located in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>. As such, the configuration file is only available after starting the application and creating a database.

## Configuration Precedence

Configuration values are loaded in the following order of precedence (highest to lowest):

1.  **Environment variables** (checked first)
2.  **config.ini file values**
3.  **Default values**

## Environment Variable Patterns

Trilium supports multiple environment variable patterns for flexibility. The primary pattern is: `TRILIUM_[SECTION]_[KEY]`

Where:

*   `SECTION` is the INI section name in UPPERCASE
*   `KEY` is the camelCase configuration key converted to UPPERCASE (e.g., `instanceName` → `INSTANCENAME`)

Additionally, shorter aliases are available for common configurations (see Alternative Variables section below).

## Environment Variable Reference

=== "General"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_GENERAL_INSTANCENAME` | string | "" | Instance name for API identification |
    | `TRILIUM_GENERAL_NOAUTHENTICATION` | boolean | false | Disable authentication (server only) |
    | `TRILIUM_GENERAL_NOBACKUP` | boolean | false | Disable automatic backups |
    | `TRILIUM_GENERAL_NODESKTOPICON` | boolean | false | Disable desktop icon creation |
    | `TRILIUM_GENERAL_READONLY` | boolean | false | Enable read-only mode |

=== "Network"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_NETWORK_HOST` | string | "0.0.0.0" | Server bind address, or Unix socket path with optional octal permissions when the port is 0 |
    | `TRILIUM_NETWORK_PORT` | string | "8080" | Server port; 0 selects a Unix socket |
    | `TRILIUM_NETWORK_HTTPS` | boolean | false | Enable HTTPS |
    | `TRILIUM_NETWORK_CERTPATH` | string | "" | SSL certificate path |
    | `TRILIUM_NETWORK_KEYPATH` | string | "" | SSL key path |
    | `TRILIUM_NETWORK_TRUSTEDREVERSEPROXY` | string | false | Addresses of the reverse proxy to trust, see [Trusted proxy](../Installation%20%26%20Setup/Server%20Installation/2.%20Reverse%20proxy/Trusted%20proxy.md) |
    | `TRILIUM_NETWORK_CORSALLOWORIGIN` | string | "" | CORS allowed origins |
    | `TRILIUM_NETWORK_CORSALLOWMETHODS` | string | "" | CORS allowed methods |
    | `TRILIUM_NETWORK_CORSALLOWHEADERS` | string | "" | CORS allowed headers |
    | `TRILIUM_NETWORK_CORSRESOURCEPOLICY` | string | same-origin | CORS Resource Policy allows same-origin/same-site/cross-origin as values, will error if not |

=== "Session"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_SESSION_COOKIEMAXAGE` | integer | 1814400 | Session cookie max age in seconds (21 days) |

=== "Sync"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_SYNC_SYNCSERVERHOST` | string | "" | Sync server host URL |
    | `TRILIUM_SYNC_SYNCSERVERTIMEOUT` | string | "120000" | Sync server timeout in milliseconds |
    | `TRILIUM_SYNC_SYNCPROXY` | string | "" | Sync proxy URL |

=== "MultiFactorAuthentication"

    See <a class="reference-link" href="../Installation%20%26%20Setup/Server%20Installation/Signing%20in%20with%20OpenID%20Connect.md">Signing in with OpenID Connect</a>.

=== "Logging"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_LOGGING_RETENTIONDAYS` | integer | 90 | Number of days to retain log files |

=== "Security"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_SECURITY_BACKEND_SCRIPTING_ENABLED` | boolean | false | Allow backend scripts to run |
    | `TRILIUM_SECURITY_SQL_CONSOLE_ENABLED` | boolean | false | Enable the SQL console |
    | `TRILIUM_SECURITY_PLUGINS_ENABLED` | boolean | false | Enable plugins, which are experimental and not sandboxed, see [Plugins](Plugins.md) |

=== "Development"

    | Environment Variable | Type | Default | Description |
    | --- | --- | --- | --- |
    | `TRILIUM_MANUAL_DB_MIGRATION` | boolean | false | If `true`, the application will not start if automatic database migrations are pending and would modify the database schema. |

<details>
    <summary>Alternative environment variables</summary>
    <p>The following alternative environment variable names are also supported and work identically to their longer counterparts.</p>
    <div class="trilium-tabs"><section class="trilium-tab"><p class="trilium-tab-title">Network CORS</p><div class="trilium-tab-panel"><ul><li><code>TRILIUM_NETWORK_CORS_ALLOW_ORIGIN</code> (alternative to <code>TRILIUM_NETWORK_CORSALLOWORIGIN</code>)</li><li><code>TRILIUM_NETWORK_CORS_ALLOW_METHODS</code> (alternative to <code>TRILIUM_NETWORK_CORSALLOWMETHODS</code>)</li><li><code>TRILIUM_NETWORK_CORS_ALLOW_HEADERS</code> (alternative to <code>TRILIUM_NETWORK_CORSALLOWHEADERS</code>)</li><li><code>TRILIUM_NETWORK_CORS_RESOURCE_POLICY</code> (alternative to <code>TRILIUM_NETWORK_CORSRESOURCEPOLICY</code>)</li></ul></div></section><section class="trilium-tab"><p class="trilium-tab-title">Sync</p><div class="trilium-tab-panel"><ul><li><code>TRILIUM_SYNC_SERVER_HOST</code> (alternative to <code>TRILIUM_SYNC_SYNCSERVERHOST</code>)</li><li><code>TRILIUM_SYNC_SERVER_TIMEOUT</code> (alternative to <code>TRILIUM_SYNC_SYNCSERVERTIMEOUT</code>)</li><li><code>TRILIUM_SYNC_SERVER_PROXY</code> (alternative to <code>TRILIUM_SYNC_SYNCPROXY</code>)</li></ul></div></section><section class="trilium-tab"><p class="trilium-tab-title">OAuth/MFA</p><div class="trilium-tab-panel"><ul><li><code>TRILIUM_OAUTH_BASE_URL</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHBASEURL</code>)</li><li><code>TRILIUM_OAUTH_CLIENT_ID</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHCLIENTID</code>)</li><li><code>TRILIUM_OAUTH_CLIENT_SECRET</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHCLIENTSECRET</code>)</li><li><code>TRILIUM_OAUTH_ISSUER_BASE_URL</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHISSUERBASEURL</code>)</li><li><code>TRILIUM_OAUTH_ISSUER_NAME</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHISSUERNAME</code>)</li><li><code>TRILIUM_OAUTH_ISSUER_ICON</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHISSUERICON</code>)</li><li><code>TRILIUM_OAUTH_HTTP_TIMEOUT</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHHTTPTIMEOUT</code>)</li><li><code>TRILIUM_OAUTH_SCOPE</code> (alternative to <code>TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHSCOPE</code>)</li></ul></div></section><section class="trilium-tab"><p class="trilium-tab-title">Logging</p><div class="trilium-tab-panel"><ul><li><code>TRILIUM_LOGGING_RETENTION_DAYS</code> (alternative to <code>TRILIUM_LOGGING_RETENTIONDAYS</code>)</li></ul></div></section></div>
</details>

## Unix domain sockets

On Linux, the server can listen on a Unix domain socket for a local reverse proxy. Set `port=0` in the `[Network]` section of `config.ini` and set `host` to the socket path. Append a comma and an octal permission mode to set the file's permissions after the socket is created:

```
[Network]
port=0
host=/run/trilium/trilium.sock,0660
```

The mode has three or four octal digits (`0`–`7`). For example, `0660` grants read and write access to the socket's owner and group, with no access for other users. Without a mode suffix, the socket uses the operating system's default permissions, including the process's `umask`.

The equivalent environment variables are:

```sh
TRILIUM_NETWORK_PORT=0 TRILIUM_NETWORK_HOST=/run/trilium/trilium.sock,0660 ./trilium.sh
```

The shorter names `TRILIUM_PORT` and `TRILIUM_HOST` are also supported.

The socket's parent directory must already exist and allow the server user to create files. Changing the socket's mode does not grant access to its parent directory. Ordinary users generally cannot create files directly in `/run`; use a directory owned by the service user instead. For `/run/trilium`, a systemd service can create the directory at each boot with `RuntimeDirectory=trilium`. If the reverse proxy runs as another user, give it access to the parent directories and use a shared group for the socket.

With `port=0`, the server does not open a TCP port. Configure the reverse proxy to connect to the socket path without the permission suffix. To check the connection locally:

```sh
curl --unix-socket /run/trilium/trilium.sock http://localhost/
```

Stopping the server removes its listener's socket. Open browser tabs stay on the current page and reconnect when the server returns. Connections that do not close within five seconds are forcibly disconnected.

## Boolean Values

Boolean environment variables accept the following values:

*   **True**: `"true"`, `"1"`, `1`
*   **False**: `"false"`, `"0"`, `0`
*   Any other value defaults to `false`

## Using Environment Variables

Both naming patterns are fully supported and can be used interchangeably:

*   The longer format follows the section/key pattern for consistency with the INI file structure
*   The shorter alternatives provide convenience for common configurations
*   You can use whichever format you prefer - both are equally valid

## Examples

=== "<span class="tn-icon bx bxl-docker"></span> Docker Compose"

    ```yaml
    services:
      trilium:
        image: triliumnext/trilium
        environment:
          # Using full format
          TRILIUM_GENERAL_INSTANCENAME: "My Trilium Instance"
          TRILIUM_NETWORK_PORT: "8080"
          TRILIUM_NETWORK_CORSALLOWORIGIN: "https://myapp.com"
          TRILIUM_SYNC_SYNCSERVERHOST: "https://sync.example.com"
          TRILIUM_MULTIFACTORAUTHENTICATION_OAUTHBASEURL: "https://auth.example.com"
          
          # Or using shorter alternatives (equally valid)
          # TRILIUM_NETWORK_CORS_ALLOW_ORIGIN: "https://myapp.com"
          # TRILIUM_SYNC_SERVER_HOST: "https://sync.example.com"
          # TRILIUM_OAUTH_BASE_URL: "https://auth.example.com"
    ```

=== "<span class="tn-icon bx bxl-tux"></span> Linux Shell"

    ```
    # Using either format
    export TRILIUM_GENERAL_NOAUTHENTICATION=false
    export TRILIUM_NETWORK_HTTPS=true
    export TRILIUM_NETWORK_CERTPATH=/path/to/cert.pem
    export TRILIUM_NETWORK_KEYPATH=/path/to/key.pem
    export TRILIUM_LOGGING_RETENTIONDAYS=30

    # Start Trilium
    npm start
    ```

## config.ini Reference

For the complete list of configuration options and their INI file format, please review the [config-sample.ini](https://github.com/TriliumNext/Trilium/blob/main/apps/server/src/assets/config-sample.ini) file in the Trilium repository.