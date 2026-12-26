# Σημειώσεις Trilium

[![Latest
release](https://img.shields.io/github/v/release/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/releases/latest)
[![GitHub Downloads (all assets, all
releases)](https://img.shields.io/github/downloads/triliumnext/trilium/total)](https://github.com/TriliumNext/Trilium/releases)
[![Docker
Pulls](https://img.shields.io/docker/pulls/triliumnext/trilium)](https://hub.docker.com/r/triliumnext/trilium)
[![License](https://img.shields.io/github/license/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/blob/main/LICENSE)
[![GitHub
Sponsors](https://img.shields.io/github/sponsors/eliandoran)](https://github.com/sponsors/eliandoran)
[![LiberaPay
patrons](https://img.shields.io/liberapay/patrons/ElianDoran)](https://liberapay.com/ElianDoran)

<!-- translate:off -->
<!-- LANGUAGE SWITCHER -->
[Arabic](./README-ar.md) | [Chinese (Simplified Han script)](./README-ZH_CN.md)
| [Chinese (Traditional Han script)](./README-ZH_TW.md) |
[Czech](./README-cs.md) | [English (United Kingdom)](./README-en_GB.md) |
[English](../README.md) | [French](./README-fr.md) | [German](./README-de.md) |
[Greek](./README-el.md) | [Indonesian](./README-id.md) | [Irish](./README-ga.md)
| [Italian](./README-it.md) | [Japanese](./README-ja.md) |
[Korean](./README-ko.md) | [Persian](./README-fa.md) | [Polish](./README-pl.md)
| [Romanian](./README-ro.md) | [Russian](./README-ru.md) |
[Spanish](./README-es.md) | [Turkish](./README-tr.md) |
[Ukrainian](./README-uk.md) | [Urdu](./README-ur.md) | [Uyghur](./README-ug.md)
| [Vietnamese](./README-vi.md)
<!-- translate:on -->

Trilium Notes (sometimes misspelled "Trillium Notes") is a free and open-source,
cross-platform hierarchical note taking application with focus on building large
personal knowledge bases.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./app-dark.png">
  <img src="./app.png" alt="Trilium on the desktop and on a phone" width="1000">
</picture>

## ⏬ Λήψη
- [Latest release](https://github.com/TriliumNext/Trilium/releases/latest) -
  σταθερή έκδοση, συνιστάται για τους περισσότερους χρήστες.
- [Nightly build](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  ασταθής έκδοση ανάπτυξης, ενημερώνεται καθημερινά με τις τελευταίες
  δυνατότητες και διορθώσεις.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 Τεκμηρίωση

**Επισκεφθείτε την ολοκληρωμένη τεκμηρίωσή μας στη διεύθυνση
[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

Η τεκμηρίωση μας είναι διαθέσιμη σε πολλαπλές μορφές:
- **Online Documentation **: Περιηγηθείτε στην πλήρη τεκμηρίωση
  [docs.triliumnotes.org]
- ** In-App Help **: Πατήστε `F1 ` εντός Trilium για την πρόσβαση στην ίδια
  τεκμηρίωση απευθείας στην εφαρμογή
- **GitHub**: Περιηγηθείτε στον [Οδηγό χρήσης](./User%20Guide/User%20Guide/) σε
  αυτό το αποθετήριο

### Γρήγοροι Σύνδεσμοι
- [Οδηγός για να ξεκινήσετε](https://docs.triliumnotes.org/)
- [Οδηγίες Εγκατάστασης](https://docs.triliumnotes.org/user-guide/setup)
- [Ρύθμιση
  Docker](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [Βασικές έννοιες και
  Χαρακτηριστικά](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 Χαρακτηριστικά

* Notes can be arranged into an arbitrarily deep tree, and a single note can be
  placed in several places in the tree (see
  [cloning](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning))
* Rich WYSIWYG [text
  editor](https://docs.triliumnotes.org/user-guide/note-types/text) with tables,
  images, [math](https://docs.triliumnotes.org/user-guide/note-types/text) and
  Markdown
  [autoformat](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
* A note type for every kind of content:
  [code](https://docs.triliumnotes.org/user-guide/note-types/code) with syntax
  highlighting,
  [Markdown](https://docs.triliumnotes.org/user-guide/note-types/markdown),
  [spreadsheets](https://docs.triliumnotes.org/user-guide/note-types/spreadsheets),
  [Mermaid
  diagrams](https://docs.triliumnotes.org/user-guide/note-types/mermaid-diagrams),
  [canvas](https://docs.triliumnotes.org/user-guide/note-types/canvas) drawings
  based on [Excalidraw](https://excalidraw.com/), [mind
  maps](https://docs.triliumnotes.org/user-guide/note-types/mindmap),
  [handwriting](https://docs.triliumnotes.org/user-guide/note-types/handwriting),
  [relation
  maps](https://docs.triliumnotes.org/user-guide/note-types/relation-map) and
  [note maps](https://docs.triliumnotes.org/user-guide/note-types/note-map),
  plus files with a built-in [PDF
  viewer](https://docs.triliumnotes.org/user-guide/note-types/file/pdf)
* [Collections](https://docs.triliumnotes.org/user-guide/collections) show a
  group of notes as a
  [calendar](https://docs.triliumnotes.org/user-guide/collections/calendar), a
  [table](https://docs.triliumnotes.org/user-guide/collections/table), a [Kanban
  board](https://docs.triliumnotes.org/user-guide/collections/kanban-board), a
  [task list](https://docs.triliumnotes.org/user-guide/collections/task-list)
  with due dates and reminders, a [geo
  map](https://docs.triliumnotes.org/user-guide/collections/geomap) with
  location pins and GPX tracks, or a
  [presentation](https://docs.triliumnotes.org/user-guide/collections/presentation)
* Γρήγορη και εύκολη [πλοήγηση μεταξύ
  σημειώσεων](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  αναζήτηση πλήρους κειμένου και [ανύψωση
  σημειώσεων](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* Απρόσκοπτη [έκδοση
  σημειώσεων](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* Σημείωση
  [χαρακτηριστικά](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  μπορεί να χρησιμοποιηθούν για οργάνωση σημειώσεων, ερωτήματα και advanced
  [scripting](https://docs.triliumnotes.org/user-guide/scripts)
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* Άμεση [ενσωμάτωση OpenID και
  TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa) για πιο
  ασφαλή σύνδεση
* [Συγχρονισμός](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  με self-hosted διακομιστή συγχρονισμού
  * Υπάρχουν [υπηρεσίες τρίτων για φιλοξενία διακομιστή
    συγχρονισμού](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [Κοινή χρήση](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (δημοσίευση) σημειώσεων στο δημόσιο διαδίκτυο
* Ισχυρή [κρυπτογράφηση
  σημειώσεων](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
  με υποδιαίρεση ανά σημείωση
* [Scripting](https://docs.triliumnotes.org/user-guide/scripts) - ανατρέξτε στην
  ενότητα [Προθήκες για
  προχωρημένους](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* [REST API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) για
  αυτοματοποίηση
* Κλιμακώνεται καλά τόσο στη χρηστικότητα όσο και στην απόδοση πάνω από 100.000
  σημειώσεις
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* Ενσωματωμένο [σκούρο
  θέμα](https://docs.triliumnotes.org/user-guide/concepts/themes), υποστήριξη
  για θέματα χρήστη
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* [Web Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper) για
  εύκολη αποθήκευση περιεχομένου ιστού
* Προσαρμόσιμο UI (κουμπιά πλαϊνής γραμμής, γραφικά στοιχεία που ορίζονται από
  το χρήστη,...)
* [Μετρικές](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics),
  μαζί με ένα Grafana Dashboard.

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) για θέματα
  τρίτων, scripts, επεκτάσεις και άλλα.
- [TriliumRocks!](https://trilium.rocks/) για σεμινάρια, οδηγούς και πολλά άλλα.

## 💬 Συζητήστε μαζί μας

Μη διστάσετε να συμμετάσχετε στις επίσημες συνομιλίες μας. Θα θέλαμε να
ακούσουμε ποιες δυνατότητες, προτάσεις ή προβλήματα μπορεί να έχετε!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Για σύγχρονες
  συζητήσεις.)
  - Το δωμάτιο `General` Matrix είναι επίσης γεφυρωμένο με το
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [Github Συζητήσεις](https://github.com/TriliumNext/Trilium/discussions) (Για
  ασύγχρονες συζητήσεις.)
- [Github Ζητήματα](https://github.com/TriliumNext/Trilium/issues) (Για αναφορές
  σφαλμάτων και αιτήματα λειτουργιών.)

## 🏗 Εγκατάσταση

### Windows / macOS

Download the installer for your platform from the [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest): the `.exe` on
Windows, the `.dmg` on macOS. A `.zip` that runs without installing is available
for both.

Trilium is also available through
[winget](https://github.com/microsoft/winget-pkgs)
(`winget install TriliumNext.Notes`) and
[Homebrew](https://formulae.brew.sh/cask/trilium-notes)
(`brew install --cask trilium-notes`).

### Linux

Εάν η διανομή σας περιλαμβάνεται στον παρακάτω πίνακα, χρησιμοποιήστε το πακέτο
της διανομής σας.

[![Κατάσταση του
πακέτου](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### Πρόγραμμα περιήγησης (οποιοδήποτε λειτουργικό σύστημα)

Εάν χρησιμοποιείτε εγκατάσταση διακομιστή (βλέπε παρακάτω), μπορείτε να έχετε
απευθείας πρόσβαση στο web interface (που είναι σχεδόν πανομοιότυπη με την
εφαρμογή desktop).

Επί του παρόντος υποστηρίζονται μόνο οι τελευταίες εκδόσεις του Chrome & Firefox
(και ελέγχονται).

### Κινητό

On Android, install the official app from [Google
Play](https://play.google.com/store/apps/details?id=org.triliumnotes.trilium).
It keeps a full copy of your notes on the device, works offline and syncs with a
server of the same version (see below). The APK is also attached to each
[release](https://github.com/TriliumNext/Trilium/releases/latest).

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200"></a>

<sub>Google Play and the Google Play logo are trademarks of Google LLC.</sub>

On other devices, use a mobile web browser to access the [mobile
interface](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) of a
server installation (see below).

The following third-party mobile clients are also available:

* [TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)
  – an independent native Android app
  ([repository](https://github.com/FliegendeWurst/TriliumDroid)). Its sync
  version must match the server's, so consider disabling automatic updates on
  your server while you use it.
* [Pocket Trilium](https://github.com/Nriver/pocket-trilium) – runs a complete
  Trilium instance on an Android phone, works offline and syncs with your
  server.
* [Trinote](https://apps.apple.com/us/app/trinote/id6761228249) – an open-source
  iOS client for a self-hosted Trilium server that reads and edits all note
  types and keeps notes available offline
  ([repository](https://github.com/StephenArg/Trinote),
  [Discord](https://discord.com/invite/ghjJG56EUS)).

### Coming from zadam/trilium?

Install Trilium as usual: it opens your existing data and upgrades the database
on its first start. Versions up to
[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) can still
sync with the last zadam/trilium release,
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7); later versions
cannot, so upgrade the desktop application and the server together. See
[Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading).

The Flathub version keeps its data in its sandbox and starts empty; [Desktop
Installation](https://docs.triliumnotes.org/user-guide/setup/desktop) explains
how to copy existing notes into it.

### Διακομιστής

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Συνεισφέρετε

### Μεταφράσεις

Αν είστε γηγενής ομιλητής, βοηθήστε μας να μεταφράσουμε το Trilium
κατευθυνόμενοι προς την [σελίδα
Weblate](https://hosted.weblate.org/engage/trilium/).

Εδώ είναι η κάλυψη των γλωσσών που έχουμε μέχρι στιγμής:

[Η κατάσταση των
μεταφράσεων](https://hosted.weblate.org/widget/trilium/multi-auto.svg)

### Κώδικας

Κατεβάστε το αποθετήριο, εγκαταστήστε τα απαραίτητα αρχεία χρησιμοποιώντας το
`pnpm` και στη συνέχεια εκτελέστε τον διακομιστή (είναι διαθέσιμος στο
http://localhost:8080):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Τεκμηρίωση

Κατεβάστε το αποθετήριο, εγκαταστήστε τα απαραίτητα αρχεία χρησιμοποιώντας το
`pnpm` και στη συνέχεια εκτελέστε το περιβάλλον που απαιτείται για την
επεξεργασία της τεκμηρίωσης:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Εναλλακτικά, αν έχετε εγκαταστήσει το Nix:
```shell
# Run directly
nix run .#edit-docs

# Or install to your profile
nix profile install .#edit-docs
trilium-edit-docs
```


### Δημιουργία του εκτελέσιμου αρχείου
Κατεβάστε το αποθετήριο, εγκαταστήσετε τα απαραίτητα αρχεία χρησιμοποιώντας
`pnpm ` και στη συνέχεια δημιουργήστε την εφαρμογή desktop για Windows:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Για περισσότερες λεπτομέρειες, ανατρέξτε στα [έγγραφα
development](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide).

### Developer αρχεία

Δείτε τον [οδηγό
τεκμηρίωσης](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
για λεπτομέρειες. Εάν έχετε περισσότερες ερωτήσεις, μη διστάσετε να
επικοινωνήσετε μέσω των συνδέσμων που περιγράφονται στην ενότητα «Συζητήστε μαζί
μας» παραπάνω.

## 💖 Χορηγοί

<table>
  <tr>
    <td align="center" width="25%">
      <a href="https://www.netperfect.fr">
        <img src="https://www.netperfect.fr/sites/default/files/Logo%20NetPerfect%20V4%20250px_0.png" width="64" alt="NetPerfect logo" /><br />
        <b>NetPerfect</b>
      </a>
      <br />EV certificate &amp; Windows CI
    </td>
    <td align="center" width="50%">
      <a href="https://ckeditor.com/ckeditor-5/features/">
        <img src="./logo-ck.svg" width="180" alt="CKEditor logo" /><br />
        <b>CKEditor</b>
      </a>
      <br />Premium editor features
    </td>
    <td align="center" width="25%">
      <a href="https://dosu.dev/">
        <img src="https://dosu.dev/hero-new/dosu-icon.svg" width="64" height="64" alt="Dosu logo" /><br />
        <b>Dosu</b>
      </a>
      <br />Automated GitHub support
    </td>
  </tr>
</table>

## 👏 Shoutouts

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* [Sarah Hussein](https://github.com/Sarah-Hussein) για τη σχεδίαση του
  εικονιδίου της εφαρμογής.
* [nriver](https://github.com/nriver) για το έργο του σχετικά με τη
  διεθνοποίηση.
* [Thomas Frei](https://github.com/thfrei) για το αρχικό έργο του στον Καμβά.
* [Tabler Icons](https://tabler.io/icons) για τα εικονίδια συστήματος.
*   The application icons in the import dialog are from:
    *   [Material Design Icons](https://pictogrammers.com/library/mdi/) for
        OneNote, Google Keep, Evernote.
    *   [Font Awesome](https://fontawesome.com/) for Notion, Obsidian.
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) for Anytype.
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes (public domain).
*  The LLM provider icons are from [Lobe Icons](https://lobehub.com/icons).

Το Trilium δεν θα ήταν εφικτό χωρίς τις τεχνολογίες πίσω από αυτό:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - ο οπτικός συντάκτης πίσω
  από σημειώσεις κειμένου.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - επεξεργαστής κώδικα
  με υποστήριξη για τεράστιο αριθμό γλωσσών.
* [Mermaid](https://github.com/mermaid-js/mermaid) - renders the diagrams of
  Mermaid notes; its parsers are the model for their syntax highlighting.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - the base of the Mermaid syntax highlighting.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - ο άπειρος πίνακας που
  χρησιμοποιείται στις σημειώσεις του Καμβά.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - παροχή της
  λειτουργικότητας του χάρτη μυαλού.
* [Leaflet](https://github.com/Leaflet/Leaflet) - για την απόδοση γεωγραφικών
  χαρτών.
* [Tabulator](https://github.com/olifolkerd/tabulator) - για τον διαδραστικό
  πίνακα που χρησιμοποιείται στις συλλογές.
* [FancyTree](https://github.com/mar10/fancytree) - πλούσια βιβλιοθήκη δέντρων
  χωρίς πραγματικό ανταγωνισμό.

## 🤝 Υποστήριξη

Το Trilium δημιουργείται και συντηρείται με [εκατοντάδες ώρες
εργασίας](https://github.com/TriliumNext/Trilium/graphs/commit-activity). Η
υποστήριξή σας το διατηρεί ανοιχτού κώδικα, βελτιώνει τις δυνατότητες και
καλύπτει κόστη όπως η φιλοξενία.

Εξετάστε το ενδεχόμενο να υποστηρίξετε τον κύριο προγραμματιστή
([eliandoran](https://github.com/eliandoran)) της εφαρμογής μέσω:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee]

## 🔑 Άδεια

Copyright 2017-2026 zadam, Elian Doran, and other contributors

Αυτό το πρόγραμμα είναι δωρεάν λογισμικό: μπορείτε να το αναδιανέμετε ή/και να
το τροποποιήσετε υπό τους όρους της GNU Affero Γενική Άδεια Δημόσιας Χρήσης,
όπως δημοσιεύεται από το Ίδρυμα Ελεύθερου Λογισμικού, είτε έκδοση 3 της άδειας,
είτε (κατ' επιλογή σας) οποιαδήποτε μεταγενέστερη έκδοση.
