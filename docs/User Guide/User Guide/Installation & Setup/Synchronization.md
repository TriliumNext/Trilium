# Synchronization
Trilium is an offline-first note-taking application that stores all data locally on the desktop client. However, it also offers the option to set up synchronization with a server instance, allowing multiple desktop clients to sync with a central server. This creates a star-shaped topology:

```mermaid
flowchart LR
    laptop["Desktop app<br>(laptop)"] <--> server[("Sync server")]
    work["Desktop app<br>(work computer)"] <--> server
    home["Desktop app<br>(home computer)"] <--> server
```

In this setup, a central server (referred to as the _sync server_) and multiple _client_ (or _desktop_) instances synchronize with the sync server. Once configured, synchronization is automatic and ongoing, requiring no manual intervention.

## Setting Up Synchronization

### Security Considerations

Setting up the server securely is critical and can be complex. It is crucial to use a valid [TLS certificate](Server%20Installation/HTTPS%20\(TLS\).md) (HTTPS) rather than an unencrypted HTTP connection to ensure security and avoid potential vulnerabilities.

### Synchronizing a Desktop Instance with a Sync Server

This method is used when you already have a desktop instance of Trilium and want to set up a sync server on your web host.

1.  **Server Deployment**: Ensure your server instance is deployed but uninitialized.
2.  **Desktop Configuration**: Open your desktop instance, navigate to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Sync_ → _Sync server_, and set the _Server address_ to your sync server's address.
    *   Note that the sync server can also be overridden through <a class="reference-link" href="../Advanced%20Usage/Configuration%20(config.ini%20or%20environment%20variables).md">Configuration (config.ini or environment variables)</a>, case in which that value takes precedence. If that's the case, a field called _Server in use_ indicates it.
3.  **Testing Sync**: Click the _Test sync_ button to verify the connection to the sync server.
    *   If successful, the client will start pushing all data to the server instance.
    *   This process may take some time, but you can continue using Trilium. Periodically check the server instance to confirm when the sync is complete. Once finished, you should see the login screen on the server.

### Synchronizing a Desktop Instance from a Sync Server

This method is used when you already have a sync server and want to configure a new desktop instance to sync with it.

1.  **Desktop Setup**: Follow the [desktop installation page](Desktop%20Installation.md).
2.  **Initial Configuration**: When prompted, choose the option to set up sync with a sync server.

![screenshot of the sync from server setup page](Synchronization_sync-init.png)

1.  **Server Details**: Configure the Trilium server address and enter the server's password. If the server has <a class="reference-link" href="Server%20Installation/Multi-factor%20authentication%20with%20TOTP.md">Multi-factor authentication with TOTP</a> enabled, also enter a one-time password from your authenticator app, or a recovery code.
2.  **Finish Setup**: Click the "Finish setup" button. If successful, you will see the following screen:

![screenshot of the sync page](Synchronization_sync-in-progress.png)

Once the notes are synchronized, you will be automatically redirected to the Trilium application. Large images and files (over 32 KB) keep downloading in the background while you work. Opening a note whose content has not arrived yet downloads that content right away, and the note shows it as soon as it is there. If the download fails, the note offers to try again or to open it on the sync server instead.

The mobile app does not download content over its size limit in the background, so opening such a note downloads it the same way.

### Desktop-to-desktop sync

This method allows two desktop instances to synchronize between each other without requiring a <a class="reference-link" href="Server%20Installation.md">Server Installation</a>.

Every desktop app contains a built-in server. In this setup, the new desktop instance uses that server to act as the sync server for the existing one, so it must be running and reachable over the network whenever the other instance synchronizes. Both devices must be on the same network.

```mermaid
flowchart LR
    existing["Existing desktop app"] <-->|"same network"| builtin
    subgraph newApp ["New desktop app"]
        builtin[("Built-in server")]
    end
```

1.  **New desktop**: On the first start, in the setup screen, choose _Connect a desktop app_. The page lists the _Addresses for this device_ and waits for a connection.
2.  **Network access**: If the page says the device can't be reached by other devices, select _Allow network access & restart_. Trilium restarts, after which you choose _Connect a desktop app_ again.
3.  **Existing desktop**: Open <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Sync_, set the _Server address_ to one of the addresses shown on the new desktop (for example `http://192.168.0.10:37840`), then select _Test now_.
4.  **Initial sync**: The new desktop shows the progress of the sync and opens the knowledge base once it is complete. From then on, the existing desktop keeps synchronizing with the new one.

> [!WARNING]
> Since v0.104.0, LAN access needs to be enabled to allow this sync to function. See <a class="reference-link" href="Desktop%20Installation/Network%20Access.md">Network Access</a> for information on how to do so.

## Proxy Configuration

Two proxy setups are supported:

*   **Explicit Proxy Configuration**: Set the proxy server in Options / Sync. Only unauthenticated proxy servers are supported.
*   **System Proxy Settings**: If no proxy server is explicitly configured, Trilium will use the system proxy settings.

## Troubleshooting

### Date/Time Synchronization

For successful synchronization, both client and server must have the same date and time, with a tolerance of up to five minutes.

### Certificate Issues

When using TLS, Trilium will verify the server certificate. If verification fails (e.g., due to self-signed certificates or certain corporate proxies), you can run the Trilium client with the `NODE_TLS_REJECT_UNAUTHORIZED` environment variable set to `0`:

```
export NODE_TLS_REJECT_UNAUTHORIZED=0
```

This will disable TLS certificate verification, significantly reducing security and exposing the setup to MITM attacks. It is strongly recommended to use a valid signed server certificate. Newer Trilium versions include a script called `trilium-no-cert-check.sh` for this purpose.

### Conflict Resolution

If you edit the same note on multiple instances before synchronization, Trilium resolves conflicts by retaining the newer change and discarding the older one. The older version remains accessible in [note revisions](../Basic%20Concepts%20and%20Features/Notes/Note%20Revisions.md), allowing data recovery if needed.

### Unfinished sync

When the last sync of a device did not finish and the device no longer has a sync server, <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Sync_ shows _Unfinished sync_. Until a sync finishes, Trilium skips the consistency checks, since notes that have not arrived yet would look like damage. Enter the sync server again to finish the sync, or press _Mark as not syncing_ when the device is meant to work on its own.

### Hash Check

After each synchronization that exchanged changes, Trilium computes a hash of all synced data on both the client and the sync server. If there is a discrepancy, Trilium will automatically initiate a recovery mechanism to resolve the issue.

If the recovery does not help, or the same discrepancy comes back after it was resolved three times, Trilium shows _Sync stopped_ and reports the sync as failed. A discrepancy that keeps coming back usually means that two devices keep replacing each other's version of the same data. Changes are still sent and received, but the affected data is no longer sent again on each sync. The <a class="reference-link" href="../Troubleshooting/Error%20logs.md">Error logs</a> name the affected data.