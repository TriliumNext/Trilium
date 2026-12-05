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

## ⏬ ダウンロード
- [最新リリース](https://github.com/TriliumNext/Trilium/releases/latest) –
  安定バージョン。ほとんどのユーザーに推奨されます。
- [ナイトリービルド](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  不安定な開発バージョン。最新の機能と修正が毎日更新されます。

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 ドキュメント

**包括的なドキュメントは [docs.triliumnotes.org](https://docs.triliumnotes.org/) でご覧ください**

当社のドキュメントは複数の形式でご利用いただけます:
- **オンラインドキュメント**: [docs.triliumnotes.org](https://docs.triliumnotes.org/)
  で完全なドキュメントを参照してください
- **アプリ内ヘルプ**: Trilium内で `F1` キーを押すと、アプリケーション内で同じドキュメントに直接アクセスできます
- **GitHub**: このリポジトリの [ユーザーガイド](./User%20Guide/User%20Guide/) を参照してください

### クイックリンク
- [スタートガイド](https://docs.triliumnotes.org/)
- [インストール手順](https://docs.triliumnotes.org/user-guide/setup)
- [Docker
  のセットアップ](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [基本概念と機能](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 機能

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
* [ノート間のナビゲーション](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation)、全文検索、[ノートのホイスト](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
  が高速かつ簡単に行えます
* シームレスな
  [ノートのバージョン管理](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* ノート[属性](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  は、ノートの整理、クエリ、高度な [スクリプト](https://docs.triliumnotes.org/user-guide/scripts)
  に使用できます
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* より安全なログインのための直接的な
  [OpenIDとTOTPの統合](https://docs.triliumnotes.org/user-guide/setup/server/mfa)
* セルフホスト同期サーバーとの
  [同期](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * [同期サーバーをホストするためのサードパーティサービス](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)があります
* インターネット上でノートの
  [共有](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)（公開）
* ノートごとに調整可能で強力な
  [ノート暗号化](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
* [スクリプト](https://docs.triliumnotes.org/user-guide/scripts) -
  [高度なショーケース](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
  を参照
* 自動化のための [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 10万件以上のノートでも、使いやすさとパフォーマンスの両面に優れた拡張性を実現
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* 組み込みの
  [ダークテーマ](https://docs.triliumnotes.org/user-guide/concepts/themes)、ユーザーテーマのサポート
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* [Web Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper) で
  web コンテンツを簡単に保存
* カスタマイズ可能な UI (サイドバー ボタン、ユーザー定義のウィジェットなど)
* [Metrics](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics) と
  Grafana ダッシュボード。

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium)
  サードパーティのテーマ、スクリプト、プラグインなど。
- [TriliumRocks!](https://trilium.rocks/) ではチュートリアルやガイドなど、その他多数。

## 💬 私たちと議論しましょう

ぜひ公式の会話にご参加ください。機能に関するご意見、ご提案、問題など、ぜひお聞かせください！

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) （同期ディスカッション用）
  - `General`マトリックスルームも [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
    にブリッジされています
- [Github Discussions](https://github.com/TriliumNext/Trilium/discussions)
  (非同期ディスカッション用)
- [Github Issues](https://github.com/TriliumNext/Trilium/issues)
  (バグレポートや機能リクエスト用)

## 🏗 インストール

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

ディストリビューションが以下の表に記載されている場合は、ディストリビューションのパッケージを使用してください。

[![Packaging
status](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### ブラウザ（どのOSでも）

サーバーインストール (下記参照) を使用する場合は、web インターフェイス (デスクトップアプリとほぼ同じ) に直接アクセスできます。

現在、Chrome と Firefox の最新バージョンのみがサポート (およびテスト) されています。

### モバイル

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

### サーバー

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 貢献する

### 翻訳

ネイティブスピーカーの方は、[Weblate ページ](https://hosted.weblate.org/engage/trilium/)
にアクセスして、Trilium の翻訳にご協力ください。

これまでにカバーされている言語は次のとおりです:

[![翻訳状況](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### コード

リポジトリをダウンロードし、`pnpm` を使用して依存関係をインストールしてから、サーバーを実行します (http://localhost:8080
で利用可能):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### ドキュメント

リポジトリをダウンロードし、`pnpm` を使用して依存関係をインストールし、ドキュメントを編集するために必要な環境を実行します:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

あるいは、Nixがインストールされている場合は:
```shell
# Run directly
nix run .#edit-docs

# Or install to your profile
nix profile install .#edit-docs
trilium-edit-docs
```


### 実行ファイルの構築
リポジトリをダウンロードし、`pnpm` を使用して依存関係をインストールし、Windows 用のデスクトップアプリをビルドします:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

詳細については、[開発ドキュメント](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)
を参照してください。

### 開発者向けドキュメント

詳細については、[ドキュメントガイド](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
をご覧ください。ご質問がございましたら、上記の「私たちと議論しましょう」セクションに記載されているリンクからお気軽にお問い合わせください。

## 💖 スポンサー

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

## 👏 シャウトアウト

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* [Sarah Hussein](https://github.com/Sarah-Hussein) アプリケーションアイコンをデザイン。
* [nriver](https://github.com/nriver) 国際化への取り組み。
* [Thomas Frei](https://github.com/thfrei) Canvasへのオリジナルな取り組み。
* [antoniotejada](https://github.com/nriver) オリジナルの構文ハイライトウィジェット。
* [Tabler Icons](https://tabler.io/icons) システムトレイアイコン。
*   インポートダイアログ内のアプリケーションアイコンは以下から取得されています:
    *   OneNote, Google Keep, Evernote には[Material Design
        Icons](https://pictogrammers.com/library/mdi/)。
    *   Notion, Obsidian には [Font Awesome](https://fontawesome.com/) 。
    *   Anytype には [SVGicons.com](https://svgicons.com/icon/187676/anytype)。
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        for Samsung Notes（パブリックドメイン）。
*  LLM プロバイダーのアイコンは [Lobe Icons](https://lobehub.com/icons) を使用。

Trilium は、その基盤となる技術なしには実現できませんでした:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - テキストノートのビジュアルエディタ。
* [CodeMirror](https://github.com/codemirror/CodeMirror) -
  膨大な数の言語をサポートするコードエディター。
* [Mermaid](https://github.com/mermaid-js/mermaid)
  -マーメイド記法の図を描画します。そのパーサーは、構文ハイライトのモデルとして機能します。
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - マーメイド構文ハイライトの基盤となるものです。
* [Excalidraw](https://github.com/excalidraw/excalidraw) - Canvas
  ノートで使用される無限のホワイトボード。
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) -
  マインドマップ機能を提供します。
* [Leaflet](https://github.com/Leaflet/Leaflet) - 地理マップをレンダリングします。
* Tabulator](https://github.com/olifolkerd/tabulator) -
  コレクションで使用されるインタラクティブなテーブル。
* [FancyTree](https://github.com/mar10/fancytree) - 他に類を見ない機能豊富なツリーライブラリ。

## 🤝 サポート

Triliumは
[数百時間もの作業](https://github.com/TriliumNext/Trilium/graphs/commit-activity)
によって構築・維持されています。皆様のご支援により、オープンソースとしての維持、機能の向上、ホスティングなどの費用を賄うことができます。

次の方法で、アプリケーションの主な開発者 ([eliandoran](https://github.com/eliandoran))
をサポートすることを検討してください:

- [GitHub Sponsors](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 ライセンス

Copyright 2017-2026 zadam, Elian Doran, and other contributors

このプログラムはフリーソフトウェアです: フリーソフトウェア財団(Software Foundation) が発行する GNU Affero
一般公衆利用許諾書(GNU Affero General Public License) のバージョン 3、または (選択により)
それ以降のバージョンの規約に従って、このプログラムを再配布および/または改変することができます。
