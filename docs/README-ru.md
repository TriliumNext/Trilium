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

## ⏬ Загрузка
- [Последний релиз](https://github.com/TriliumNext/Trilium/releases/latest) –
  стабильная версия, подойдёт для большинства пользователей.
- [Ночной сборка](https://github.com/TriliumNext/Trilium/releases/tag/nightly) –
  нестабильная разрабатываемая версия, ежедневно обновляемая с добавлением новых
  функций и исправлений.

<a href="https://play.google.com/store/apps/details?id=org.triliumnotes.trilium"><img src="./google-play-badge.png" alt="Get it on Google Play" width="200" align="middle"></a>
<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144" align="middle"></a>

## 📚 Документация

**Полная документация по адресу
[docs.triliumnotes.org](https://docs.triliumnotes.org/)**

Документация доступна в нескольких форматах:
- **Онлайн Документация**: Полная документация доступна по адресу:
  [docs.triliumnotes.org](https://docs.triliumnotes.org/)
- **Справка в приложении**: Нажмите`F1` в Trilium для доступа к этой
  документации прямо в приложении
- **GitHub**: Ознакомьтесь с [Руководством
  пользователя](./User%20Guide/User%20Guide/) в этом репозитории

### Важные Ссылки
- [Руководство по началу работы](https://docs.triliumnotes.org/)
- [Инструкция по установке](https://docs.triliumnotes.org/user-guide/setup)
- [Установка
  Docker](https://docs.triliumnotes.org/user-guide/setup/server/installation/docker)
- [Upgrading Trilium](https://docs.triliumnotes.org/user-guide/setup/upgrading)
- [Основные идеи и
  возможности](https://docs.triliumnotes.org/user-guide/concepts/notes)

## 🎁 Возможности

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
* Быстрая и простая [навигация между
  заметками](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-navigation),
  полнотекстовый поиск и [режим фокуса на
  заметке](https://docs.triliumnotes.org/user-guide/concepts/navigation/note-hoisting)
* Бесшовное [версионирование
  заметки](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions)
* Специальные
  [атрибуты](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes)
  позволяют гибко организовать структуру, используются для поиска и продвинутого
  [скриптинга](https://docs.triliumnotes.org/user-guide/scripts)
* Optional [AI assistant](https://docs.triliumnotes.org/user-guide/llm) that
  works on your notes with the provider of your choice, including models running
  on your own hardware, and an [MCP
  server](https://docs.triliumnotes.org/user-guide/llm/mcp) for external AI
  tools
* UI translated into many languages by the community
* Интеграция [OpenID and TOTP
  integration](https://docs.triliumnotes.org/user-guide/setup/server/mfa) для
  более безопасного входа
* [Синхронизация](https://docs.triliumnotes.org/user-guide/setup/synchronization)
  заметок со своим сервером
  * существуют [сторонние сервисы для хостинга сервера
    синхронизации](https://docs.triliumnotes.org/user-guide/setup/server/cloud-hosting)
* [Публикация](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing)
  заметок в открытом доступе в Интернете
* Надёжное
  [шифрование](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes)
  с детализацией по каждой заметке
* [Скрипты](https://docs.triliumnotes.org/user-guide/scripts) - см. [продвинутые
  примеры](https://docs.triliumnotes.org/user-guide/advanced-usage/advanced-showcases)
* [REST API](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) для
  автоматизации
* Хорошо масштабируется, как по удобству использования, так и по
  производительности до 100000 заметок
* Desktop application, Android app, and a touch optimized [mobile
  frontend](https://docs.triliumnotes.org/user-guide/setup/mobile-frontend) for
  smartphones and tablets
* Встроенная [тёмная
  тема](https://docs.triliumnotes.org/user-guide/concepts/themes), поддержка
  пользовательских тем
* [Import](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps)
  from OneNote, Notion, Evernote, Google Keep, Obsidian and more, [Markdown
  import &
  export](https://docs.triliumnotes.org/user-guide/concepts/import-export/markdown),
  and [printing and export to
  PDF](https://docs.triliumnotes.org/user-guide/concepts/notes/printing-and-pdf-export)
* [Web Clipper](https://docs.triliumnotes.org/user-guide/setup/web-clipper) для
  удобного сохранения веб-контента
* Настраиваемый пользовательский интерфейс (кнопки боковой панели,
  пользовательские виджеты и т. д.)
* [Метрики](https://docs.triliumnotes.org/user-guide/advanced-usage/metrics), а
  также панель мониторинга Grafana.

✨ Check out the following third-party resources/communities for more
Trilium-related goodies:

- [awesome-trilium](https://github.com/Nriver/awesome-trilium) - сторонние темы,
  скриптов, плагинов и многого другого.
- [TriliumRocks!](https://trilium.rocks/) — обучающие материалы, руководства и
  многое другое.

## 💬 Обсудите с нами

Приглашаем вас присоединиться к нашим официальным обсуждениям. Мы будем рады
узнать о ваших предложениях по улучшению, идеях или проблемах!

- [Matrix](https://matrix.to/#/#triliumnext:matrix.org) (Для оперативной
  коммуникации.)
  - Комната `General` в Matrix также подключена к
    [XMPP](xmpp:discuss@trilium.thisgreat.party?join)
- [Обсуждения на Github](https://github.com/TriliumNext/Trilium/discussions)
  (Для асинхронных обсуждений.)
- [Github Issues](https://github.com/TriliumNext/Trilium/issues) (Для сообщений
  об ошибках и запросов на добавление новых функций.)

## 🏗 Установка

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

Если ваш дистрибутив указан в таблице ниже, используйте пакет, соответствующий
вашему дистрибутиву.

[![Доступность](https://repology.org/badge/vertical-allrepos/trilium.svg)](https://repology.org/project/trilium/versions)

<a href="https://flathub.org/en/apps/org.triliumnotes.Trilium"><img src="./flathub-badge.svg" alt="Get it on Flathub" width="144"></a>

The [latest release
page](https://github.com/TriliumNext/Trilium/releases/latest) also has `.deb`
and `.rpm` packages, an AppImage and a `.zip` that runs without installing.

### Браузер (любая ОС)

Если вы используете серверную установку (см. ниже), вы можете получить прямой
доступ к веб-интерфейсу (который практически идентичен настольному приложению).

В настоящее время поддерживаются (и протестированы) только последние версии
Chrome и Firefox.

### Мобильная версия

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

### Сервер

To install Trilium on your own server (including via Docker from
[Dockerhub](https://hub.docker.com/r/triliumnext/trilium)) follow [the server
installation docs](https://docs.triliumnotes.org/user-guide/setup/server).


## 💻 Участвуйте в разработке

### Переводы

Если вы являетесь носителем языка, помогите нам перевести Trilium, перейдя на
нашу [страницу Weblate](https://hosted.weblate.org/engage/trilium/).

Что сделано на данный момент:

[![Статус
перевода](https://hosted.weblate.org/widget/trilium/multi-auto.svg)](https://hosted.weblate.org/engage/trilium/)

### Код

Скачайте репозиторий, установите зависимости с помощью `pnpm`, затем запустите
сервер (доступен по адресу http://localhost:8080):
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run server:start
```

### Документация

Скачайте репозиторий, установите зависимости с помощью `pnpm`, затем запустите
окружение, необходимое для редактирование документации:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm edit-docs:edit-docs
```

Или если у вас установлен Nix:
```shell
# Запуск напрямую
nix run .#edit-docs

# Или запуск в профиле
nix profile install .#edit-docs
trilium-edit-docs
```


### Сборка исполняемого файла
Скачайте репозиторий, установите зависимости с помощью `pnpm`, затем соберите
приложение для Windows:
```shell
git clone https://github.com/TriliumNext/Trilium.git
cd Trilium
pnpm install
pnpm run --filter desktop electron-forge:make --arch=x64 --platform=win32
```

Для получения подробностей, смотрите [документы
разработки](https://github.com/TriliumNext/Trilium/tree/main/docs/Developer%20Guide/Developer%20Guide).

### Документация для разработчиков

Пожалуйста, ознакомьтесь с
[руководством](https://github.com/TriliumNext/Trilium/blob/main/docs/Developer%20Guide/Developer%20Guide/Environment%20Setup.md)
для получения подробной информации. Если у вас возникнут дополнительные вопросы,
вы можете связаться с нами, используя ссылки, указанные в разделе «Обсудите с
нами» выше.

## 💖 Спонсоры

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

## 👏 Благодарности

* [zadam](https://github.com/zadam) for the original concept and implementation
  of the application, and for handing the project over to the community.
* [Sarah Hussein](https://github.com/Sarah-Hussein) за создание иконки
  приложения.
* [nriver](https://github.com/nriver) за работу по интернационализации.
* [Thomas Frei](https://github.com/thfrei) за его оригинальную работу над
  Холстом.
* [antoniotejada](https://github.com/nriver) за оригинальный виджет подсветки
  синтаксиса.
* [Tabler Icons](https://tabler.io/icons) за системные иконки.
*   Значки приложений в диалоговом окне импорта взяты из:
    *   [Material Design Icons](https://pictogrammers.com/library/mdi/) для
        OneNote, Google Keep, Evernote.
    *   [Font Awesome](https://fontawesome.com/) для Notion, Obsidian.
    *   [SVGicons.com](https://svgicons.com/icon/187676/anytype) для Anytype.
    *   [Wikimedia
        Commons](https://commons.wikimedia.org/wiki/File:Samsung_Notes_icon_2025.svg)
        для Samsung Notes (общественное достояние).
*  Значки поставщиков LLM взяты из[Lobe Icons](https://lobehub.com/icons).

Trilium не существовал бы без технологий, лежащих в его основе:

* [CKEditor 5](https://github.com/ckeditor/ckeditor5) - основной текстовый
  редактор.
* [CodeMirror](https://github.com/codemirror/CodeMirror) - редактор кода с
  поддержкой огромного количества языков.
* [Mermaid](https://github.com/mermaid-js/mermaid) - отображает диаграммы
  заметок Mermaid; его парсеры служат моделью для подсветки синтаксиса.
* [codemirror-lang-mermaid](https://github.com/inspirnathan/codemirror-lang-mermaid)
  - основа подсветки синтаксиса Mermaid.
* [Excalidraw](https://github.com/excalidraw/excalidraw) - бесконечная белая
  доска, используемая в заметках типа "Холст".
* [Mind Elixir](https://github.com/SSShooter/mind-elixir-core) - обеспечивает
  функционирование интеллект-карты.
* [Leaflet](https://github.com/Leaflet/Leaflet) - отображение географических
  карт.
* [Tabulator](https://github.com/olifolkerd/tabulator) - интерактивные таблицы,
  используемые в коллекциях.
* [FancyTree](https://github.com/mar10/fancytree) - многофункциональная
  библиотека дерева, не имеющая себе равных.

## 🤝 Поддержка

На создание и поддержку Trilium затрачены [сотни часов
работы](https://github.com/TriliumNext/Trilium/graphs/commit-activity). Ваша
поддержка помогает ему оставаться open-source, улучшает функции и покрывает
расходы, такие как хостинг.

Вы также можете поддержать главного разработчика приложения
([eliandoran](https://github.com/eliandoran)) с помощью:

- [Спонсоры GitHub](https://github.com/sponsors/eliandoran)
- [PayPal](https://paypal.me/eliandoran)
- [Buy Me a Coffee](https://buymeacoffee.com/eliandoran)

## 🔑 Лицензия

Copyright 2017-2026 zadam, Elian Doran, and other contributors

Эта программа является бесплатным программным обеспечением: вы можете
распространять и/или изменять ее в соответствии с условиями GNU Affero General
Public License, опубликованной Free Software Foundation, либо версии 3 Лицензии,
либо (по вашему выбору) любой более поздней версии.
