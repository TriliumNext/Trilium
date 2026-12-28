# Multiple users
A Trilium server can be used by several people, each signing in with their own username and password, each with their own notes, and sharing notes with each other where they choose to.

> [!IMPORTANT]
> Support for multiple users is under development. Read [Limitations](#limitations) before adding anyone to a server that holds notes you care about.

> [!WARNING]
> Some things are still shared by all users, such as the protected session. Only add people you trust with that.

Multiple users are available on a server installation only. The desktop application and the in-browser version have a single user.

## Users and roles

*   The **primary admin** is the account the server creates on its own, named `admin`. It signs in with the instance password, together with the [second factor](Multi-factor%20authentication%20with%20TOTP.md) or [OpenID Connect](Signing%20in%20with%20OpenID%20Connect.md) if those are set up. It can't be deleted or lose its admin rights, and only it can change or reset the instance password, or change how it signs in.
*   An **administrator** sees every note on the server and manages the users. Only administrators can open the <a class="reference-link" href="../../Advanced%20Usage/Database/Manually%20altering%20the%20database/SQL%20Console.md">SQL Console</a> and the [backend log](../../Troubleshooting/Error%20logs/Backend%20\(server\)%20logs.md), create and download [backups](../Backup.md), maintain the [database](../../Advanced%20Usage/Database.md), and erase deleted notes before their time.
*   A **user** sees their own notes (including what others add inside them) and the notes others have given them access to.

A server that has never had a second user behaves as before: the login screen asks for the password alone, and the note tree is unchanged. To add users, see <a class="reference-link" href="Multiple%20users/Managing%20users.md">Managing users</a>; for what they do next, see <a class="reference-link" href="Multiple%20users/Signing%20in%20as%20a%20user.md">Signing in as a user</a>.

## How the notes are organized

The <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> of a user starts with two entries:

*   _My notes_ holds the user's own notes. A note created at the top of the tree goes in here, and notes can't be moved or cloned next to it.
*   _Shared with me_ lists the notes others have given the user access to, as long as the user can't reach them otherwise. It appears only when there is something in it. See <a class="reference-link" href="Multiple%20users/Giving%20access%20to%20notes.md">Giving access to notes</a>.

Every user has their own journal of <a class="reference-link" href="../../Advanced%20Usage/Advanced%20Showcases/Day%20Notes.md">Day Notes</a> and their own <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notes/Note%20Inbox.md">Note Inbox</a>. Today's note, new notes, and saved searches and AI chats go to the notes of the user who creates them. To write in a journal that someone shared with you, open it in the tree.

For administrators, the tree keeps its usual shape. Every user's _My notes_ is in a _Users_ note at the top of the tree, under the user's name. The primary admin's own notes stay directly in the tree, as on a single-user server.

## Editing a note together

When several users have the same [text](../../Note%20Types/Text.md), [code](../../Note%20Types/Code.md), [Markdown](../../Note%20Types/Markdown.md) or [Mermaid](../../Note%20Types/Mermaid%20Diagrams.md) note open, they edit it together: what one of them types appears for the others as they type, with a cursor showing where each of them is. The other note types are not edited together yet. See <a class="reference-link" href="Multiple%20users/Editing%20notes%20together.md">Editing notes together</a> for the status of each note type.

## Scripts

[Scripts](../../Scripting.md) are limited once a server has users who aren't administrators, so that nobody can run code with the rights of someone else. A script can be changed only by its owner and by administrators, even in a folder that others can edit. This applies to JavaScript, JSX and HTML notes, templates for published notes and SQL consoles, but not to code in other languages.

*   A [backend script](../../Scripting/Backend%20scripts.md) runs only if it belongs to an administrator, whoever or whatever starts it. Users can't run backend scripts, nor use a widget that calls `api.runOnBackend()`. Only administrators can set a script to run on an event, such as with `~runOnNoteChange`, or to provide the results of a search with `~searchScript`. Such a script then also runs when a user triggers the event or opens the search. A [custom template for published notes](../../Advanced%20Usage/Publishing%20notes/Custom%20template%20for%20published%20notes.md) and a <a class="reference-link" href="../../Advanced%20Usage/Custom%20Request%20Handler.md">Custom Request Handler</a> run on the server too, so the same rule applies to them.
*   A [frontend script](../../Scripting/Frontend%20Basics.md), such as a widget, runs for a user only if it belongs to that user or to an administrator. Users can write widgets for themselves, and these don't run for administrators.

To offer a widget to others, an administrator shares it with them. The same rules apply to the notes a script includes.

To use a script of another user, or of a deleted one, read the code first, then duplicate the note. The copy is yours, but it doesn't start on its own: attributes that start a script, such as `#run` and `#widget`, get the prefix `disabled:`, which you can remove. A template that is a script of another user doesn't fill in the notes you create from it.

What someone else adds to your notes doesn't take effect either: custom CSS, themes, fonts, icon packs, note shortcuts and the actions a search note gets from a template are used only if nobody but you and administrators can edit them.

Trilium shows a message that names the note when it refuses to run a script. For a script that starts on its own, only its owner sees one.

## Notifications and reminders

Every user has their own <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications.md">Notifications</a>, which nobody else sees, administrators included:

*   A <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Reminders.md">reminder</a> notifies the owner of the note, even if someone else with access to the note set it. Only the owner can snooze or dismiss it.
*   What a script or an application raises goes to the user who runs the script or created the token.
*   Notices about the server, such as a security notice, go to all administrators. So do the notifications from before the server had a second user.

Every user can [publish their notes](../../Advanced%20Usage/Publishing%20notes.md), but what stands for the whole server is for notes that nobody but administrators can edit. Only on such a note do `#shareRoot` and `#shareIndex` take effect, does `#shareExternalLink` redirect the address of the note, and does an alias win over the same alias of another user. The scripts of other published notes (`~shareJs`, `~shareHtml`, `#shareRaw`) run isolated from Trilium, so such a page can't store data in the browser or read other published notes. A published <a class="reference-link" href="../../Note%20Types/Render%20Note.md">Render Note</a> runs only the scripts of administrators.

A <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notifications/Notification%20channels.md">notification channel</a> forwards only the notifications of the user it belongs to: the owner of the script note, or the administrator who added the webhook or the email channel. Users can set up channels that run in the browser, while webhooks, email channels and channels that run on the server are for administrators.

## External applications

Every user can create [ETAPI](../../Advanced%20Usage/ETAPI%20\(REST%20API\).md) tokens in <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _ETAPI_, where they see only their own. An application that uses a token, also over [MCP](../../AI.md), reads and changes what the user who created it can, and the notes it creates belong to that user. The tokens of a user stop working when the user is deleted, when their password is changed or reset, or when an administrator revokes them.

The <a class="reference-link" href="../Web%20Clipper.md">Web Clipper</a> connects with a user's own username and password, and saves into the notes of that user.

## Limitations

*   On a note shared with _Can view_, the interface still offers the controls that change it. Trilium refuses the change and shows a message that names the note.
*   Only text, code, Markdown and Mermaid notes are edited together. For the other note types, the last save replaces the earlier ones.
*   Every user has their own preferences in the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a>, such as the theme and the keyboard shortcuts, and their own open tabs and recent notes. Until a user changes a preference, they get that of the primary admin. The options that affect the server itself, such as the synchronization, the backups, the database, the instance password, the erasure of deleted notes, the language, the AI providers or the [downloaded resources](../Downloaded%20resources.md), are shown only to administrators, most of them on pages of their own under _Administration_. The <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Launch%20Bar.md">Launch Bar</a> with its bookmarks, the search history and the conversations of the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/AI%20chat%20tab.md">AI chat tab</a> are separate for each user, though an administrator can open those of other users.
*   A [protected session](../../Basic%20Concepts%20and%20Features/Notes/Protected%20Notes.md) is shared by everyone who is signed in, so while one is running, every user can read the protected notes they have access to. When a user who isn't an administrator leaves it, it stays open until everyone else who entered the password has left too, or the timeout passes. An administrator ends it for everyone.
*   The Android sender app asks for no username, so it connects only with the server password, and what it sends goes to the notes of the primary admin.
*   Every user, the primary admin included, starts with the default launch bar and without bookmarks once the server has a second user. What the primary admin had changed in the launch bar or bookmarked before then is not carried over. The earlier launch bar remains in the <a class="reference-link" href="../../Advanced%20Usage/Hidden%20Notes.md">Hidden Notes</a>.
*   Only administrators can change the built-in <a class="reference-link" href="../../Advanced%20Usage/Hidden%20Notes.md">Hidden Notes</a>, which are the same for everyone. This includes the <a class="reference-link" href="../../Advanced%20Usage/Customizing%20to-do%20task%20states.md">task states</a>, which every user can apply to their tasks, the settings of the global note map and the custom notification sound. Users can still publish the notes they created.
*   How a bookmark opens and whether it shows as a folder are saved on the note itself, so they apply to everyone who bookmarks it, and only a user who can edit the note can change them.
*   On a note shared with them, a user doesn't get the labels the owner set on the notes above it, such as an icon or a sort order, nor the definitions from a template they can't see.
*   Only administrators can use regular expressions (the `%=` operator) in a search. Other users get an error, also from a saved search that an administrator shared with them.
*   Changes made by one user don't always show for others right away.
*   Only the primary admin can use a second factor or [OpenID Connect](Signing%20in%20with%20OpenID%20Connect.md).
*   [Synchronization](../Synchronization.md) is turned off while the server has more than one user, as it is not aware of users yet: a desktop application, a mobile application or another server can't synchronize with it, nor can it synchronize with another server. The settings are kept, and synchronization works again once a single user is left.

To keep the notes of several people fully apart, run <a class="reference-link" href="1.%20Installing%20the%20server/Multiple%20server%20instances.md">Multiple server instances</a> instead.