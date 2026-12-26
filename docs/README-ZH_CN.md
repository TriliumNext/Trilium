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

Trilium Notes（常被误拼为「Trillium Notes」）是一款免费、开源、跨平台的层级式笔记应用，专注于构建大型个人知识库。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./app-dark.png">
  <img src="./app.png" alt="Trilium on the desktop and on a phone" width="1000">
</picture>

## ⏬ 下载
- [最新版本](https://github.com/TriliumNext/Trilium/releases/latest) –
  稳定版本，推荐给大多数用户。
- [每日构建](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  不稳定开发版本，每日更新，包含最新功能与修复。

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📖 文件

**请访问我们完整的文档：[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

我们的文档有多种格式可供使用：
- **在线文档**：请访问我们完整的文档：[docs.triliumnotes.org](https://docs.triliumnotes.org/)
- **应用内帮助**：在 Trilium 中按下`F1`即可直接在应用程序内访问相同文档
- **GitHub**：浏览此存储库中的[用户指南](./User%20Guide/User%20Guide/)

### 快速链接
- [用户说明](https://docs.triliumnotes.org/)
- [安装说明](https://docs.triliumnotes.org/user-guide/setup)
- [Docker
  设置](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [升级 Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [基本概念与特性](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 功能

* 笔记可以整理成任意深度的树，同一篇笔记也可以放在树中的多个位置（见[克隆](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning)）
* 功能丰富的所见即所得[文本编辑器](https://docs.triliumnotes.org/user-guide/note-types/text)，支持表格、图片、[数学公式](https://docs.triliumnotes.org/user-guide/note-types/text)和
  Markdown
  [自动格式化](https://docs.triliumnotes.org/user-guide/note-types/text/markdown-formatting)
* 每种内容都有对应的笔记类型：带语法高亮的[代码](https://docs.triliumnotes.org/user-guide/note-types/code)、[Markdown](https://docs.triliumnotes.org/user-guide/note-types/markdown)、[电子表格](https://docs.triliumnotes.org/user-guide/note-types/spreadsheets)、[Mermaid
  图表](https://docs.triliumnotes.org/user-guide/note-types/mermaid-diagrams)、[画布](https://docs.triliumnotes.org/user-guide/note-types/canvas)绘图（基于
  [Excalidraw](https://excalidraw.com/)）、[思维导图](https://docs.triliumnotes.org/user-guide/note-types/mindmap)、[手写](https://docs.triliumnotes.org/user-guide/note-types/handwriting)、[关系图](https://docs.triliumnotes.org/user-guide/note-types/relation-map)和[笔记图谱](https://docs.triliumnotes.org/user-guide/note-types/note-map)，以及可用内置
  [PDF 阅读器](https://docs.triliumnotes.org/user-guide/note-types/file/pdf) 查看的文件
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
* 快速便捷的[笔记间导航](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation)、全文搜索，以及[笔记聚焦](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* 无缝的[笔记版本管理](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* 笔记[属性](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)可用于笔记的组织、查询与高级[脚本](https://docs.triliumnotes.org/user-guide/scripts)
* 可选的[AI
  助手](https://docs.triliumnotes.org/user-guide/llm)，用你选择的提供商处理你的笔记，包括运行在自己硬件上的模型；还有供外部
  AI 工具使用的 [MCP 服务器](https://docs.triliumnotes.org/user-guide/llm/mcp)
* 界面由社区翻译成多种语言
* 直接[集成OpenID 与 TOTP](https://docs.triliumnotes.org/user-guide/setup/server/mfa)
  以实现更安全的登录
* 与自托管的同步服务器进行[同步](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * 有[用于托管同步服务器的第三方服务](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [分享](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)（发布）笔记到公共互联网
* 强大的[笔记加密](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)，支持以单篇笔记为粒度进行设置
* [脚本编写](https://docs.triliumnotes.org/user-guide/scripts) -
  参见[高级展示](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* 用于自动化的 [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 即使笔记数量超过 10 万条，在易用性和性能方面仍能良好扩展
* 桌面应用、Android
  应用，以及为手机和平板优化触控的[移动端界面](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)
* 内置[暗色主题](https://docs.triliumnotes.org/user-guide/concepts/themes)，支持用户主题
* 可从 OneNote、Notion、Evernote、Google Keep、Obsidian
  等[导入](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)笔记，支持
  [Markdown
  导入与导出](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown)，以及[打印和导出为
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* 用于快速保存网页内容的 [Web
  Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* 可自定义的 UI（侧边栏按钮、用户自定义小组件等）
* [Metrics](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics)，以及
  Grafana 仪表板。

✨ 下面这些第三方资源和社区还有更多与 Trilium 相关的好东西：

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) 提供第三方主题、脚本、插件等资源。
- [TriliumRocks!](https://trilium.rocks/) 提供教程、指南以及更多内容。

## 💬 与我们讨论

欢迎加入我们的官方社群。我们非常期待听到您的功能建议、改进意见或遇到的问题！

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org)（用于同步交流。）
  - `General` Matrix 房间也桥接到 [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [GitHub
  Discussions](https://github.com/TriliumNext/Trilium/discussions)（用于异步讨论。）
- [GitHub Issues](https://github.com/TriliumNext/Trilium/issues)（用于报告错误和提出功能请求。）

## 🏗 安装

### Windows / macOS

从[最新发布页面](https://github.com/TriliumNext/Trilium/releases/latest)下载适用于你平台的安装包：Windows
用` .exe`，macOS 用` .dmg`。两者都提供免安装即可运行的 `.zip`。

Trilium 也可以通过
[winget](https://github.com/microsoft/winget-pkgs)（`winget install TriliumNext.Notes`）和
[Homebrew](https://formulae.brew.sh/cask/trilium-notes)（`brew install --cask trilium-notes`）安装。

### Linux

如果你的发行版在以下表格中列出，请使用该发行版的软件包。

[![打包状态](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

[最新发布页面](https://github.com/TriliumNext/Trilium/releases/latest)还提供
`.deb`和`.rpm`包、AppImage，以及免安装即可运行的.zip。

### 浏览器（任意操作系统）

如果你使用的是服务器安装（见下文），可以直接访问网页界面，它几乎与桌面应用一模一样。

目前仅支持（并经过测试）最新版本的 Chrome 和 Firefox。

### 移动端

在 Android 上，从 [Google
Play](https://play.google.com/store/apps/details?id=org.triliumnotes.trilium)
安装官方应用。它会在设备上保留一份完整的笔记副本，可离线使用，并与同版本的服务器同步（见下文）。每个[发布版本](https://github.com/TriliumNext/Trilium/releases/latest)也都附有
APK。

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200"></a>

<sub>Google Play 和 Google Play 标志是 Google LLC 的商标。</sub>

在其他设备上，用移动版浏览器访问服务器安装的[移动端界面](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend)（见下文）。

以下第三方移动客户端也可用：

* [TriliumDroid](https://apt.izzysoft.de/fdroid/index/apk/eu.fliegendewurst.triliumdroid)——一款独立的原生
  Android
  应用（[代码仓库](https://github.com/FliegendeWurst/TriliumDroid)）。它的同步版本必须与服务器一致，因此使用期间可以考虑关闭服务器的自动更新。
* [Pocket Trilium](https://github.com/Nriver/pocket-trilium)——在 Android 手机上运行完整的
  Trilium 实例，可离线使用，并与你的服务器同步。
* [Trinote](https://apps.apple.com/us/app/trinote/id6761228249)——面向自建 Trilium
  服务器的开源 iOS
  客户端，可读取和编辑所有笔记类型，并让笔记可离线使用（[代码仓库](https://github.com/StephenArg/Trinote)、[Discord](https://discord.com/invite/ghjJG56EUS)）。

### 从 zadam/trilium 迁移过来？

照常安装 Trilium 即可：它会打开你现有的数据，并在首次启动时升级数据库。到
[v0.90.4](https://github.com/TriliumNext/Trilium/releases/tag/v0.90.4) 为止的版本仍可与
zadam/trilium 的最后一个版本
[v0.63.7](https://github.com/zadam/trilium/releases/tag/v0.63.7)
同步；更新的版本则不能，因此请把桌面应用和服务器一起升级。见[升级
Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)。

Flathub
版本把数据保存在自己的沙箱里，启动时是空的；[桌面安装](https://docs.triliumnotes.org/user-guide/setup/desktop)说明了如何把现有笔记复制进去。

### 服务器

要在自己的服务器上安装 Trilium（包括从
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium) 用 Docker
安装），请参阅[服务器安装文档](https://docs.triliumnotes.org/user-guide/setup/server)。


## 💻 贡献

### 翻译

如果你是母语者，欢迎前往我们的 [Weblate 页面](https://hosted.weblate.org/engage/trilium/)协助翻译
Trilium。

以下是我们目前涵盖的语言范围：

[![翻译状态](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### 程序代码

下载仓库，使用 `pnpm` 安装依赖，然后运行服务器（可在 http://localhost:8080 访问）：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### 文件

下载仓库，使用 `pnpm` 安装依赖，然后运行编辑文档所需的环境：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

或者，如果你已安装 Nix：
```shell
# 直接运行 
nix run .#edit-docs

# 或安装到你的配置文件中 
nix profile install .#edit-docs
trilium-edit-docs
```


### 构建可执行文件
下载仓库，使用 `pnpm` 安装依赖，然后构建 Windows 桌面应用：
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

更多详情，请参见[开发文档](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)。

### 开发者文档

请查看[文档指南](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)了解详情。如有更多问题，欢迎通过上方"与我们讨论"部分中描述的链接联系我们。

## 💖 赞助者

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

## 👏 鸣谢

* [zadam](https://github.com/zadam)：应用的最初构想与实现，以及把项目移交给社区。
* [Sarah Hussein](https://github.com/Sarah-Hussein) 为应用程序设计图标。
* [nriver](https://github.com/nriver) 对其在国际化工作中的贡献。
* [Thomas Frei](https://github.com/thfrei) 因其在 Canvas 方面的原创工作。
* [Tabler Icons](https://tabler.io/icons) 用于系统托盘图标。
*   导入对话框中的应用程序图标来自：
    *   适用于 OneNote、Google Keep 和 Evernote 的 [Material Design
        Icons](https://pictogrammers.com/library/mdi/) 。
    *   适用于 Notion 和 Obsidian 的 [Font Awesome](https://fontawesome.com/)。
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) 适用于 Anytype。
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)：Samsung
        Notes 图标（公有领域）。
*  LLM 提供商的图标来自 [Lobe Icons](https://lobehub.com/icons)。

Trilium 的诞生离不开其背后的技术支持：

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - 文本笔记背后的可视化编辑器。
* [CodeMirror](https://github.com/codemirror/CodeMirror) —— 支持海量编程语言的代码编辑器。
* [Mermaid](https://github.com/mermaid-js/mermaid)——渲染 Mermaid
  笔记的图表；它的解析器也是这些笔记语法高亮所依据的模型。
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)——Mermaid
  语法高亮的基础。
* [Excalidraw](https://github.com/excalidraw/excalidraw) —— 画布笔记中使用的无限白板。
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) —— 提供思维导图功能。
* [Leaflet](https://github.com/Leaflet/Leaflet) —— 用于渲染地理地图。
* [Tabulator](https://github.com/olifolkerd/tabulator) —— 用于集合中的交互式表格。
* [FancyTree](https://github.com/mar10/fancytree) —— 功能丰富的树形控件库，无可匹敌。

## 🤝 支持我们

Trilium
的开发与维护凝聚了[数百小时的工作](https://github.com/TriliumNext/Trilium/graphs/commit-activity)。你的支持将帮助它保持开源，推动功能改进，并覆盖托管等相关成本。

请考虑通过以下方式支持该应用程序的主要开发者（[eliandoran](https://github.com/eliandoran)）：

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 授权条款

版权所有 2017-2026 zadam、Elian Doran 及其他贡献者

本程序系自由软件：您可以根据自由软件基金会（Free Software Foundation）所发布的 GNU Affero 通用公众授权条款（GNU
AGPL）的条款，即许可证第3版，或（由你选择）任何后续版本之条款下重新分发或修改本程序。
