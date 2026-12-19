# Установка на компьютер
Чтобы установить Trilium на компьютер, выполните следующие шаги:

1.  **Скачайте последний выпуск**: получите соответствующий бинарный выпуск для вашей операционной системы со [страницы последнего выпуска](https://github.com/TriliumNext/Trilium/releases/latest) на GitHub.
2.  **Распакуйте пакет**: разархивируйте скачанный пакет в место по вашему выбору.
3.  **Запустите приложение**: запустите Trilium, выполнив исполняемый файл `trilium` внутри распакованной папки.

В Ubuntu 23.10 и новее для запуска версии из архива `.zip` требуется дополнительная настройка (см. <a class="reference-link" href="Desktop%20Installation/Troubleshooting.md">Устранение неполадок</a>). При установке пакета `.deb` или версии из Flathub она не нужна.

## Установка из Flathub

В Linux Trilium также доступен на [Flathub](https://flathub.org/en/apps/org.triliumnotes.Trilium) для x86\_64 и ARM (aarch64). Установите его из центра приложений (например, GNOME Software или KDE Discover) или из терминала:

```sh
flatpak install flathub org.triliumnotes.Trilium
```

Обновления приходят через центр приложений или `flatpak update`, как у любого другого Flatpak.

Версия из Flathub работает в песочнице и хранит свой [каталог данных](Data%20directory.md) в `~/.var/app/org.triliumnotes.Trilium/data/trilium-data`. Она не видит каталог данных установки `.deb`, `.rpm`, AppImage или `.zip` (`~/.local/share/trilium-data`), поэтому запускается с пустой базой данных. Чтобы перенести существующие заметки:

1.  Закройте Trilium и в старой установке, и в Flatpak.
2.  Скопируйте старый каталог данных в песочницу:

    ```sh
    mkdir -p ~/.var/app/org.triliumnotes.Trilium/data
    cp -a ~/.local/share/trilium-data ~/.var/app/org.triliumnotes.Trilium/data/
    ```
3.  Запустите версию из Flathub.

Если `~/.var/app/org.triliumnotes.Trilium/data/trilium-data` уже существует, потому что версия из Flathub запускалась раньше, сначала удалите или переименуйте его.

Песочница также скрывает инструменты командной строки, которые запускают [провайдеры ИИ по подписке](../AI/Providers/Subscription-based%20providers.md) (Claude Code, GitHub Copilot, OpenAI Codex, Google Antigravity); эта страница описывает разрешение, которое позволяет Flatpak запускать их.

## Скрипты запуска

Trilium предлагает различные скрипты запуска для настройки вашего опыта:

*   `trilium-no-cert-check`: запускает Trilium без проверки [TLS-сертификатов](Server%20Installation/HTTPS%20\(TLS\).md), полезно при подключении к серверу с самоподписанным сертификатом.
    *   Альтернативно задайте переменную окружения `NODE_TLS_REJECT_UNAUTHORIZED=0` перед запуском Trilium.
*   `trilium-portable`: запускает Trilium в портативном режиме, где [каталог данных](Data%20directory.md) создаётся внутри каталога приложения, что облегчает перемещение всей установки. Внутренние данные Electron (кэши, словари и т.д.) также хранятся внутри каталога данных, поэтому никакие файлы не пишутся в системный перемещаемый профиль.
*   `trilium-safe-mode`: загружает Trilium в «безопасном режиме», отключая любые скрипты запуска, которые могут вызвать падение приложения.

## Синхронизация

Для пользователей десктопного Trilium, желающих синхронизировать свои данные с серверным экземпляром, обратитесь к руководству по <a class="reference-link" href="Synchronization.md">Синхронизации</a> для подробных инструкций.
