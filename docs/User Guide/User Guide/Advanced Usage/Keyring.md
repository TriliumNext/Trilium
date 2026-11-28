# Keyring
The keyring keeps the secrets of webhooks and backend scripts, such as access tokens and passwords, on the device that uses them. Each server and each desktop app has a keyring of its own, and secrets never sync. The standalone and mobile apps have no keyring.

The secrets are stored in the database, encrypted with a key that is kept in `keyring.json` in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>, never in the database. A backup of the database therefore holds the secrets only in encrypted form.

## The keyring options

Go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Advanced_. The _Keyring_ card shows:

*   _State_: _Open_, _Empty_ until the first secret creates the key, or _Locked_ with the reason.
*   _Key_: how the key is protected, see below.
*   _Secrets_: how many secrets are stored, and how many cannot be read because they were stored for another database or with another key.
*   _Confirmations_: how this device confirms approvals and resets.

The _Secrets of scripts_ card below it lists the backend scripts that use secrets. See <a class="reference-link" href="../Scripting/Secrets%20in%20scripts.md">Secrets in scripts</a>.

## Protecting the key

*   The desktop app protects the key with the keyring of the operating system where there is one, and keeps it in `keyring.json` otherwise.
*   A server keeps the key in `keyring.json`. To protect it with a password, set the environment variable `TRILIUM_KEYRING_PASSWORD` to a password of at least 8 characters, or `TRILIUM_KEYRING_PASSWORD_FILE` to a file that holds it, such as a Docker secret. The next start protects the existing key with the password. Without the password, the keyring stays locked.
*   To change the password, start Trilium once with the new password in `TRILIUM_KEYRING_PASSWORD` and the old one in `TRILIUM_KEYRING_PASSWORD_PREVIOUS`.
*   To choose the protection yourself, set `TRILIUM_KEYRING_PROTECTOR` to `file`, `password` or `os`. Without it, Trilium uses the password when one is set, then the keyring of the operating system, then the file.

## Confirming approvals and resets

Approving a script and resetting the keyring take effect only once this device confirms them, so that a note or a script cannot do either on its own. A confirmation expires after 5 minutes.

*   On the desktop, a window shows everything that the change decides, and a dialog asks you to confirm it. If you didn't ask for the change, cancel it.
*   On a server, Trilium writes everything that the change decides to a `keyring-confirm-….txt` file in its data directory and prints a code on its output, which `docker logs` shows for a [Docker installation](../Installation%20%26%20Setup/Server%20Installation/1.%20Installing%20the%20server/Using%20Docker.md). Read the file, then type the code in the dialog.
*   On a server started with `TRILIUM_KEYRING_CONFIRMATION=page`, the dialog asks for the password of the document instead, plus a code of the [second factor](../Installation%20%26%20Setup/Server%20Installation/Multi-factor%20authentication%20with%20TOTP.md) if you use one.

> [!WARNING]
> With `TRILIUM_KEYRING_CONFIRMATION=page`, scripts that run in the page and sync peers that know the password can confirm changes too. Prefer the code on the server's output when you can read it.

## When the keyring is locked

A locked keyring cannot be used: webhooks and scripts that need its secrets fail, and Trilium raises a notification. The _State_ row says why, for example a missing password or a missing `keyring.json`. Fix the cause and restart Trilium, or reset the keyring.

## Resetting the keyring

To start over, for example when `keyring.json` or its password is lost, press _Reset..._ in the _Keyring_ card and confirm it. The reset removes every secret, every approval and the key of this device. Afterwards, enter the addresses and credentials of your webhooks again, and set the secrets of your scripts.

## Backups, restores and moves

*   After the database is restored from a backup, the secrets that the backup held are back, but every script has to be approved again.
*   To move Trilium to another computer with its secrets, copy `keyring.json` along with the database, and set the same `TRILIUM_KEYRING_PASSWORD` there if you use one. A key that the keyring of the operating system protects cannot move: reset the keyring on the new computer and set the secrets again.

## See also

*   <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">Notification channels</a>
*   <a class="reference-link" href="../Scripting/Secrets%20in%20scripts.md">Secrets in scripts</a>