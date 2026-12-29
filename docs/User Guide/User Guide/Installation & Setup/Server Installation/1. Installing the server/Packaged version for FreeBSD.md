# Packaged version for FreeBSD
Trilium provides a packaged server for FreeBSD 14 and 15, on x64 (`amd64`) and ARM (`aarch64`). Unlike the [packaged version for Linux](Packaged%20version%20for%20Linux.md), it does not include Node.js, which is installed from the FreeBSD packages instead.

> [!IMPORTANT]
> FreeBSD is supported on a best-effort basis: it is not one of the main platforms of Trilium, and its builds receive less testing. If you encounter any issues, feel free to [report them](../../../Troubleshooting/Reporting%20issues.md).

The packaged server is available since v0.110.0, on the [release page](https://github.com/TriliumNext/Trilium/releases). It is added a few minutes after a release is published. In the commands on this page, replace `[VERSION]` with the version to install, such as `v0.110.0`. The commands use Node.js to select the archive for the architecture of the system, so install it first.

## Trying it out

1.  As `root`, install Node.js:
    
    ```sh
    pkg install node24
    ```
2.  As a regular user, download and extract the server:
    
    ```sh
    fetch https://github.com/TriliumNext/Trilium/releases/download/[VERSION]/TriliumNotes-Server-[VERSION]-freebsd-$(node -p process.arch).tar.xz
    tar -xf TriliumNotes-Server-[VERSION]-freebsd-*.tar.xz
    ```
3.  Start the server from the extracted directory:
    
    ```sh
    cd TriliumNotes-Server-*-freebsd-*/
    ./trilium.sh
    ```
4.  Open `http://[your-server-hostname]:8080` in a browser. The Trilium initialization page should appear.

The server runs until you press <kbd>Ctrl</kbd>+<kbd>C</kbd> or close the terminal. To keep it running, set it up as a service.

## Running as a service

Run all the commands in this section as `root`. They install the server in `/usr/local/trilium` and keep its data in `/var/db/trilium`.

1.  Install Node.js, if you have not done so already:
    
    ```sh
    pkg install node24
    ```
2.  Create a user for the server and its data directory:
    
    ```sh
    pw useradd trilium -c "Trilium server" -d /var/db/trilium -s /usr/sbin/nologin
    install -d -o trilium -g trilium -m 700 /var/db/trilium
    ```
3.  Download and extract the server:
    
    ```sh
    fetch -o /tmp/trilium.tar.xz https://github.com/TriliumNext/Trilium/releases/download/[VERSION]/TriliumNotes-Server-[VERSION]-freebsd-$(node -p process.arch).tar.xz
    mkdir /usr/local/trilium
    tar -xf /tmp/trilium.tar.xz --no-same-owner --strip-components 1 -C /usr/local/trilium
    ```
4.  Create the file `/usr/local/etc/rc.d/trilium`, for example with `ee /usr/local/etc/rc.d/trilium`, and paste this into it:
    
    ```sh
    #!/bin/sh
    
    # PROVIDE: trilium
    # REQUIRE: LOGIN NETWORKING
    # KEYWORD: shutdown
    
    . /etc/rc.subr
    
    name="trilium"
    rcvar="trilium_enable"
    
    load_rc_config $name
    : ${trilium_enable:="NO"}
    
    pidfile="/var/run/trilium.pid"
    trilium_chdir="/usr/local/trilium"
    trilium_env="TRILIUM_DATA_DIR=/var/db/trilium"
    command="/usr/sbin/daemon"
    command_args="-f -R 5 -P $pidfile -u trilium /usr/local/bin/node main.mjs"
    
    run_rc_command "$1"
    ```
5.  Make the file executable, then enable and start the service:
    
    ```sh
    chmod 755 /usr/local/etc/rc.d/trilium
    service trilium enable
    service trilium start
    ```

Trilium now starts on every boot, and restarts if it stops unexpectedly. Open `http://[your-server-hostname]:8080` in a browser to set it up.

*   To check, stop or restart the server, use `service trilium status`, `service trilium stop` or `service trilium restart`.
*   The logs are in `/var/db/trilium/log`.
*   To change settings such as the port, edit `/var/db/trilium/config.ini` and restart the service. See <a class="reference-link" href="../../../Advanced%20Usage/Configuration%20(config.ini%20or%20environment%20variables).md">Configuration (config.ini or environment variables)</a>.

## Updating the server

The data is not in the directory of the server, so that directory can be replaced. As `root`, with the new version as `[VERSION]`:

```sh
fetch -o /tmp/trilium.tar.xz https://github.com/TriliumNext/Trilium/releases/download/[VERSION]/TriliumNotes-Server-[VERSION]-freebsd-$(node -p process.arch).tar.xz
service trilium stop
rm -r /usr/local/trilium
mkdir /usr/local/trilium
tar -xf /tmp/trilium.tar.xz --no-same-owner --strip-components 1 -C /usr/local/trilium
service trilium start
```

## Common issues

### Newer FreeBSD version for package

`pkg` shows this error when its packages are built for a newer release than the one you are running, such as 15.1 when you are on 15.0. Generally, the best solution is to upgrade FreeBSD. To install Node.js without upgrading, ignore the check:

```sh
env IGNORE_OSVERSION=yes pkg install node24
```

Then run `node --version`. If it reports a missing library or symbol instead of a version, FreeBSD needs to be upgraded.

### The service does not start

Stop the service and run the server in the terminal, which shows the error:

```sh
service trilium stop
cd /usr/local/trilium
su -m trilium -c 'env TRILIUM_DATA_DIR=/var/db/trilium /usr/local/bin/node main.mjs'
```

## TLS

Don't forget to [configure TLS](../HTTPS%20\(TLS\).md), which is required for secure usage!