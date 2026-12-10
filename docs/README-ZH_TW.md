# Trilium Notes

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

## ⏬ 下載
- [最新版本](https://github.com/TriliumNext/Trilium/releases/latest) –
  穩定版本，推薦給大多數使用者。
- [夜間構建](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  不穩定開發版本，每日更新最新功能與修復內容。

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 文件

**可以在 [docs.triliumnotes.org](https://docs.triliumnotes.org/) 查看完整使用說明**

我們的使用說明包含多種格式：
- **線上文件**：可於 [docs.triliumnotes.org](https://docs.triliumnotes.org/) 查看完整使用說明
- **應用程式內說明**：在 Trilium 中按下 `F1` 即可直接於應用程式內存取相同文件
- **GitHub**：請參閱此儲存庫中的[使用說明](./User%20Guide/User%20Guide/)

### 快速連結
- [上手指南](https://docs.triliumnotes.org/)
- [安裝說明](https://docs.triliumnotes.org/user-guide/setup)
- [Docker
  設定](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [基礎觀念與功能](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 功能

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
  [geo map](https://docs.triliumnotes.org/user-guide/collections/geomap) with
  location pins and GPX tracks, or a
  [presentation](https://docs.triliumnotes.org/user-guide/collections/presentation)
* 快速、輕鬆地在筆記間[導航](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation)、全文搜尋，以及[筆記聚焦（hoisting）](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* 無縫的[筆記版本管理](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* 筆記[屬性](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)可用於筆記的組織、查詢與進階[腳本](https://docs.triliumnotes.org/user-guide/scripts)
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* 直接[整合 OpenID 與
  TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa) 以實現更安全的登入
* 與自架的同步伺服器進行[同步](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * 有[第三方服務可託管同步伺服器](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* 將筆記[分享](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)（公開發布）到網際網路
* 以每則筆記為粒度的強大[筆記加密](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
* [腳本](https://docs.triliumnotes.org/user-guide/scripts)——參見[進階展示](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* 用於自動化的 [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 在可用性與效能上均可良好擴展，支援超過十萬筆筆記
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* 內建[深色主題](https://docs.triliumnotes.org/user-guide/concepts/themes)，並支援自訂主題
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* 用於快速保存網頁內容的 [Web
  Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* 可自訂的 UI（側邊欄按鈕、使用者自訂小工具等）
* [Metrics](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics)，以及
  Grafana 儀表板。

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium)（第三方主題、腳本、外掛與更多）。
- [TriliumRocks!](https://trilium.rocks/)（教學、指南等等）。

## 💬 與我們交流

歡迎加入官方社群。我們很樂意聽到你對功能、建議或問題的想法！

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org)（同步討論）
  - `General` Matrix 房間也橋接到 [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [GitHub
  Discussions](https://github.com/TriliumNext/Trilium/discussions)（非同步討論。）
- [GitHub Issues](https://github.com/TriliumNext/Trilium/issues)（回報錯誤與提出功能需求。）

## 🏗 安裝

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

如果您的發行版如下表所列，請使用該發行版的套件。

[![打包狀態](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### 瀏覽器（任何作業系統）

若您有（如下所述的）伺服器安裝，便可直接存取網頁介面（其與桌面應用幾乎相同）。

目前僅支援（並實測）最新版的 Chrome 與 Firefox。

### 行動裝置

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

### 伺服器

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 貢獻

### 翻譯

如果您是母語人士，歡迎前往我們的 [Weblate 頁面](https://hosted.weblate.org/engage/trilium/)協助翻譯
Trilium。

以下是目前的語言覆蓋狀態：

[![翻譯狀態](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### 程式碼

下載儲存庫，使用 `pnpm` 安裝相依套件，接著啟動伺服器（將於 http://localhost:8080 提供服務）：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### 文件

下載儲存庫，使用 `pnpm` 安裝相依套件，接著啟動編輯文件所需的環境：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

或者，如果您已安裝 Nix：
```shell
# 直接執行
nix run .#edit-docs

# 或安裝至您的設定檔
nix profile install .#edit-docs
trilium-edit-docs
```


### 建置桌面可執行檔
下載儲存庫，使用 `pnpm` 安裝相依套件，然後為 Windows 建置桌面應用：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

更多細節請參見[開發者文件](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)。

### 開發者文件

請參閱[文件指南](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)。若有更多疑問，歡迎透過上方「與我們交流」章節所列連結與我們聯繫。

## 💖 贊助者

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

## 👏 鳴謝

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* [Sarah Hussein](https://github.com/Sarah-Hussein) 為應用程式設計圖示。
* [nriver](https://github.com/nriver) 對其在國際化方面的貢獻。
* [Thomas Frei](https://github.com/thfrei) 對 Canvas 原始作品的貢獻。
* [antoniotejada](https://github.com/nriver) 為原始語法高亮小工具的貢獻。
* [Tabler Icons](https://tabler.io/icons) 用於系統匣圖示。
*   匯入對話方塊中的應用程式圖示來源為：
    *   適用於 OneNote、Google Keep 及 Evernote 的 [Material Design
        圖示](https://pictogrammers.com/library/mdi/)。
    *   適用於 Notion、Obsidian 的 [Font Awesome](https://fontawesome.com/)。
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) 適用於 Anytype。
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes (public domain).
*  LLM 服務提供者的圖示取自 [Lobe Icons](https://lobehub.com/icons)。

若無其背後的技術支撐，Trilium 便無法開發完成：

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) —— 文字筆記背後所採用的視覺化編輯器。
* [CodeMirror](https://github.com/codemirror/CodeMirror) —— 支援大量語言的程式碼編輯器。
* [Mermaid](https://github.com/mermaid-js/mermaid) — 用於渲染 Mermaid
  筆記中的圖表；其解析器是這些圖表語法高亮顯示的基礎。
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  —— Mermaid 語法高亮顯示的基礎。
* [Excalidraw](https://github.com/excalidraw/excalidraw) —— 畫布筆記中使用的無限白板。
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) —— 提供心智圖功能。
* [Leaflet](https://github.com/Leaflet/Leaflet) —— 用於渲染地理地圖。
* [Tabulator](https://github.com/olifolkerd/tabulator) —— 用於集合中的互動式表格。
* [FancyTree](https://github.com/mar10/fancytree) —— 功能非常豐富的樹狀元件，無可匹敵。

## 🤝 支援我們

Trilium
的開發與維護耗費了[數百小時的工作時間](https://github.com/TriliumNext/Trilium/graphs/commit-activity)。您的支持能確保其開源性質、提升功能品質，並支付伺服器託管等相關成本。

請考慮透過以下方式支持本應用程式的主要開發者 ([eliandoran](https://github.com/eliandoran))：

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 授權條款

Copyright 2017-2026 zadam, Elian Doran, and other contributors

本程式係自由軟體：您可以在自由軟體基金會（Free Software Foundation）所發佈的 GNU Affero 通用公眾授權條款（GNU
AGPL）第 3 版或（由你選擇）任何後續版本之條款下重新散布或修改本程式。
