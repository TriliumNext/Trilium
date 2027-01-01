# Trilium Notes

[![Ultima
versione](https://img.shields.io/github/v/release/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/releases/latest)
[![Download da GitHub (tutte le risorse, tutte le
versioni)](https://img.shields.io/github/downloads/triliumnext/trilium/total)](https://github.com/TriliumNext/Trilium/releases)
[![Pull da Docker](https://img.shields.io/docker/pulls/triliumnext/trilium)]
(https://hub.docker.com/r/triliumnext/trilium)
[![Licenza](https://img.shields.io/github/license/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/blob/main/LICENSE)
[![Sponsor
GitHub](https://img.shields.io/github/sponsors/eliandoran)](https://github.com/sponsors/eliandoran)
[![Mecenati
LiberaPay](https://img.shields.io/liberapay/patrons/ElianDoran)](https://liberapay.com/ElianDoran)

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

Trilium Notes (talvolta scritto erroneamente "Trillium Notes") è un'applicazione
gratuita, open source e multipiattaforma per la creazione di note gerarchiche,
pensata per la creazione di ampie basi di conoscenza personali.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./app-dark.png">
  <img src="./app.png" alt="Trilium on the desktop and on a phone" width="1000">
</picture>

## ⏬ Scarica
- [Latest release](https://github.com/TriliumNext/Trilium/releases/latest) –
  versione stabile, consigliata per la maggior parte degli utenti.
- [Nightly build](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  versione di sviluppo instabile, aggiornata quotidianamente con le ultime
  funzionalità e correzioni.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 Documentazione

**Vedi tutta la documentazione su
[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

La nostra documentazione è disponibile in diversi formati:
- **Documentazione online**: consulta la documentazione completa all'indirizzo
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)
- **Guida in-app**: premi `F1` all'interno di Trilium per accedere alla stessa
  documentazione direttamente nell'applicazione
- **GitHub**: consulta la [Guida utente](./User%20Guide/User%20Guide/) in questo
  repository

### Collegamenti rapidi
- [Guida introduttiva](https://docs.triliumnotes.org/)
- [Istruzioni per
  l'installazione](https://docs.triliumnotes.org/user-guide/setup)
- [Configurazione
  Docker](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Aggiornamento di
  Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [Concetti e caratteristiche di
  base](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 Caratteristiche

* Le note possono essere organizzate in un albero di profondità arbitraria, e
  una singola nota può essere inserita in più punti dell'albero (vedi
  [clonazione](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning))
* Editor di testo WYSIWYG avanzato [text
  editor](https://docs.triliumnotes.org/user-guide/note-types/text) con tabelle,
  immagini, [math](https://docs.triliumnotes.org/user-guide/note-types/text) e
  [autoformattazione](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
  Markdown
* Un tipo di nota per ogni tipo di contenuto:
  [codice](https://docs.triliumnotes.org/user-guide/note-types/code) con
  evidenziazione della sintassi,
  [Markdown](https://docs.triliumnotes.org/user-guide/note-types/markdown),
  [fogli di
  calcolo](https://docs.triliumnotes.org/user-guide/note-types/spreadsheets),
  [diagrammi
  Mermaid](https://docs.triliumnotes.org/user-guide/note-types/mermaid-diagrams),
  disegni [canvas](https://docs.triliumnotes.org/user-guide/note-types/canvas)
  basati su [Excalidraw](https://excalidraw.com/), [mappe
  mentali](https://docs.triliumnotes.org/user-guide/note-types/mindmap),
  [scrittura a
  mano](https://docs.triliumnotes.org/user-guide/note-types/handwriting), [mappe
  relazionali](https://docs.triliumnotes.org/user-guide/note-types/relation-map)
  e [mappe di
  note](https://docs.triliumnotes.org/user-guide/note-types/note-map), oltre a
  file con un [visualizzatore
  PDF](https://docs.triliumnotes.org/user-guide/note-types/file/pdf) integrato
* [Raccolte](https://docs.triliumnotes.org/user-guide/collections) mostrano un
  gruppo di note sotto forma di
  [calendario](https://docs.triliumnotes.org/user-guide/collections/calendar),
  [tabella](https://docs.triliumnotes.org/user-guide/collections/table),
  [bacheca
  Kanban](https://docs.triliumnotes.org/user-guide/collections/kanban-board),
  [elenco di
  attività](https://docs.triliumnotes.org/user-guide/collections/task-list) con
  date di scadenza e promemoria, [mappa
  geografica](https://docs.triliumnotes.org/user-guide/collections/geomap) con
  segnalini di posizione e tracciati GPX, oppure
  [presentazione](https://docs.triliumnotes.org/user-guide/collections/presentation)
* Navigazione veloce e facile tra le note, ricerca full-text e ancoraggio delle
  note
* Senza soluzione di continuità [nota
  versione](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* Nota
  [attributi](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  può essere utilizzato per l'organizzazione delle note, l'esecuzione di query e
  lo [scripting](https://docs.triliumnotes.org/user-guide/scripts) avanzato
* [Assistente IA](https://docs.triliumnotes.org/user-guide/llm) opzionale che
  opera sulle tue note con il fornitore di tua scelta, compresi i modelli in
  esecuzione sul tuo hardware, e un [server
  MCP](https://docs.triliumnotes.org/user-guide/llm/mcp) per strumenti di IA
  esterni
* Interfaccia utente tradotta in molte lingue dalla comunità
* Integrazione diretta [OpenID e
  TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa) per un
  accesso più sicuro
* [Sincronizzazione](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  con server di sincronizzazione self-hosted
  * esistono [servizi di terze parti per l'hosting del server di
    sincronizzazione](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [Condivisione](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (pubblicazione) di note su Internet pubblicamente
* Crittografia forte
  [note](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
  con granularità per singola nota
* [Scripting](https://docs.triliumnotes.org/user-guide/scripts) - vedi [Esempi
  avanzati](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* [REST API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) per
  l'automazione
* Ottima scalabilità sia in termini di usabilità che di prestazioni fino a oltre
  100.000 note
* Applicazione desktop, app per Android e un [frontend
  mobile](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
  ottimizzato per il touch, per smartphone e tablet
* Tema scuro integrato
  (https://docs.triliumnotes.org/user-guide/concepts/themes), supporto per temi
  utente
* [Importazione](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  da OneNote, Notion, Evernote, Google Keep, Obsidian e altri, [importazione ed
  esportazione in formato
  Markdown](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)
  e [stampa ed esportazione in
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* [Web Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper) per
  salvare facilmente i contenuti web
* Interfaccia utente personalizzabile (pulsanti della barra laterale, widget
  definiti dall'utente, ...)
* [Metriche](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics),
  insieme a una dashboard Grafana.

✨ Dai un'occhiata alle seguenti risorse e comunità di terze parti per scoprire
altre chicche relative a Trilium:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) per temi, script,
  plugin e altro di terze parti.
- [TriliumRocks!](https://trilium.rocks/) per tutorial, guide e molto altro
  ancora.

## 💬 Discuti con noi

Non esitare a partecipare alle nostre conversazioni ufficiali. Ci piacerebbe
conoscere le tue opinioni su funzionalità, suggerimenti o problemi!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Per discussioni
  sincronizzate.)
  - La stanza Matrix `Generale` è anche collegata a
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [Discussioni su GitHub](https://github.com/TriliumNext/Trilium/discussions)
  (Per discussioni asincrone.)
- [Problemi su GitHub](https://github.com/TriliumNext/Trilium/issues) (Per
  segnalazioni di bug e richieste di funzionalità.)

## 🏗 Installazione

### Windows / macOS

Scarica il programma di installazione per la tua piattaforma dalla [pagina
dell'ultima versione](https://github.com/TriliumNext/Trilium/releases/latest):
il file `.exe` su Windows, il file `.dmg` su macOS. Per entrambe le piattaforme
è disponibile un file `.zip` che funziona senza bisogno di installazione.

Trilium è disponibile anche tramite
[winget](https://github.com/microsoft/winget-pkgs)
(`winget install TriliumNext.Notes`) e
[Homebrew](https://formulae.brew.sh/cask/trilium-notes)
(`brew install --cask trilium-notes`).

### Linux

Se la tua distribuzione è elencata nella tabella sottostante, utilizza il
pacchetto della tua distribuzione.

[![Stato del
Packaging](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

La [pagina dell'ultima
versione](https://github.com/TriliumNext/Trilium/releases/latest) contiene anche
pacchetti `.deb` e `.rpm`, un'AppImage e un file `.zip` che funziona senza
bisogno di installazione.

### Browser (qualsiasi sistema operativo)

Se utilizzi un'installazione server (vedi sotto), puoi accedere direttamente
all'interfaccia web (che è quasi identica all'applicazione desktop).

Attualmente sono supportate (e testate) solo le ultime versioni di Chrome e
Firefox.

### Cellulare

Su Android, installa l'app ufficiale da [Google
Play](https://play.google.com/store/apps/details?id=org.triliumnotes.trilium).
L'app conserva una copia completa delle tue note sul dispositivo, funziona
offline e si sincronizza con un server della stessa versione (vedi sotto). L'APK
è inoltre allegato a ogni
[versione](https://github.com/TriliumNext/Trilium/releases/latest).

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200"></a>

<sub>Google Play e il logo di Google Play sono marchi registrati di Google
LLC.</sub>

Su altri dispositivi, utilizzare un browser web mobile per accedere
all'[interfaccia
mobile](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) di
un'installazione server (vedi sotto).

Sono disponibili anche i seguenti client mobili di terze parti:

* [TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)
  – un'app Android nativa indipendente
  ([repository](https://github.com/FliegendeWurst/TriliumDroid)). La sua
  versione di sincronizzazione deve corrispondere a quella del server, quindi
  valuta la possibilità di disattivare gli aggiornamenti automatici sul tuo
  server mentre la utilizzi.
* [Pocket Trilium](https://github.com/Nriver/pocket-trilium) – esegue un'istanza
  completa di Trilium su uno smartphone Android, funziona offline e si
  sincronizza con il tuo server.
* [Trinote](https://apps.apple.com/us/app/trinote/id6761228249) – un client iOS
  open source per un server Trilium self-hosted che consente di leggere e
  modificare tutti i tipi di note e di renderle disponibili anche offline
  ([repository](https://github.com/StephenArg/Trinote),
  [Discord](https://discord.com/invite/ghjJG56EUS)).

### Arrivi da Zadam/Trilium?

Installa Trilium come di consueto: al primo avvio, il programma aprirà i dati
esistenti e aggiornerà il database. Le versioni fino alla
[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) possono
ancora sincronizzarsi con l'ultima versione di zadam/trilium, la
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7); le versioni
successive non possono farlo, quindi aggiorna contemporaneamente l'applicazione
desktop e il server. Consulta la sezione [Aggiornamento di
Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading).

La versione Flathub conserva i propri dati nella propria sandbox e si avvia
vuota; la pagina [Installazione su
desktop](https://docs.triliumnotes.org/user-guide/setup/desktop) spiega come
copiarvi le note esistenti.

### Server

Per installare Trilium sul proprio server (anche tramite Docker da
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)), seguire [la
documentazione relativa all'installazione su
server](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Contribuire

### Traduzioni

Se sei un madrelingua, aiutaci a tradurre Trilium visitando la nostra [pagina
Weblate](https://hosted.weblate.org/engage/trilium/).

Ecco le lingue attualmente disponibili:

[![Stato della
traduzione](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Codice

Scarica il repository, installa le dipendenze utilizzando `pnpm` e quindi avvia
il server (disponibile all'indirizzo http://localhost:8080):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Documentazione

Scarica il repository, installa le dipendenze utilizzando `pnpm` e quindi esegui
l'ambiente necessario per modificare la documentazione:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

In alternativa, se hai installato Nix:
```shell
# Run directly
nix run .#edit-docs

# Or install to your profile
nix profile install .#edit-docs
trilium-edit-docs
```


### Compilare l'eseguibile
Scarica la repository, installa le dipendenze eseguendo `pnpm` e compila
l'applicazione desktop per Windows:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Per più dettagli, consulta la [documentazione di
sviluppo](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide).

### Documentazione per sviluppatori

Visualizza la [guida sulla
documentazione](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
per i dettagli. Se hai altre domande, sentiti libero di contattarci tramite i
collegamenti presenti nella precedente sezione "Discuti con noi".

## 💖 Sponsors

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

## 👏 Riconoscimenti

* [zadam](https://github.com/zadam) per l'ideazione e la realizzazione
  dell'applicazione, nonché per aver affidato il progetto alla comunità.
* [Sarah Hussein](https://github.com/Sarah-Hussein) per il design della icona
  della applicazione.
* [nriver](https://github.com/nriver) per il suo lavoro
  sull'internazionalizzazione.
* [Thomas Frei](https://github.com/thfrei) per il suo lavoro originale sul
  canvas.
* [Tabler Icons](https://tabler.io/icons) per le icone della barra delle
  applicazioni.
*   Le icone delle applicazioni presenti nella finestra di dialogo di
    importazione provengono da:
    *   [Material Design Icons](https://pictogrammers.com/library/mdi/) per
        OneNote, Google Keep, Evernote.
    *   [Font Awesome](https://fontawesome.com/) per Notion, Obsidian.
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) per Anytype.
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        per Samsung Notes (di pubblico dominio).
*  Le icone dei fornitori di corsi LLM provengono da [Lobe
   Icons](https://lobehub.com/icons).

Trilium non sarebbe possibile senza le tecnologie che lo supportano:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - l'editor visivo alla
  base delle note di testo.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - editor di codice con
  supporto per un'ampia gamma di linguaggi.
* [Mermaid](https://github.com/mermaid-js/mermaid) - genera i diagrammi delle
  note Mermaid; i suoi parser fungono da modello per l'evidenziazione della
  sintassi.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - la base dell'evidenziazione sintattica di Mermaid.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - la lavagna infinita
  utilizzata nelle note di Canvas.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - fornendo la
  funzionalità di mappa mentale.
* [Leaflet](https://github.com/Leaflet/Leaflet) - per la rappresentazione di
  mappe geografiche.
* [Tabulator](https://github.com/olifolkerd/tabulator) - per la tabella
  interattiva utilizzata nelle raccolte.
* [FancyTree](https://github.com/mar10/fancytree) - libreria ad albero ricca di
  funzionalità senza reale concorrenza.

## 🤝 Supporto

Trilium è realizzato e gestito con [hundreds of hours of
work](https://github.com/TriliumNext/Trilium/graphs/commit-activity). Il tuo
sostegno contribuisce a mantenerlo open source, a migliorarne le funzionalità e
a coprire i costi, come quelli di hosting.

Considera la possibilità di sostenere lo sviluppatore principale
([eliandoran](https://github.com/eliandoran)) dell'applicazione tramite:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Licenza

Copyright 2017-2026 zadam, Elian Doran e altri collaboratori

Questo programma è software libero: è possibile redistribuirlo e/o modificarlo
nei termini della GNU Affero General Public License come pubblicata dalla Free
Software Foundation, sia la versione 3 della Licenza, o (a propria scelta)
qualsiasi versione successiva.
