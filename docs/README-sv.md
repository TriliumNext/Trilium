# Trilium Notes

[![Senaste
utgåvan](https://img.shields.io/github/v/release/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/releases/latest)
[![GitHub-nedladdningar (alla resurser, alla
utgåvor)](https://img.shields.io/github/downloads/triliumnext/trilium/total)](https://github.com/TriliumNext/Trilium/releases)
[![Docker-hämtningar](https://img.shields.io/docker/pulls/triliumnext/trilium)](https://hub.docker.com/r/triliumnext/trilium)
[![Licens](https://img.shields.io/github/license/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/blob/main/LICENSE)
[![GitHub
Sponsors](https://img.shields.io/github/sponsors/eliandoran)](https://github.com/sponsors/eliandoran)
[![LiberaPay-patroner](https://img.shields.io/liberapay/patrons/ElianDoran)](https://liberapay.com/ElianDoran)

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

Trilium Notes (ibland felstavat ”Trillium Notes”) är ett fritt och
plattformsoberoende program för hierarkiska anteckningar med fokus på stora
personliga kunskapsbaser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./app-dark.png">
  <img src="./app.png" alt="Trilium on the desktop and on a phone" width="1000">
</picture>

## ⏬ Ladda ner
- [Senaste utgåvan](https://github.com/TriliumNext/Trilium/releases/latest) –
  stabil version som rekommenderas för de flesta användare.
- [Nattbygge](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  instabil utvecklingsversion som uppdateras dagligen med de senaste
  funktionerna och rättningarna.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 Dokumentation

**Läs mer i vår omfattande dokumentation på
[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

Vår dokumentation är tillgänglig i flera format:
- **Webbdokumentation**: Läs hela dokumentationen på
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)
- **Hjälp i appen**: Tryck på `F1` i Trilium för att läsa samma dokumentation
  direkt i programmet
- **GitHub**: Läs [användarhandboken](./User%20Guide/User%20Guide/) i det här
  kodförrådet

### Snabblänkar
- [Snabbstartsguide](https://docs.triliumnotes.org/)
- [Installationsanvisning](https://docs.triliumnotes.org/user-guide/setup)
- [Docker-konfiguration](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Uppgradera Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [Grundläggande koncept och
  funktioner](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 Funktioner

* Anteckningar kan ordnas i ett träd med valfritt djup, och en enda anteckning
  kan placeras på flera ställen i trädet (se
  [kloning](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning))
* Avancerad visuell
  [textredigerare](https://docs.triliumnotes.org/user-guide/note-types/text) med
  tabeller, bilder,
  [matematik](https://docs.triliumnotes.org/user-guide/note-types/text) och
  [automatisk
  formatering](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
  av Markdown
* En anteckningstyp för varje slags innehåll.
  [Kod](https://docs.triliumnotes.org/user-guide/note-types/code) med
  syntaxmarkering,
  [Markdown](https://docs.triliumnotes.org/user-guide/note-types/markdown),
  [kalkylblad](https://docs.triliumnotes.org/user-guide/note-types/spreadsheets),
  [Mermaid-diagram](https://docs.triliumnotes.org/user-guide/note-types/mermaid-diagrams),
  [ritningar](https://docs.triliumnotes.org/user-guide/note-types/canvas)
  baserade på [Excalidraw](https://excalidraw.com/),
  [tankekartor](https://docs.triliumnotes.org/user-guide/note-types/mindmap),
  [handstil](https://docs.triliumnotes.org/user-guide/note-types/handwriting),
  [relationskartor](https://docs.triliumnotes.org/user-guide/note-types/relation-map)
  och
  [anteckningskartor](https://docs.triliumnotes.org/user-guide/note-types/note-map),
  samt filer med en inbyggd
  [PDF-visare](https://docs.triliumnotes.org/user-guide/note-types/file/pdf)
* [Samlingar](https://docs.triliumnotes.org/user-guide/collections) visar en
  grupp anteckningar som en
  [kalender](https://docs.triliumnotes.org/user-guide/collections/calendar), en
  [tabell](https://docs.triliumnotes.org/user-guide/collections/table), en
  [Kanban-tavla](https://docs.triliumnotes.org/user-guide/collections/kanban-board),
  en
  [uppgiftslista](https://docs.triliumnotes.org/user-guide/collections/task-list)
  med förfallodatum och påminnelser, en [geografisk
  karta](https://docs.triliumnotes.org/user-guide/collections/geomap) med
  platsmarkörer och GPX-spår eller en
  [presentation](https://docs.triliumnotes.org/user-guide/collections/presentation)
* Snabb och enkel [navigering mellan
  anteckningar](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  fulltextsökning och [funktion för att lyfta fram
  anteckningar](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* Smidig [versionshantering av
  anteckningar](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* Anteckningarnas
  [attribut](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  kan användas för att organisera och söka i anteckningar samt för avancerad
  [skriptning](https://docs.triliumnotes.org/user-guide/scripts)
* Valfri [AI-assistent](https://docs.triliumnotes.org/user-guide/llm) som
  arbetar med dina anteckningar via valfri leverantör, även modeller på din egen
  utrustning, samt en
  [MCP-server](https://docs.triliumnotes.org/user-guide/llm/mcp) för externa
  AI-verktyg
* Gränssnittet översätts till många språk av gemenskapen
* Direkt [integration med OpenID och
  TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa) för säkrare
  inloggning
* [Synkronisering](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  med en egenhostad synkroniseringsserver
  * det finns [tjänster från tredje part som är värdar för
    synkroniseringsservrar](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [Dela](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (publicera) anteckningar på internet
* Stark [kryptering av
  anteckningar](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
  med inställning per anteckning
* [Skriptning](https://docs.triliumnotes.org/user-guide/scripts) – se
  [avancerade
  exempel](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* [REST API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) för
  automatisering
* Fungerar väl vad gäller både användbarhet och prestanda med över 100 000
  anteckningar
* Skrivbordsapp, Android-app och ett beröringsanpassat
  [mobilgränssnitt](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
  för smarttelefoner och surfplattor
* Inbyggt [mörkt
  tema](https://docs.triliumnotes.org/user-guide/concepts/themes), stöd för egna
  teman
* [Importera](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  från bland annat OneNote, Notion, Evernote, Google Keep och Obsidian,
  [importera och exportera
  Markdown](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)
  samt [skriv ut och exportera till
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* [Web Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper) för
  att enkelt spara webbinnehåll
* Anpassningsbart gränssnitt (knappar i sidofältet, egna widgetar med mera)
* [Mätvärden](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics),
  tillsammans med en Grafana-instrumentpanel.

✨ Fler Trilium-resurser och gemenskaper från tredje part

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) för teman,
  skript, insticksmoduler och annat från tredje part.
- [TriliumRocks!](https://trilium.rocks/) för självstudier, guider och mycket
  mer.

## 💬 Diskutera med oss

Delta gärna i våra officiella samtal. Vi vill gärna höra vilka funktioner du
önskar och vilka förslag eller problem du har!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (för direktsamtal.)
  - Matrix-rummet `General` är också kopplat till
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [GitHub Discussions](https://github.com/TriliumNext/Trilium/discussions) (för
  diskussioner i eget tempo.)
- [GitHub Issues](https://github.com/TriliumNext/Trilium/issues) (för
  felrapporter och funktionsönskemål.)

## 🏗 Installation

### Windows / macOS

Hämta installationsprogrammet för din plattform från [sidan för senaste
utgåvan](https://github.com/TriliumNext/Trilium/releases/latest). Välj `.exe`
för Windows eller `.dmg` för macOS. För båda finns även en `.zip` som kan köras
utan installation.

Trilium finns också via [winget](https://github.com/microsoft/winget-pkgs)
(`winget install TriliumNext.Notes`) och
[Homebrew](https://formulae.brew.sh/cask/trilium-notes)
(`brew install --cask trilium-notes`).

### Linux

Om din distribution finns i tabellen nedan använder du distributionens paket.

[![Paketstatus](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

På [sidan för senaste
utgåvan](https://github.com/TriliumNext/Trilium/releases/latest) finns även
`.deb`- och `.rpm`-paket, en AppImage och en `.zip` som kan köras utan
installation.

### Webbläsare (alla operativsystem)

Om du använder en serverinstallation (se nedan) kan du öppna webbgränssnittet
direkt. Det är nästan identiskt med skrivbordsappen.

Endast de senaste versionerna av Chrome och Firefox stöds och testas för
närvarande.

### Mobil

På Android installerar du den officiella appen från [Google
Play](https://play.google.com/store/apps/details?id=org.triliumnotes.trilium).
Den behåller en fullständig kopia av dina anteckningar på enheten, fungerar
offline och synkroniserar med en server av samma version (se nedan). APK-filen
bifogas också varje
[utgåva](https://github.com/TriliumNext/Trilium/releases/latest).

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200"></a>

<sub>Google Play och Google Play-logotypen är varumärken som tillhör Google
LLC.</sub>

På andra enheter kan du använda en mobil webbläsare för att nå
[mobilgränssnittet](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
i en serverinstallation (se nedan).

Det finns också följande mobilklienter från tredje part

* [TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)
  – en fristående inbyggd Android-app
  ([kodförråd](https://github.com/FliegendeWurst/TriliumDroid)).
  Synkroniseringsversionen måste stämma med serverns, så överväg att stänga av
  automatiska uppdateringar på servern medan du använder den.
* [Pocket Trilium](https://github.com/Nriver/pocket-trilium) – kör en
  fullständig Trilium-instans på en Android-telefon, fungerar offline och
  synkroniserar med din server.
* [Trinote](https://apps.apple.com/us/app/trinote/id6761228249) – en öppen
  iOS-klient för en egenhostad Trilium-server som läser och redigerar alla
  anteckningstyper och gör dem tillgängliga offline
  ([kodförråd](https://github.com/StephenArg/Trinote),
  [Discord](https://discord.com/invite/ghjJG56EUS)).

### Kommer du från zadam/trilium?

Installera Trilium som vanligt. Det öppnar dina befintliga data och uppgraderar
databasen vid första starten. Versioner till och med
[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) kan
fortfarande synkronisera med den sista utgåvan av zadam/trilium,
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7). Senare
versioner kan inte det, så uppgradera skrivbordsappen och servern samtidigt. Se
[Uppgradera Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading).

Flathub-versionen lagrar sina data i en sandlåda och är tom från början.
[Skrivbordsinstallation](https://docs.triliumnotes.org/user-guide/setup/desktop)
beskriver hur du kopierar in befintliga anteckningar.

### Server

För att installera Trilium på din egen server (även via Docker från [Docker
Hub](https://hub.docker.com/r/triliumnext/trilium)) följer du [dokumentationen
för serverinstallation](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Bidra

### Översättningar

Om du har språket som modersmål kan du hjälpa till att översätta Trilium på vår
[Weblate-sida](https://hosted.weblate.org/engage/trilium/).

Så här långt täcker våra översättningar följande språk:

[![Översättningsstatus](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Kod

Hämta kodförrådet, installera beroendena med `pnpm` och kör sedan servern
(tillgänglig på http://localhost:8080):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Dokumentation

Hämta kodförrådet, installera beroendena med `pnpm` och starta sedan miljön som
krävs för att redigera dokumentationen:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Om du har Nix installerat kan du också göra så här
```shell
# Kör direkt
nix run .#edit-docs

# Eller installera i din profil
nix profile install .#edit-docs
trilium-edit-docs
```


### Bygga den körbara filen
Hämta kodförrådet, installera beroendena med `pnpm` och bygg sedan
skrivbordsappen för Windows:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Mer information finns i
[utvecklingsdokumentationen](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide).

### Utvecklardokumentation

Läs
[dokumentationsguiden](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
för detaljer. Om du har fler frågor kan du använda länkarna i avsnittet ”Delta i
samtalet” ovan.

## 💖 Sponsorer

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

## 👏 Tack till

* [zadam](https://github.com/zadam) för programmets ursprungliga koncept och
  implementation samt för att ha lämnat över projektet till gemenskapen.
* [Sarah Hussein](https://github.com/Sarah-Hussein) för utformningen av
  appikonen.
* [nriver](https://github.com/nriver) för arbetet med internationalisering.
* [Thomas Frei](https://github.com/thfrei) för det ursprungliga arbetet med
  Canvas.
* [Tabler Icons](https://tabler.io/icons) för ikonerna i systemfältet.
*   Appikonerna i importdialogen kommer från
    *   [Material Design Icons](https://pictogrammers.com/library/mdi/) för
        OneNote, Google Keep och Evernote.
    *   [Font Awesome](https://fontawesome.com/) för Notion och Obsidian.
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) för Anytype.
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        för Samsung Notes (allmän egendom).
*  Ikonerna för LLM-leverantörerna kommer från [Lobe
   Icons](https://lobehub.com/icons).

Trilium vore inte möjligt utan tekniken bakom det:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) – den visuella redigeraren
  för textanteckningar.
* [CodeMirror](https://github.com/codemirror/CodeMirror) – kodredigerare med
  stöd för ett stort antal språk.
* [Mermaid](https://github.com/mermaid-js/mermaid) – visar diagrammen i
  Mermaid-anteckningar. Dess tolkar ligger till grund för syntaxmarkeringen.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  – grunden för syntaxmarkeringen i Mermaid.
* [Excalidraw](https://github.com/excalidraw/excalidraw) – den oändliga ritytan
  i Canvas-anteckningar.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) – ger stöd för
  tankekartor.
* [Leaflet](https://github.com/Leaflet/Leaflet) – för att visa geografiska
  kartor.
* [Tabulator](https://github.com/olifolkerd/tabulator) – för den interaktiva
  tabellen i samlingar.
* [FancyTree](https://github.com/mar10/fancytree) – funktionsrikt trädbibliotek
  utan någon egentlig konkurrent.

## 🤝 Stöd

Trilium byggs och underhålls med [hundratals timmars
arbete](https://github.com/TriliumNext/Trilium/graphs/commit-activity). Ditt
stöd håller projektet öppet, förbättrar funktionerna och täcker kostnader som
webbhotell.

Överväg att stödja appens huvudsakliga utvecklare
([eliandoran](https://github.com/eliandoran)) via

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Licens

Upphovsrätt 2017–2026 zadam, Elian Doran och övriga bidragsgivare

Det här programmet är fri programvara. Du får vidaredistribuera och/eller ändra
det enligt villkoren i GNU Affero General Public License, som publiceras av Free
Software Foundation, antingen version 3 av licensen eller, om du föredrar det,
en senare version.
