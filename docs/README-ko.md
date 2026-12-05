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

## ⏬ 다운로드
- [최신 릴리스](https://github.com/TriliumNext/Trilium/releases/latest) – 대부분의 사용자에게
  권장되는 안정 버전입니다.
- [나이틀리 빌드](https://github.com/TriliumNext/Trilium/releases/tag/nightly) – 최신
  기능과 수정 사항이 매일 반영되는 불안정한 개발 버전입니다.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 문서

**[docs.triliumnotes.org](https://docs.triliumnotes.org/)에서 전체 문서를 확인하세요**

문서는 다양한 형식으로 제공됩니다:
- **온라인 문서**: [docs.triliumnotes.org](https://docs.triliumnotes.org/)에서 전체 문서를
  확인할 수 있습니다
- **앱 내 도움말**: Trilium에서 `F1` 키를 누르면 애플리케이션 내에서 동일한 문서에 바로 접근할 수 있습니다
- **GitHub**: 이 저장소의 [사용자 가이드](./User%20Guide/User%20Guide/)를 살펴보세요

### 바로가기
- [시작하기 가이드](https://docs.triliumnotes.org/)
- [설치 방법](https://docs.triliumnotes.org/user-guide/setup)
- [Docker
  설정](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [기본 개념 및 기능](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 주요 기능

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
* [노트 간 빠르고 편리한
  탐색](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  전체 텍스트 검색 및 [노트 루트
  보기](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* 원활한 [노트 버전
  관리](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* 노트 [속성](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)을
  활용한 노트 구성, 검색 및 고급 [스크립팅](https://docs.triliumnotes.org/user-guide/scripts)
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* 더 안전한 로그인을 위한 [OpenID 및 TOTP 직접
  연동](https://docs.triliumnotes.org/user-guide/setup/server/mfa)
* 자체 호스팅 동기화 서버를 통한
  [동기화](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  * [동기화 서버 호스팅을 제공하는 서드 파티
    서비스](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)도
    이용 가능
* 노트를 공개 인터넷에
  [공유](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)(게시)
* 노트별로 적용할 수 있는 강력한 [노트
  암호화](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
* [스크립팅](https://docs.triliumnotes.org/user-guide/scripts) - [고급 활용
  사례](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
  참고
* 자동화를 위한 [REST
  API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi)
* 10만 개가 넘는 노트에서도 뛰어난 사용성과 성능 확장성
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* 기본 제공 [다크 테마](https://docs.triliumnotes.org/user-guide/concepts/themes) 및 사용자
  테마 지원
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* 웹 콘텐츠를 간편하게 저장하는 [웹
  클리퍼](https://docs.triliumnotes.org/user-guide/setup/web-clipper)
* 사용자 지정 가능한 UI(사이드바 버튼, 사용자 지정 위젯 등)
* [메트릭](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics)과
  Grafana 대시보드를 함께 제공합니다.

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- 서드파티 테마, 스크립트, 플러그인 등은
  [awesome-trilium](https://github.com/Nriver/awesome-trilium)에서 확인할 수 있습니다.
- 튜토리얼, 가이드 등은 [TriliumRocks!](https://trilium.rocks/)에서 확인할 수 있습니다.

## 💬 커뮤니티와 소통하기

공식 커뮤니티 대화에 자유롭게 참여해 주세요. 원하는 기능, 제안 또는 문제에 관한 의견을 기다립니다!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org)(실시간 토론용)
  - `General` Matrix 방은 [XMPP](xmpp:discuss@trilium.thisgreat.party?join)와도 연동되어
    있습니다
- [GitHub Discussions](https://github.com/TriliumNext/Trilium/discussions)(비동기
  토론)
- [GitHub Issues](https://github.com/TriliumNext/Trilium/issues)(버그 신고 및 기능 요청)

## 🏗 설치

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

사용 중인 배포판이 아래 표에 있다면 해당 배포판용 패키지를 사용하세요.

[![패키징
상태](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### 브라우저(모든 운영 체제)

서버 설치를 사용하면(아래 참조) 데스크톱 앱과 거의 동일한 웹 인터페이스에 바로 접속할 수 있습니다.

현재는 최신 버전의 Chrome과 Firefox만 지원하고 테스트합니다.

### 모바일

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

### 서버

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 기여하기

### 번역

한국어 사용자라면 [Weblate 페이지](https://hosted.weblate.org/engage/trilium/)에서 Trilium
번역에 참여해 주세요.

현재까지 지원되는 언어는 다음과 같습니다:

[![번역
상태](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### 코드

저장소를 다운로드하고 `pnpm`으로 종속성을 설치한 다음 서버를 실행합니다(http://localhost:8080 에서 이용 가능):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### 문서

저장소를 다운로드하고 `pnpm`을 사용하여 종속성을 설치한 다음 문서 편집에 필요한 환경을 실행하세요.
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

또는 Nix가 설치되어 있다면 다음 명령을 사용하세요:
```shell
# Run directly
nix run .#edit-docs

# Or install to your profile
nix profile install .#edit-docs
trilium-edit-docs
```


### 실행 파일 빌드
저장소를 다운로드하고 `pnpm`을 사용하여 종속성을 설치한 다음 Windows용 데스크톱 앱을 빌드하세요.
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

자세한 내용은 [개발
문서](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide)를
확인하세요.

### 개발자 문서

자세한 내용은 [문서
안내서](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)를
확인하세요. 질문이 더 있다면 위의 ‘커뮤니티와 소통하기’ 섹션에 있는 링크를 통해 문의해 주세요.

## 💖 후원자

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

## 👏 감사의 말

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* [Sarah Hussein](https://github.com/Sarah-Hussein)은 애플리케이션 아이콘을 디자인했습니다.
* [nriver](https://github.com/nriver)는 국제화 작업에 기여했습니다.
* [Thomas Frei](https://github.com/thfrei)는 캔버스의 초기 구현에 기여했습니다.
* [antoniotejada](https://github.com/nriver)는 최초의 구문 강조 위젯을 만들었습니다.
* [Tabler Icons](https://tabler.io/icons)는 시스템 트레이 아이콘을 제공합니다.
*   가져오기 대화 상자에 사용된 애플리케이션 아이콘의 출처:
    *   OneNote, Google Keep, Evernote에는 [Material Design
        Icons](https://pictogrammers.com/library/mdi/)을 사용합니다.
    *   Notion, Obsidian에는 [Font Awesome](https://fontawesome.com/)을 사용합니다.
    *   Anytype에는 [SVGicons.com](https://svgicons.com/icon/187676/anytype)을
        사용합니다.
    *   삼성 노트 이미지는 [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        제공 (퍼블릭 도메인).
*  LLM 제공업체 아이콘은 [Lobe Icons](https://lobehub.com/icons)에서 가져왔습니다.

Trilium은 다음 기반 기술이 있었기에 만들어질 수 있었습니다:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - 텍스트 노트용 시각적 편집기입니다.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - 수많은 언어를 지원하는 코드
  편집기입니다.
* [Mermaid](https://github.com/mermaid-js/mermaid) - Mermaid 노트의 다이어그램을 렌더링합니다.
  Mermaid의 파서는 해당 노트의 구문 강조를 구현하는 데 모델로 사용됩니다.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - Mermaid 구문 강조의 기반입니다.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - Canvas 노트에서 사용되는 무한
  화이트보드입니다.
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - 마인드맵 기능을 제공합니다.
* [Leaflet](https://github.com/Leaflet/Leaflet) - 지리 지도를 렌더링합니다.
* [Tabulator](https://github.com/olifolkerd/tabulator) - 컬렉션에서 사용하는 대화형 표입니다.
* [FancyTree](https://github.com/mar10/fancytree) - 독보적으로 기능이 풍부한 트리 라이브러리입니다.

## 🤝 후원

Trilium은 [수백 시간에 걸친
작업](https://github.com/TriliumNext/Trilium/graphs/commit-activity)으로 개발되고 유지
관리됩니다. 후원금은 Trilium을 오픈 소스로 유지하고 기능을 개선하며 호스팅 등의 비용을 충당하는 데 사용됩니다.

애플리케이션의 주 개발자([eliandoran](https://github.com/eliandoran))를 다음 방법으로 후원해 주세요:

- [GitHub 스폰서](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 라이선스

Copyright 2017-2026 zadam, Elian Doran, and other contributors

이 프로그램은 자유 소프트웨어입니다. Free Software Foundation에서 공표한 GNU Affero General Public
License 버전 3 또는 (선택에 따라) 그 이후 버전의 조건에 따라 이 프로그램을 재배포하거나 수정할 수 있습니다.
