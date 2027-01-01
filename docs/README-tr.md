# Trilium Notlar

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

## İndir
- [Son sürüm](https://github.com/TriliumNext/Trilium/releases/latest) – stabil
  versiyon, standart kullanıcılar için tavsiye edilir.
- [Nightly build](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  kararsız geliştirme sürümü, son özellikler ve iyileştirmelerle günlük olarak
  güncellenir.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## Dokümantasyon

**Kapsamlı dokümanlarımızı [docs.triliumnotes.org] adresinden ziyaret
edin(https://docs.triliumnotes.org/)**

Dokümantasyonumuz birden fazla formatta mevcuttur:
- **Çevrimiçi Dökümantasyon**: Tüm dökümantasyonu görebilmek için
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)'a uğrayın
- **Uygulama İçi Yardım**: Aynı belgelere doğrudan uygulamanın içinden erişmek
  için Trilium'da `F1` tuşuna basın
- **Github**: Bu repodaki [Kullanıcı Rehberi] sayfasına yönelin

### Hızlı linkler
- [Başlangıç Kılavuzu](https://docs.triliumnotes.org/)
- Kurulum Klavuzu
- Docker kurulumu
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- Basit Kavramlar ve Özellikler

## 🎁 Özellikler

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
* Notlar arasında hızlı ve kolay
  [gezinme](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  tam metin arama ve [not
  hoisting](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
  (not yükseltme)
* Sorunsuz [not
  versiyonlama](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* [Özellikler](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  notları düzenlemek, sorgulamak ve gelişmiş [komut dosyası
  oluşturma](https://docs.triliumnotes.org/user-guide/scripts) işlemleri için
  kullanılabilir
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* Daha güvenli oturum açma için [OpenID ve TOTP
  entegrasyonu](https://docs.triliumnotes.org/user-guide/setup/server/mfa)
* Kendi barındırdığınız senkronizasyon sunucusuyla
  [senkronizasyon](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * [senkronizasyon sunucusunu barındırmak için üçüncü taraf
    hizmetler](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
    var
* Notları herkese açık internette
  [paylaşma](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  (yayımlama)
* Not bazında ayrıntı düzeyiyle güçlü [not
  şifreleme](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
* [Betik yazma](https://docs.triliumnotes.org/user-guide/scripts) - bkz.
  [Gelişmiş
  örnekler](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* Otomasyon için [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 100 000 notun üzerinde de hem kullanılabilirlik hem başarım açısından iyi
  ölçeklenir
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* Yerleşik [koyu
  tema](https://docs.triliumnotes.org/user-guide/concepts/themes), kullanıcı
  temaları desteği
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* Web içeriğini kolayca kaydetmek için [Web
  Kırpıcı](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* Özelleştirilebilir arayüz (kenar çubuğu düğmeleri, kullanıcı tanımlı
  widget'lar, ...)
* Grafana Kontrol Paneliyle birlikte
  [ölçümler](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics).

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- Üçüncü taraf temalar, betikler, eklentiler ve daha fazlası için
  [awesome-trilium](https://github.com/Nriver/awesome-trilium).
- Öğreticiler, rehberler ve çok daha fazlası için
  [TriliumRocks!](https://trilium.rocks/).

## 💬 Bizimle konuşun

Resmi sohbetlerimize katılmaktan çekinmeyin. Aklınızdaki özellikleri, önerileri
veya sorunları duymak isteriz!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Eşzamanlı tartışmalar
  için.)
  - `General` Matrix odası ayrıca
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join) ile köprülenmiştir
- [Github Discussions](https://github.com/TriliumNext/Trilium/discussions)
  (Eşzamansız tartışmalar için.)
- [Github Issues](https://github.com/TriliumNext/Trilium/issues) (Hata
  bildirimleri ve özellik istekleri için.)

## 🏗 Kurulum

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

Dağıtımınız aşağıdaki tabloda listeleniyorsa, dağıtımınızın paketini kullanın.

[![Packaging
status](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### Tarayıcı (herhangi bir işletim sistemi)

Bir sunucu kurulumu kullanıyorsanız (aşağıya bakın), web arayüzüne (masaüstü
uygulamasıyla neredeyse aynıdır) doğrudan erişebilirsiniz.

Şu anda yalnızca Chrome ve Firefox'un en son sürümleri desteklenmektedir (ve
test edilmektedir).

### Mobil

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

### Sunucu

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Katkıda bulunun

### Çeviriler

Ana diliniz başka bir dilse, [Weblate
sayfamıza](https://hosted.weblate.org/engage/trilium/) giderek Trilium'u
çevirmemize yardım edin.

Şu ana kadarki dil kapsamımız:

[![Translation
status](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Kod

Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından sunucuyu çalıştırın
(http://localhost:8080 adresinde kullanılabilir):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Belgeler

Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından belgeleri düzenlemek
için gereken ortamı çalıştırın:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Ya da Nix kuruluysa:
```shell
# Doğrudan çalıştır
nix run .#edit-docs

# Ya da profilinize kurun
nix profile install .#edit-docs
trilium-edit-docs
```


### Yürütülebilir Dosyayı Derleme
Depoyu indirin, bağımlılıkları `pnpm` ile kurun ve ardından Windows için
masaüstü uygulamasını derleyin:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Daha fazla ayrıntı için [geliştirme
belgelerine](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)
bakın.

### Geliştirici Belgeleri

Ayrıntılar için lütfen [belge
rehberine](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
bakın. Başka sorularınız varsa yukarıdaki "Bizimle konuşun" bölümünde açıklanan
bağlantılardan bize ulaşmaktan çekinmeyin.

## 💖 Sponsorlar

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

## 👏 Teşekkürler

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* Uygulama simgesini tasarladığı için [Sarah
  Hussein](https://github.com/Sarah-Hussein).
* Uluslararasılaştırma üzerindeki çalışmaları için
  [nriver](https://github.com/nriver).
* Tuval üzerindeki özgün çalışması için [Thomas
  Frei](https://github.com/thfrei).
* Sistem tepsisi simgeleri için [Tabler Icons](https://tabler.io/icons).
*   İçe aktarma penceresindeki uygulama simgeleri şunlardan alınmıştır:
    *   OneNote, Google Keep, Evernote için [Material Design
        Icons](https://pictogrammers.com/library/mdi/).
    *   Notion, Obsidian için [Font Awesome](https://fontawesome.com/).
    *   Anytype için [SVGicons.com](https://svgicons.com/icon/187676/anytype).
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes (public domain).
*  LLM sağlayıcı simgeleri [Lobe Icons](https://lobehub.com/icons) kaynaklıdır.

Trilium, arkasındaki teknolojiler olmadan mümkün olmazdı:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - metin notlarının
  arkasındaki görsel düzenleyici.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - çok sayıda dili
  destekleyen kod düzenleyici.
* [Mermaid](https://github.com/mermaid-js/mermaid) - Mermaid notlarının
  diyagramlarını oluşturur; ayrıştırıcıları sözdizimi vurgulamalarının
  modelidir.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - Mermaid sözdizimi vurgulamasının temeli.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - Tuval notlarında
  kullanılan sonsuz beyaz tahta.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - zihin haritası
  işlevini sağlar.
* [Leaflet](https://github.com/Leaflet/Leaflet) - coğrafi haritaları oluşturmak
  için.
* [Tabulator](https://github.com/olifolkerd/tabulator) - koleksiyonlarda
  kullanılan etkileşimli tablo için.
* [FancyTree](https://github.com/mar10/fancytree) - gerçek bir rakibi olmayan,
  zengin özellikli ağaç kitaplığı.

## 🤝 Destek

Trilium [yüzlerce saatlik
emekle](https://github.com/TriliumNext/Trilium/graphs/commit-activity)
geliştirilip bakımı yapılıyor. Desteğiniz onun açık kaynak kalmasını sağlar,
özellikleri geliştirir ve barındırma gibi masrafları karşılar.

Uygulamanın ana geliştiricisini ([eliandoran](https://github.com/eliandoran)) şu
yollarla desteklemeyi düşünebilirsiniz:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Lisans

Copyright 2017-2026 zadam, Elian Doran, and other contributors

Bu program özgür bir yazılımdır: onu Özgür Yazılım Vakfı tarafından yayımlanan
GNU Affero Genel Kamu Lisansı'nın 3. sürümü ya da (seçiminize bağlı olarak) daha
sonraki herhangi bir sürümü koşulları altında yeniden dağıtabilir ve/veya
değiştirebilirsiniz.
