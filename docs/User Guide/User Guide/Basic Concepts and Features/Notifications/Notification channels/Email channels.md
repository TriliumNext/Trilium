# Email channels
An email channel sends important notifications to an email address, as plain text messages. It uses the outgoing mail server (SMTP) of an email account, for example a Gmail or an Outlook.com account.

Each channel has one recipient, and its own mail server, sign-in and sender. To send to several addresses, create a channel for each.

## Setting up an email channel

To add a channel, go to <a class="reference-link" href="../../UI%20Elements/Options.md">Options</a> → _Notifications_, find the _Channels_ card, and press <span class="tn-icon bx bx-envelope"></span> _Add email channel..._. Enter a _Channel title_, then fill in the rest of the dialog as described below.

If you use a sync server, open Trilium on the server in a browser and set up the channel there: only the server keeps the mail settings. A desktop app without a sync server sends email only while it runs. The standalone and mobile apps send email only through a sync server.

> [!WARNING]
> Never use the password of your mailbox. Use an app password, or an account that only sends email. See _Security_ below.

### Mail server and sign-in

Fill in the _Mail server_ and _Sign-in_ cards as the tab of your email service shows. Some services need a few steps on their website first.

=== "<span class="tn-icon bx bxl-google"></span> Google"

    Gmail and Google Workspace accounts sign in with an app password or with OAuth 2.0. An app password is simpler to set up.

    > [!WARNING]
    > An app password and a Google sign-in both give access to the whole mailbox, not only to sending. Use a Google account that you keep only for sending these emails.

    **App password**

    1.  Turn on 2-Step Verification for the Google account.
    2.  Open [App passwords](https://myaccount.google.com/apppasswords), enter a name such as `Trilium`, and press _Create_. Copy the password.
    3.  In Trilium, under _Mail server_, set _Provider_ to _Gmail_.
    4.  Under _Sign-in_, keep _Method_ at _Password_. Enter the Gmail address as the _User name_, and the app password as the _Password_.

    Google offers no app passwords with Advanced Protection, and some Google Workspace organizations turn them off. Use OAuth 2.0 then.

    **OAuth 2.0**

    > [!IMPORTANT]
    > On a server, Google accepts the sign-in only when you open Trilium over HTTPS under a public domain name, or at `localhost`. Otherwise, use an app password.

    1.  In Trilium, under _Sign-in_, set _Method_ to _OAuth 2.0_, and _Provider_ to _Google_.
    2.  Sign in to Google with the account that sends the emails, and open the [Personal mode page](https://console.cloud.google.com/auth/overview/personal) of the Google Cloud console.
    3.  Choose _Create a new project_, then the _Application type_, and enter a name, such as `Trilium`:
        *   **Desktop app:** choose _Desktop app_.
        *   **Server:** choose _Web application_. Under _Authorized redirect URIs_, add the address that the Trilium dialog shows under _Sign-in_.
    4.  Accept the terms and press _Continue_.
    5.  Copy the _Client ID_ and the _Client secret_. Google shows the secret only once.
    6.  In Trilium, enter the Gmail address as the _User name_, then the _Client ID_ and the _Client secret_.

    > [!NOTE]
    > Only the account that created the client can sign in with it. For a Google Workspace account, your administrator might have to allow the access.
    > 
    > A client of a project with the user type _External_ also works. While that project is in _Testing_, though, Google ends each sign-in after 7 days.

=== "<span class="tn-icon bx bxl-microsoft"></span> Microsoft"

    Outlook.com, Hotmail and Microsoft 365 accounts sign in with OAuth 2.0. Outlook.com doesn't accept passwords for sending email, and Microsoft 365 turns them off by default from the end of 2026. The sign-in only allows sending email.

    > [!IMPORTANT]
    > *   Registering an app needs a Microsoft Entra tenant. With only an Outlook.com account, create one first, for example with a free Azure account.
    > *   A Microsoft 365 mailbox needs SMTP sign-in. An administrator turns it on in the Microsoft 365 admin center, under _Users_ → _Active users_ → the user → _Mail_ → _Manage email apps_ → _Authenticated SMTP_.

    Register an app of your own in the [Microsoft Entra admin center](https://entra.microsoft.com/):

    1.  Go to _Entra ID_ → _App registrations_ and press _New registration_.
    2.  Enter a name, such as `Trilium`. Under _Supported account types_, choose _Personal accounts only_ for an Outlook.com or Hotmail account, or _Single tenant only_ for a Microsoft 365 account.
    3.  Press _Register_. On the _Overview_ page, copy the _Application (client) ID_, and for a Microsoft 365 account the _Directory (tenant) ID_.
    4.  Go to _Authentication_:
        *   **Desktop app:** add the redirect URI `http://localhost` for the platform _Mobile and desktop applications_.
        *   **Server:** turn on _Allow public client flows_.
    5.  Go to _API permissions_, press _Add a permission_, and add the delegated permission _SMTP.Send_ of _Microsoft Graph_.

    Then, in Trilium:

    1.  Under _Sign-in_, set _Method_ to _OAuth 2.0_, and _Provider_ to _Microsoft_.
    2.  Under _Mail server_, choose `smtp-mail.outlook.com:587` for Outlook.com, or `smtp.office365.com:587` for Microsoft 365.
    3.  Enter the address of the account as the _User name_, and the _Client ID_. Leave _Client secret_ empty.
    4.  Under _Tenant_, enter `consumers` for an Outlook.com account, or the tenant ID for a Microsoft 365 account.

=== "<span class="tn-icon bx bx-envelope"></span> Other services"

    Most other email services take a user name and a password. Many ask for an app password instead of the password of the account: look for it in the security settings of your account.

    1.  Under _Mail server_, keep _Provider_ at _Custom_, and enter the _Host_ of the outgoing mail server, for example `smtp.example.com`.
    2.  Set _Encryption_ as your service gives it: _SSL/TLS_, usually on port 465, or _STARTTLS_, usually on port 587. Change the _Port_ if your service uses another one.
    3.  If the mail server is on your own network, turn on _Private networks_ under _Local network_. For a mail server on the same computer as Trilium, turn on _This machine (loopback)_.
    4.  Under _Sign-in_, enter the _User name_ and the _Password_.

    > [!NOTE]
    > The mail server needs a certificate that is valid for its host name. A server with a self-signed certificate, such as Proton Mail Bridge, can't be used.

    For a mail server on your network that takes email without a sign-in, see _Sending through a relay_ below.

### Saving and testing

1.  Under _Message_, enter the _Sender address_ and the _Recipient_. If the _User name_ is an email address, an empty field uses it. Use the address of the account as the sender, or one of its aliases: most services refuse or replace any other.
2.  Press _Save_. With a password or a relay, Trilium checks the mail server and shows the result, for example _Mail server check: The mail server accepted the sign-in._
3.  With OAuth 2.0, press _Sign in..._ and sign in to the account. Trilium checks the sign-in with the mail server, then the dialog shows _Signed in_ with the time.
    *   **Desktop app:** the sign-in page opens in your browser.
    *   **Server:** for Google, the sign-in page opens in a new tab. For Microsoft, the dialog shows an address and a code: open the address, and enter the code.
4.  Turn on the switch of the new channel. In the dialog, check the _Grace time_ and _Protected notes_ settings, and press _Enable_.
5.  Press <span class="tn-icon bx bx-paper-plane"></span> _Send test notification_ and check that the test email arrives. If it doesn't, check the spam folder of the recipient.

## What the email looks like

Each notification arrives as a plain text email:

```
Subject: Trilium Notes - Backup finished

You have a new notification in Trilium:

Title: Backup finished
Description: The backup of the database is complete.
Date: 2026-11-28 15:05 (UTC+01:00)
```

*   The subject starts with the _Subject line_ of the channel, `Trilium Notes` by default.
*   A notification without a description has no _Description_ line.
*   The date is in the time zone of the device that sends the email.
*   A test email has the subject `Trilium Notes - Notification`.

## Managing an email channel

### Changing the settings

To change a channel, press <span class="tn-icon bx bx-edit"></span> _Edit_ on the _Channels_ card.

*   A new mail server, account or recipient needs the password or the client secret again. With OAuth 2.0, sign in again too.
*   Notifications that waited for the old recipient are not sent to the new one.
*   When the mail server, the account or the recipient of an enabled channel changes, Trilium raises a notification: _A notification channel has a new destination_. If you didn't make the change, check the channel.
*   To remove the mail settings and keep the channel, press _Remove mail settings..._. To delete the channel, press <span class="tn-icon bx bx-trash"></span> _Delete_.

### When sending fails

The _Channels_ card shows the last error of each channel, and the check after a save shows the same errors. Trilium tries a failed notification again a few times. While the mail server can't be reached, or a limit holds the email back, the notification waits instead, for up to 23 hours.

| Error | What to do |
| --- | --- |
| _The mail server refused the sign-in_ | Check the user name and the password. Use an app password where your service asks for one. For Microsoft 365, check that SMTP sign-in is on for the mailbox. With OAuth 2.0, sign in again. |
| _A secure connection could not be made_ | Check the host, the port and the encryption. _SSL/TLS_ usually goes with port 465, and _STARTTLS_ with port 587. |
| _The mail server answered_, with a status that starts with 5 | The mail server refused the sender, the recipient or the email, and Trilium doesn't send this notification again. Check the _Sender address_ and the _Recipient_. |
| _The mail server answered_, with a status that starts with 4 | A temporary error. Trilium tries again. |
| _The receiver could not be reached_ | Check the host and the port. If both are right, the mail server or the network is down, and the notifications wait. |
| _The channel may not connect to this address_ | Check the host and the port: port 25 works only on the local network. For a mail server on your local network, turn on _Private networks_ or _This machine (loopback)_. If these options don't show, the configuration of Trilium keeps channels off the local network: see <a class="reference-link" href="../Notification%20channels.md">Notification channels</a>. |
| _A limit of the channel or of this device holds the notification back_ | Wait for the limit to clear. Notifications that wait expire after 23 hours. See _Limits_ below. |

If a sign-in or a secure connection fails, or every try fails for an hour, Trilium raises a notification: _A notification channel is failing_.

### Staying signed in with OAuth 2.0

*   Trilium keeps the sign-in valid on its own while the device runs.
*   The sign-in ends when you press _Sign out_, enter a new client secret, change the mail server, the account or the recipient, delete the channel, or reset the <a class="reference-link" href="../../../Advanced%20Usage/Keyring.md">Keyring</a>.
*   The provider can end it too, for example when you change the password of a Google account. The channel then shows _Not signed in._, its notifications wait, and Trilium raises a notification. Press <span class="tn-icon bx bx-edit"></span> _Edit_ and _Sign in..._ again.
*   Signing out or deleting the channel doesn't remove the access of your app at Google or Microsoft. To remove it, use the [linked apps](https://myaccount.google.com/linkedapps) of your Google Account, the [apps and services](https://account.live.com/consent/Manage) of an Outlook.com account, or [My Apps](https://myapplications.microsoft.com/) for a work account. At Google, this ends every sign-in of the project for that account.

## Sending through a relay

A relay is a mail server on your network that takes email from Trilium without a sign-in. A channel can use a relay only if the configuration of Trilium names it.

1.  Name the relay in the configuration, and restart Trilium. See _Configuration_ below.
2.  In the dialog, under _Sign-in_, set _Method_ to _None, through a relay_.
3.  Under _Mail server_, choose the _Relay_ and its _Encryption_.

> [!WARNING]
> A relay takes email without a sign-in. Any script that runs in Trilium can send email through it, to any address and under any sender, up to 300 emails a day. On a server, this includes scripts that come from other devices through sync. Limit the senders and the recipients at the relay.
> 
> With _Encryption_ set to _None_, the emails cross your network unencrypted.

## Where the settings are kept

The mail settings, the password and the sign-in stay in the <a class="reference-link" href="../../../Advanced%20Usage/Keyring.md">Keyring</a> of the device that forwards the notifications. They don't sync.

*   While the keyring is locked, email channels send nothing. Their notifications wait until the keyring is unlocked.
*   A restored backup brings back the mail settings that it holds. Forwarding pauses until you check the channels: see _After a restore or a move_ in <a class="reference-link" href="../Notification%20channels.md">Notification channels</a>.
*   A reset of the keyring removes the mail settings of every channel. Enter them again, and sign in again.

To move Trilium to another computer with the mail settings, move the keyring along with the database. How to do it depends on the _Key_ row of the _Keyring_ card:

*   _Key file_: copy `keyring.json` too.
*   _Password_: copy `keyring.json` too, and set the same password on the new computer.
*   _Operating system keyring_: follow the steps in _Backups and moving to another computer_ of <a class="reference-link" href="../../../Advanced%20Usage/Keyring.md">Keyring</a>.

Without the keyring, the channels show _No mail settings are set._, and you enter the settings again.

## Security

*   Anyone who can read the <a class="reference-link" href="../../../Installation%20%26%20Setup/Data%20directory.md">Data directory</a> can read the passwords and sign-ins of the channels while the key of the keyring has no protection, which is the default on a server. The _Key_ row of the _Keyring_ card then shows _Key file_. See <a class="reference-link" href="../../../Advanced%20Usage/Keyring.md">Keyring</a>.
*   Where backend scripts are enabled, every backend script can read them, including scripts that come from other devices through sync. On such a device, use an account that exists only to send these emails.
*   The email services of the sender and of the recipient store each email, and can read it.
*   The email is sent from your own account, but its title and description can come from a script or from any device that syncs with yours. Be careful with links in it.

## Configuration

The relays for email without a sign-in are named in the `[Notifications]` section of `config.ini`, as `host:port`. Separate up to 10 relays with commas, and put an IPv6 address in brackets:

```toml
[Notifications]
mailRelaysWithoutSignIn=192.168.1.20:25,[fd00::25]:25
```

The `TRILIUM_NOTIFICATIONS_MAIL_RELAYS_WITHOUT_SIGN_IN` environment variable takes the same value. See <a class="reference-link" href="../../../Advanced%20Usage/Configuration%20(config.ini%20or%20environment%20variables).md">Configuration (config.ini or environment variables)</a>.

Trilium reads the relays when it starts. A named relay can be reached even when the configuration keeps channels off the local network.

## Limits

| Limit | Value |
| --- | --- |
| Emails | 100 a day for each channel, and 300 a day for all the email channels of a device. Test emails count too. |
| Sign-ins after a refusal | Trilium waits 15 minutes, then an hour, then 6 hours, before it signs in to the same account again. Saving new mail settings allows one try at once, three times in 6 hours at most. |
| Changes of the mail settings | 10 an hour for each channel, and 30 an hour and 100 a day for all the channels of a device. Past that, you can still disable a channel. |

Past a limit, notifications wait until there is room again, for up to 23 hours. The limits stay after a restart.

## Limitations

*   The email is plain text, without a link to the note.
*   Port 25 works only for a mail server on your local network.
*   OAuth 2.0 works only with Google and Microsoft, and only with their own mail servers.
*   On a server, Microsoft accounts sign in with a code, which some organizations block. Such accounts can't use OAuth 2.0 on a server.

## See also

*   <a class="reference-link" href="../Notification%20channels.md">Notification channels</a>
*   <a class="reference-link" href="../../../Advanced%20Usage/Keyring.md">Keyring</a>