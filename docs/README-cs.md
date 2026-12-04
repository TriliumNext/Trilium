# Trilium Notes

![GitHub Sponsors](https://img.shields.io/github/sponsors/eliandoran)
![LiberaPay patrons](https://img.shields.io/liberapay/patrons/ElianDoran)\
![Docker Pulls](https://img.shields.io/docker/pulls/triliumnext/trilium)
![GitHub Downloads (all assets, all
releases)](https://img.shields.io/github/downloads/triliumnext/trilium/total)\
[![Translation
status](https://hosted.weblate.org/widget/trilium/svg-badge.svg)](https://hosted.weblate.org/engage/trilium/)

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

Trilium Notes je open-source, cross-platform aplikace pro hierarchiální psaní
poznámek.

Looking for "Trillium Notes"? The project's canonical spelling is "Trilium
Notes", with one `l`.

<img src="./app.png" alt="Trilium Screenshot" width="1000">

## ⏬ Stáhnout
- [Nejnovější verze](https://github.com/TriliumNext/Trilium/releases/latest) –
  stabilní verze, doporučena pro většinu uživatelů.
- [Nightly build](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  nestabilní vývojová verze, denně aktualizovaná o nejnovější funkce a opravy.

## 📚 Dokumentace

**Navštivte naši rozsáhlou dokumentaci na
[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

Naše dokumenatce je dostupná ve vícero formátech:
- **Online dokumentace**: Prohlédněte si kompletní dokumentaci na
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)
- **Pomoc v aplikaci**: V Trilium stiskněte `F1`, pro přístup k stejné
  dokumentaci přímo v aplikaci
- **GitHub**: Projděte si [Uživatelskou příručku](./User%20Guide/User%20Guide/)
  v tomto repozitáři

### Rychlé odkazy
- [Návod pro začátečníky](https://docs.triliumnotes.org/)
- [Pokyny pro instalaci](https://docs.triliumnotes.org/user-guide/setup)
- [Nastavení
  Dockeru](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Aktualizování
  TriliumNext](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [Základní pojmy a
  funkce](https://docs.triliumnotes.org/user-guide/concepts/notes)
- [Vzory osobní znalostní
  báze](https://docs.triliumnotes.org/user-guide/misc/patterns-of-personal-knowledge)

## 🎁 Funkce

* Poznámky lze uspořádat do libovolně hlubokého stromu. Jedna poznámka může být
  umístěna na více místech ve stromu (viz
  [klonování](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning))
* Bohatý editor poznámek WYSIWYG zahrnující např. tabulky, obrázky a
  [math](https://docs.triliumnotes.org/user-guide/note-types/text) s
  automatickým formátováním
  [autoformat](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
* Podpora pro úpravy [poznámek se zdrojovým
  kódem](https://docs.triliumnotes.org/user-guide/note-types/code), včetně
  zvýraznění syntaxe
* Rychlá a snadná [navigace mezi
  poznámkami](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  vyhledávání v plném textu a [zvedání
  poznámek](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* Bezproblémová [poznámka k
  verzím](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* Poznámka
  [atributy](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  lze použít pro organizaci poznámek, dotazování a pokročilé
  [skriptování](https://docs.triliumnotes.org/user-guide/scripts)
* Uživatelské rozhraní je k dispozici v angličtině, češtině, němčině,
  španělštině, francouzštině, rumunštině a čínštině (zjednodušené a tradiční)
* Přímá integrace [OpenID a
  TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa) pro
  bezpečnější přihlášení
* [Synchronizace](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  s vlastním synchronizačním serverem
  * existují [služby třetích stran pro hostování synchronizačních
    serverů](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [Sdílení](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (zveřejňování) poznámek na veřejném internetu
* Silné [šifrování
  poznámek](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
  s granularitou na úrovni jednotlivých poznámek
* Náčrt diagramů na základě [Excalidraw](https://excalidraw.com/) (poznámka typu
  „plátno“)
* [Mapy vazeb](https://docs.triliumnotes.org/user-guide/note-types/relation-map)
  a [Poznámka/mapa
  odkazů](https://docs.triliumnotes.org/user-guide/note-types/note-map) pro
  vizualizaci poznámek a jejich vazeb
* Myšlenkové mapy založené na [Mind Elixir](https://docs.mind-elixir.com/)
* [Geo mapy](https://docs.triliumnotes.org/user-guide/collections/geomap) s
  lokalizačními značkami a trasami GPX
* [Skriptování](https://docs.triliumnotes.org/user-guide/scripts) – viz
  [Pokročilé
  ukázky](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* [REST API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) pro
  automatizaci
* Dobře škálovatelný jak z hlediska použitelnosti, tak výkonu až do 100 000
  poznámek
* Optimalizované pro dotykové ovládání [mobilní
  rozhraní](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) pro
  smartphony a tablety
* Vestavěný [tmavý
  motiv](https://docs.triliumnotes.org/user-guide/concepts/themes), podpora
  uživatelských motivů
* [Evernote](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps/evernote.html)
  a [import & export
  Markdown](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)
* [Webový výstřižek](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
  pro snadné ukládání webového obsahu
* Přizpůsobitelné UI (tlačítka bočního panelu, uživatelsky definované widgety,
  ...)
* [Metriky](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics)
  spolu s Grafana Dashboard.

✨ Podívejte se na následující externí zdroje/komunity pro další vychytávky
související s TriliumNext:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) pro externí
  motivy, skripty, pluginy a další.
- [TriliumRocks!](https://trilium.rocks/) pro návody, průvodce a mnohem více.

## ❓Proč TriliumNext?

Původní vývojář Trilium ([Zadam](https://github.com/zadam)) štědře předal
repozitář Trilium komunitnímu projektu, který sídlí na
https://github.com/TriliumNext

### ⬆️Migrujete ze Zadam/Trilium?

Neexistují žádné speciální kroky pro migraci z instance zadam/Trilium na
instanci TriliumNext/Trilium. Jednoduše si [ nainstalujte
TriliumNext/Trilium](#-installation) jako obvykle a použije vaši stávající
databázi.

Verze až do
[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) včetně
jsou kompatibilní s nejnovější verzí zadam/trilium
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7). Jakékoli
pozdější verze TriliumNext/Trilium mají zvýšené verze synchronizace, což brání
přímé migraci.

## 💬 Diskutujte s námi

Nebojte se připojit k našim oficiálním konverzationím. Rádi uslyšíme vaše nápady
na funkce, návrhy nebo problémy!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Pro synchronní
  diskuse.)
  - Pokoj Matrix `General` je také propojen s
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [Github Discussions](https://github.com/TriliumNext/Trilium/discussions) (Pro
  asynchronní diskuse.)
- [Github Issues](https://github.com/TriliumNext/Trilium/issues) (Pro hlášení
  chyb a požadavky na funkce.)

## 🏗 Instalace

### Windows / MacOS

Stáhněte si binární verzi pro svou platformu z [stránky s nejnovější
verzí](https://github.com/TriliumNext/Trilium/releases/latest), rozbalte balíček
a spusťte spustitelný soubor `trilium`.

### Linux

Pokud je vaše distribuce uvedena v níže uvedené tabulce, použijte balíček pro
vaši distribuci.

[![Stav
balení](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

Můžete si také stáhnout binární verzi pro svou platformu ze [stránky s
nejnovější verzí](https://github.com/TriliumNext/Trilium/releases/latest),
rozbalit balíček a spustit spustitelný soubor `trilium`.

TriliumNext je k dispozici také jako Flatpak, ale ještě není zveřejněn na
FlatHub.

### Prohlížeč (jakýkoli OS)

Pokud používáte serverovou instalaci (viz níže), můžete přistupovat přímo k
webovému rozhraní (které je téměř identické s desktopovou aplikací).

Momentálně jsou podporovány (a testovány) pouze nejnovější verze Chrome &
Firefox.

### Mobilní zařízení

Chcete-li používat TriliumNext na mobilním zařízení, můžete použít mobilní
webový prohlížeč k přístupu k mobilnímu rozhraní instalace serveru (viz níže).

Více informací o podpoře mobilní aplikace naleznete v issue
https://github.com/TriliumNext/Trilium/issues/4962.

#### TriliumDroid

Pokud preferujete nativní aplikaci pro Android, můžete použít
[TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid).
Chyby a chybějící funkce hlaste v [jejím
repozitáři](https://github.com/FliegendeWurst/TriliumDroid). Poznámka: Při
používání TriliumDroid je nejlepší zakázat automatické aktualizace na vaší
instalaci serveru (viz níže), protože verze pro synchronizaci musí mezi Trilium
a TriliumDroid souhlasit.

#### Pocket Trilium

If you want a full-featured native Android app, check out [Pocket
Trilium](https://github.com/Nriver/pocket-trilium). It runs a complete Trilium
instance on your phone, supports full offline use, and allows you to sync with
your server.

#### Trinote

If you want a native iOS app, you can use
[Trinote](https://apps.apple.com/us/app/trinote/id6761228249), an open-source
client for your self-hosted Trilium / TriliumNext server. It lets you browse and
organize your note tree, search for notes on the server, read and edit all note
types (text, code, mindmap, spreadsheet, geomap, canvas, etc.), and keeps notes
available and editable offline. Here's the
[repo](https://github.com/StephenArg/Trinote) if you're interested in
contributing and here's the [discord](https://discord.com/invite/ghjJG56EUS)
server if you have any feedback or suggestions you want to discuss.

### Server

Chcete-li nainstalovat TriliumNext na svůj vlastní server (včetně pomocí Docker
z [Dockerhub](https://hub.docker.com/r/triliumnext/trilium)), postupujte podle
[dokumentace k instalaci
serveru](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Přispějte

### Překlady

Pokud jste rodilý mluvčí, pomozte nám s překladem Trilium tím, že navštívíte
naši [stránku Weblate](https://hosted.weblate.org/engage/trilium/).

Zde je aktuální pokrytí jazyky:

[![Stav
překladu](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Kód

Stáhněte si repozitář, nainstalujte závislosti pomocí `pnpm` a poté spusťte
server (dostupný na http://localhost:8080):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Dokumentace

Stáhněte si repozitář, nainstalujte závislosti pomocí `pnpm` a poté spusťte
prostředí vyžadované pro úpravu dokumentace:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Alternatively, if you have Nix installed:
```shell
# Run directly
nix run .#edit-docs

# Or install to your profile
nix profile install .#edit-docs
trilium-edit-docs
```


### Kompilace spustitelného souboru
Stáhněte si repozitář, nainstalujte závislosti pomocí `pnpm` a poté sestavte
desktopovou aplikaci pro Windows:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Pro více podrobností navštivte [vývojovou
dokumentaci](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide).

### Vývojářská dokumentace

Podrobnosti naleznete v [průvodci
dokumentací](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md).
Pokud máte další dotazy, neváhejte nás kontaktovat prostřednictím odkazů
uvedených v sekci „Diskuse s námi“ výše.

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

## 👏 Poděkování

* [zadam](https://github.com/zadam) za původní koncept a implementaci aplikace.
* [Sarah Hussein](https://github.com/Sarah-Hussein) za návrh ikony aplikace.
* [nriver](https://github.com/nriver) za jeho práci na internacionalizaci.
* [Thomas Frei](https://github.com/thfrei) za jeho původní práci na Plátně.
* [antoniotejada](https://github.com/nriver) za původní widget pro zvýrazňování
  syntaxe.
* [Tabler Icons](https://tabler.io/icons) za ikony v systémové oblasti.
*   The application icons in the import dialog are from:
    *   [Material Design Icons](https://pictogrammers.com/library/mdi/) for
        OneNote, Google Keep, Evernote.
    *   [Font Awesome](https://fontawesome.com/) for Notion, Obsidian.
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) for Anytype.
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes (public domain).
*  The LLM provider icons are from [Lobe Icons](https://lobehub.com/icons).

Trilium by nebyl možný bez technologií, které za ním stojí:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - the visual editor behind
  text notes.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - editor kódu s
  podporou obrovského množství jazyků.
* [Mermaid](https://github.com/mermaid-js/mermaid) - renders the diagrams of
  Mermaid notes; its parsers are the model for their syntax highlighting.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - the base of the Mermaid syntax highlighting.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - nekonečná bílá tabule
  používaná v poznámkách typu Canvas.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - poskytuje
  funkcionalitu myšlenkových map.
* [Leaflet](https://github.com/Leaflet/Leaflet) - pro vykreslování geografických
  map.
* [Tabulator](https://github.com/olifolkerd/tabulator) - pro interaktivní
  tabulku používanou v kolekcích.
* [FancyTree](https://github.com/mar10/fancytree) - bohatá knihovna pro stromové
  struktury bez skutečné konkurence.

## 🤝 Podpora

Trilium je vyvíjen a udržován s [úsilím stovek hodin
práce](https://github.com/TriliumNext/Trilium/graphs/commit-activity). Vaše
podpora pomáhá udržovat projekt jako open-source, vylepšuje funkce a pokrývá
náklady, jako je hosting.

Zvažte podporu hlavního vývojáře ([eliandoran](https://github.com/eliandoran))
aplikace prostřednictvím:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Licence

Copyright 2017-2025 zadam, Elian Doran a ostatní přispěvatelé

Tento program je volný software: můžete jej redistribuovat a/nebo upravovat za
podmínek GNU Affero General Public License, jak jej vydala Free Software
Foundation, buď ve verzi 3 této licence, nebo (volitelně) jakoukoli pozdější
verzi.
