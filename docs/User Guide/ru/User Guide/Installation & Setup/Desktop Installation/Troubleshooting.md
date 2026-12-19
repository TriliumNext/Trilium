# Устранение неполадок
## Trilium отображает только пустое окно

Trilium использует Electron, который основан на Chromium (открытой альтернативе Google Chrome); для повышения производительности он задействует _аппаратное ускорение GPU_. В некоторых случаях несовместимость видеокарты (особенно на старых моделях встроенной графики) может приводить к тому, что интерфейс вообще не отрисовывается, и появляется пустое окно. 

Чтобы обойти эту проблему, попробуйте запустить Trilium со следующим аргументом командной строки:

```
trilium --disable-gpu
```

Если это не помогло, попробуйте также следующие команды:

*   `trilium --disable-gpu-compositing`
*   `ELECTRON_OZONE_PLATFORM_HINT=x11 trilium` (принудительно включает отрисовку через X11 в Wayland)

Если после этого Trilium отображается корректно, в приложении есть встроенная настройка для отключения ускорения GPU: перейдите в <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Настройки</a> → _Внешний вид_, найдите раздел _Производительность_ и снимите флажок _Аппаратное ускорение (GPU)_.

## Trilium закрывается при запуске с ошибкой песочницы (Linux)

Окна Trilium работают в песочнице Chromium. Обычно для изоляции Chromium использует непривилегированные пользовательские пространства имён. Если система не разрешает их создание, Chromium запускает вспомогательную программу `chrome-sandbox`. В Ubuntu 23.10 и более новых версиях создание таких пространств имён ограничивает AppArmor, поэтому там используется второй способ. Для работы `chrome-sandbox` владельцем файла должен быть `root`, а в правах доступа должен быть установлен бит setuid (режим `4755`).

Пакет `.deb` устанавливает `chrome-sandbox` именно с такими правами, а версия из Flathub использует песочницу Flatpak. Поэтому обе версии запускаются без дополнительных действий. При распаковке архива `.zip` владельцем файла становится ваш пользователь, и сразу после запуска Trilium завершается с ошибкой:

```
FATAL:setuid_sandbox_host.cc The SUID sandbox helper binary was found, but is not configured correctly. Rather than run without sandboxing I'm aborting now. You need to make sure that …/chrome-sandbox is owned by root and has mode 4755.
```

Варианты решения в порядке предпочтения:

*   Вместо архива `.zip` установите пакет `.deb` или версию из Flathub (см. <a class="reference-link" href="../Desktop%20Installation.md">Установка на компьютер</a>).
*   Если вы хотите продолжать пользоваться версией из архива, настройте вспомогательную программу вручную:

    1.  Переименуйте распакованную папку, чтобы полный путь к ней не содержал пробелов. По умолчанию она называется `Trilium Notes-linux-x64`. Из-за пробела программа с установленным битом setuid не сможет запустить Trilium: появятся ошибки `LaunchProcess: failed to execvp` и `Zygote process exited prematurely`.

        ```sh
        mv "Trilium Notes-linux-x64" trilium-linux-x64
        ```
    2.  Назначьте `root` владельцем `chrome-sandbox` и установите бит setuid:

        ```sh
        cd trilium-linux-x64
        sudo chown root:root chrome-sandbox
        sudo chmod 4755 chrome-sandbox
        ```
    3.  Запустите Trilium командой `./trilium`.

    Повторяйте эти действия после распаковки каждой новой версии.
*   Запустите Trilium командой `./trilium --no-sandbox`.

> [!WARNING]
> Параметр `--no-sandbox` отключает песочницу Chromium для всего приложения, включая веб-страницы, материалы из веб-клиппера и импортированный HTML, которые отображает Trilium. Это временный способ запустить приложение. Не используйте его постоянно.

### В сообщении об ошибке упоминается `credentials.cc`

В некоторых установках Ubuntu Trilium, в том числе из пакета `.deb`, завершается с другой ошибкой:

```
FATAL:credentials.cc Check failed: . : Permission denied (13)
```

Это происходит, когда AppArmor ограничивает пользовательские пространства имён, но профиль `unprivileged_userns` не загружен, например в сеансе Ubuntu с загрузочного носителя. В этом случае Chromium даже не пытается запустить `chrome-sandbox`. Чтобы исправить ошибку, создайте для Trilium профиль AppArmor, разрешающий пользовательские пространства имён:

```sh
sudo tee /etc/apparmor.d/trilium > /dev/null << 'EOF'
abi <abi/4.0>,
include <tunables/global>

profile trilium /usr/lib/trilium/trilium flags=(unconfined) {
  userns,
  include if exists <local/trilium>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/trilium
```

Пакет `.deb` устанавливает Trilium в `/usr/lib/trilium/trilium`. Если вы используете архив `.zip`, замените этот путь полным путём к исполняемому файлу `trilium` в распакованной папке.

Чтобы отличить одну ошибку от другой, выполните `journalctl -k | grep userns_create`. Сообщение `failed to find unprivileged_userns profile` означает, что нужен описанный выше профиль. Если видите `transitioning profile`, следуйте инструкции для `chrome-sandbox`.