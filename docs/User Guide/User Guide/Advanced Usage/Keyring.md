# Keyring
The keyring stores the passwords and access tokens of your email channels, webhooks and backend scripts. Each server and each desktop app has its own keyring. Its secrets never sync to other devices.

To see the keyring, go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Advanced_. The _Keyring_ card shows its state and how many secrets it holds. The _Secrets of scripts_ card lists the scripts that use secrets; see <a class="reference-link" href="../Scripting/Secrets%20in%20scripts.md">Secrets in scripts</a>.

The standalone and mobile apps have no keyring.

## How the secrets are kept

*   The secrets are stored in the database, encrypted.
*   The key that opens them is in `keyring.json`, in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>.
*   A backup or a copy of the database holds the secrets only in encrypted form.

Keep `keyring.json` safe. Without it, the secrets can't be opened.

> [!WARNING]
> Over plain HTTP, what you type crosses the network unencrypted, secrets included. Trilium shows a notice next to such fields. To avoid this, set up <a class="reference-link" href="../Installation%20%26%20Setup/Server%20Installation/HTTPS%20(TLS).md">HTTPS (TLS)</a>.

## Protecting the key

The _Key_ row of the _Keyring_ card shows how the key is protected:

*   _Key file_: nothing protects the key. Anyone who can read the data directory can open your secrets.
*   _Password_: a password protects the key.
*   _Operating system keyring_: the keyring of your operating system protects the key.

On the desktop, your operating system's keyring protects the key. There is nothing to set up. If the operating system has no keyring, such as Linux without GNOME Keyring or KWallet, Trilium keeps the key unprotected in `keyring.json`. You can then protect it with a password, as on a server.

On a server, the key has no protection by default, and the row shows _Key file_. To protect the key with a password:

1.  Choose a password of at least 8 characters.
2.  Put it in the `TRILIUM_KEYRING_PASSWORD` environment variable. Or put it in a file, and set `TRILIUM_KEYRING_PASSWORD_FILE` to the path of that file.
3.  Restart Trilium. From now on, the password protects the key.

Trilium needs the password at every start. Without it, the keyring stays locked.

> [!TIP]
> Keep the password file outside the data directory. This way, a copy of the data directory doesn't hold both.

### With Docker

In `docker-compose.yml`, pass the password as a secret. Put the password in `keyring_password.txt`, next to `docker-compose.yml`:

```yaml
services:
  trilium:
    environment:
      - TRILIUM_KEYRING_PASSWORD_FILE=/run/secrets/keyring_password
    secrets:
      - keyring_password

secrets:
  keyring_password:
    file: ./keyring_password.txt
```

### With systemd

Load the password as a credential of the service:

```toml
[Service]
LoadCredential=keyring_password:/etc/trilium/keyring_password
Environment=TRILIUM_KEYRING_PASSWORD_FILE=%d/keyring_password
```

### Changing the password

Start Trilium once with the new password in `TRILIUM_KEYRING_PASSWORD` and the old one in `TRILIUM_KEYRING_PASSWORD_PREVIOUS`. After that start, remove the old one.

### Environment variables

Trilium reads these variables from the environment only, not from `config.ini`.

| Variable | What it does |
| --- | --- |
| `TRILIUM_KEYRING_PASSWORD` | The password that protects the key. At least 8 characters. |
| `TRILIUM_KEYRING_PASSWORD_FILE` | A file that holds the password. Use it instead of `TRILIUM_KEYRING_PASSWORD`, not together with it. |
| `TRILIUM_KEYRING_PASSWORD_PREVIOUS` | The old password, for one start after a change. `TRILIUM_KEYRING_PASSWORD_PREVIOUS_FILE` reads it from a file. |
| `TRILIUM_KEYRING_PROTECTOR` | `file`, `password` or `os`, to choose how the key is protected. To stop using a password, start once with `file` while the password is still set. |
| `TRILIUM_KEYRING_CONFIRMATION` | How a server confirms approvals and resets: `console` (the default) or `page`. See below. |

## Confirming approvals and resets

Approving a script and resetting the keyring need a confirmation on the device itself. This way, a script or a web page can't do them on its own. You have 5 minutes to confirm.

*   **On the desktop**, a window shows what you confirm, and a dialog asks you to confirm it. Press _Approve_ or _Reset_. If you didn't ask for it, press _Cancel_.
*   **On a server**, Trilium prints a code in its console. It also writes what you confirm to a file in the data directory. Read the file, then type the code in the dialog and press _Confirm_.

The console of the server looks like this:

```
Keyring: a change waits for confirmation.
  Change:  approve the code of script:pBSaiS1dhWJr
  Review:  keyring-confirm-W5AQ7KXN3B2M.txt
  Code:    9TQH4MZ2XC
```

With [Docker](../Installation%20%26%20Setup/Server%20Installation/1.%20Installing%20the%20server/Using%20Docker.md), run `docker compose logs trilium` to see the console. The file is in the `trilium-data` folder.

### Confirming in the page

If you can't read the console of the server, start it with `TRILIUM_KEYRING_CONFIRMATION=page`. The dialog then asks for your Trilium password, and for a code of the [second factor](../Installation%20%26%20Setup/Server%20Installation/Multi-factor%20authentication%20with%20TOTP.md) if you use one.

> [!WARNING]
> With `page`, scripts in the page and sync peers that know your password can confirm too. Prefer the code from the console when you can read it.

## When the keyring is locked

A locked keyring can't be used. Email channels, webhooks and scripts that need a secret stop working, and Trilium shows a notification. The notifications of the channels wait until the keyring is unlocked.

The _Keyring_ card says why it is locked, for example a missing password or a missing `keyring.json`. Fix the cause and restart Trilium. If the key or its password is lost for good, reset the keyring.

## Resetting the keyring

A reset removes every secret, every approval and the key of this device. Use it when `keyring.json` or its password is lost.

1.  In the _Keyring_ card, press _Reset..._ and confirm.
2.  For each webhook, enter its URL, headers and secret values again. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">Notification channels</a>.
3.  For each email channel, enter its mail settings again, and sign in again for OAuth 2.0. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels/Email%20channels.md">Email channels</a>.
4.  Set the secrets of your scripts again. See <a class="reference-link" href="../Scripting/Secrets%20in%20scripts.md">Secrets in scripts</a>.
5.  Review and approve each script again on this device.

## Backups and moving to another computer

*   A restored backup brings back the secrets it holds, still encrypted. To open them, Trilium needs the matching `keyring.json`, and its password if you set one. Keep a copy of `keyring.json` apart from your backups.
*   After a restore, every script needs a new approval.
*   To move Trilium with its secrets, copy `keyring.json` along with the database. If you use a password, set the same one on the new computer.

A key that the operating system protects opens only on its own computer. To move it:

1.  On the old computer, start Trilium once with `TRILIUM_KEYRING_PASSWORD` set, for example from a terminal.
2.  Check that the _Key_ row of the _Keyring_ card says _Password_.
3.  Copy `keyring.json` and the database to the new computer.
4.  On the new computer, start Trilium once with the same `TRILIUM_KEYRING_PASSWORD` and with `TRILIUM_KEYRING_PROTECTOR=os`. The operating system then protects the key again. After that, Trilium no longer needs either variable.

If the old computer can no longer open the key, reset the keyring on the new computer and enter the secrets again.

## See also

*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">Notification channels</a>
*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels/Email%20channels.md">Email channels</a>
*   <a class="reference-link" href="../Scripting/Secrets%20in%20scripts.md">Secrets in scripts</a>