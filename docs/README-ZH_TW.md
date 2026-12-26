# Trilium Notes

[![最新版本](https://img.shields.io/github/v/release/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/releases/latest)
[![GitHub
下載次數（所有資產、所有版本）](https://img.shields.io/github/downloads/triliumnext/trilium/total)](https://github.com/TriliumNext/Trilium/releases)
[![Docker
提取次數](https://img.shields.io/docker/pulls/triliumnext/trilium)](https://hub.docker.com/r/triliumnext/trilium)
[![授權](https://img.shields.io/github/license/TriliumNext/Trilium)](https://github.com/TriliumNext/Trilium/blob/main/LICENSE)
[![GitHub贊助者](https://img.shields.io/github/sponsors/eliandoran)](https://github.com/sponsors/eliandoran)
[![LiberaPay
贊助者](https://img.shields.io/liberapay/patrons/ElianDoran)](https://liberapay.com/ElianDoran)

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

Trilium Notes（有時會拼錯成「Trillium Notes」）是一款免費且開放原始碼的跨平台階層式記事應用程式，專注於建立大型個人知識庫。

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
- [Trilium 升級中](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [基礎觀念與功能](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 功能

* 筆記可以排列成任意深度的樹狀結構，而單一筆記可以放置在樹狀結構中的多個位置（請參閱[複製](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning)）
* 功能豐富的 WYSIWYG
  [文字編輯器](https://docs.triliumnotes.org/user-guide/note-types/text)，具備表格、圖片、[數學式](https://docs.triliumnotes.org/user-guide/note-types/text)和
  Markdown
  [自動格式化](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)功能
* 適用於各種內容的筆記類型：[程式碼](https://docs.triliumnotes.org/user-guide/note-types/code)（含語法醒目提示）、[Markdown](https://docs.triliumnotes.org/user-guide/note-types/markdown)、[試算表](https://docs.triliumnotes.org/user-guide/note-types/spreadsheets)、[Mermaid
  圖表](https://docs.triliumnotes.org/user-guide/note-types/mermaid-diagrams)、[畫布](https://docs.triliumnotes.org/user-guide/note-types/canvas)（以
  [Excalidraw](https://excalidraw.com/)
  為基礎的繪圖）、[心智圖](https://docs.triliumnotes.org/user-guide/note-types/mindmap)、[手寫](https://docs.triliumnotes.org/user-guide/note-types/handwriting)、[關係圖](https://docs.triliumnotes.org/user-guide/note-types/relation-map)和[筆記圖](https://docs.triliumnotes.org/user-guide/note-types/note-map)，以及內建
  [PDF 檢視器](https://docs.triliumnotes.org/user-guide/note-types/file/pdf) 的檔案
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
* 快速、輕鬆地在筆記間[導航](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation)、全文搜尋，以及[筆記聚焦（hoisting）](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* 無縫的[筆記版本管理](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* 筆記[屬性](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)可用於筆記的組織、查詢與進階[腳本](https://docs.triliumnotes.org/user-guide/scripts)
* 可選的 [AI
  助理](https://docs.triliumnotes.org/user-guide/llm)，可與您選擇的供應商一起處理您的筆記，包括在您自己的硬體上運行的模型，以及用於外部
  AI 工具的 [MCP 伺服器](https://docs.triliumnotes.org/user-guide/llm/mcp)
* 由社群翻譯成多種語言的 UI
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
* 電腦版應用程式、Android 版應用程式，以及針對智慧型手機和平板電腦最佳化的觸控式
  [行動版前端](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
* 內建[深色主題](https://docs.triliumnotes.org/user-guide/concepts/themes)，並支援自訂主題
* 從 OneNote、Notion、Evernote、Google Keep、Obsidian 等
  [匯入](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)、[Markdown
  匯入與匯出](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)，以及
  [列印與匯出為
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* 用於快速保存網頁內容的 [Web
  Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* 可自訂的 UI（側邊欄按鈕、使用者自訂小工具等）
* [Metrics](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics)，以及
  Grafana 儀表板。

✨ 查看以下第三方資源／社群，以獲取更多與 Trilium 相關的實用資訊：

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

### Windows / macOS（蘋果電腦系統）

從[最新版本頁面](https://github.com/TriliumNext/Trilium/releases/latest)下載適用於您平台的安裝程式：Windows
上的 `.exe`，macOS 上的 `.dmg`。兩種作業系統皆可使用無須安裝即可執行的 `.zip` 檔。

Trilium 也可以透過 [winget](https://github.com/microsoft/winget-pkgs)
(`winget install TriliumNext.Notes`) 和
[Homebrew](https://formulae.brew.sh/cask/trilium-notes)
(`brew install --cask trilium-notes`) 取得。

### Linux

如果您的發行版如下表所列，請使用該發行版的套件。

[![打包狀態](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

[最新版本頁面](https://github.com/TriliumNext/Trilium/releases/latest)也提供 `.deb` 和
`.rpm` 套件、AppImage 和無需安裝即可執行的 `.zip` 檔案。

### 瀏覽器（任何作業系統）

若您有（如下所述的）伺服器安裝，便可直接存取網頁介面（其與桌面應用幾乎相同）。

目前僅支援（並實測）最新版的 Chrome 與 Firefox。

### 行動裝置

在 Android 上，請從 [Google
Play](https://play.google.com/store/apps/details?id=org.triliumnotes.trilium)
安裝官方應用程式。該應用程式會在裝置上保留您所有記事的完整副本，可離線使用，並與相同版本的伺服器同步（請參閱下方）。APK
也會附加在每個[版本](https://github.com/TriliumNext/Trilium/releases/latest)中。

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200"></a>

<sub>Google Play和Google Play標誌是Google LLC的商標。</sub>

￼￼在其他裝置上，請使用行動版網路瀏覽器存取伺服器安裝的[行動版介面](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)（見下文）。

￼￼您也可以使用以下第三方行動用戶端：

* [TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)
  – 一個獨立的本土 Android 應用程式
  ([儲存庫](https://github.com/FliegendeWurst/TriliumDroid))。其同步版本必須與伺服器匹配，因此在使用時請考慮關閉伺服器的自動更新功能。
* [Pocket Trilium](https://github.com/Nriver/pocket-trilium) – 在 Android
  手機上執行完整的 Trilium 執行個體，可離線使用並與您的伺服器同步。
* [Trinote](https://apps.apple.com/us/app/trinote/id6761228249) – 一款適用於自託管
  Trilium 伺服器的開放原始碼 iOS
  用戶端，可讀取與編輯所有類型的筆記，並讓筆記在離線狀態下仍可使用（[儲存庫](https://github.com/StephenArg/Trinote)、[Discord](https://discord.com/invite/ghjJG56EUS)）。

### 來自 zadam/trilium？

像往常一樣安裝
Trilium：它會在首次啟動時開啟您的現有資料並升級資料庫。[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4)
之前的版本仍可與最新的 zadam/trilium 版本
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7)
同步；較新版本則無法同步，因此請同時升級桌面應用程式與伺服器。請參閱[升級
Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)。

Flathub
版本會將資料保留在沙箱中，並以空白狀態啟動；[桌面版安裝](https://docs.triliumnotes.org/user-guide/setup/desktop)說明如何將現有記事複製到其中。

### 伺服器

若要在自己的伺服器上安裝 Trilium（包括透過
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium) 的
Docker），請參閱[伺服器安裝文件](https://docs.triliumnotes.org/user-guide/setup/server)。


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

* [zadam](https://github.com/zadam) 負責應用程式的原始概念與實施，以及將專案移交給社群。
* [Sarah Hussein](https://github.com/Sarah-Hussein) 為應用程式設計圖示。
* [nriver](https://github.com/nriver) 對其在國際化方面的貢獻。
* [Thomas Frei](https://github.com/thfrei) 對 Canvas 原始作品的貢獻。
* [Tabler Icons](https://tabler.io/icons) 用於系統匣圖示。
*   匯入對話方塊中的應用程式圖示來源為：
    *   適用於 OneNote、Google Keep 及 Evernote 的 [Material Design
        圖示](https://pictogrammers.com/library/mdi/)。
    *   適用於 Notion、Obsidian 的 [Font Awesome](https://fontawesome.com/)。
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) 適用於 Anytype。
    *   [維基共享資源](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        為三星筆記（公眾領域）。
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

版權所有 2017-2026 zadam、Elian Doran 及其他貢獻者

本程式係自由軟體：您可以在自由軟體基金會（Free Software Foundation）所發佈的 GNU Affero 通用公眾授權條款（GNU
AGPL）第 3 版或（由你選擇）任何後續版本之條款下重新散布或修改本程式。
