# Working on a Boox tablet

How to build, measure and look at the firmware ink on the device. The rules these methods produced
are in `SKILL.md`; this file is the how.

## Build and install the APK

The firmware ink is part of every build of the mobile app. On NixOS there is no system JDK: take
JDK 21 from nixpkgs and the Android SDK from Android Studio's location.

```bash
pnpm --filter @triliumnext/mobile sync           # only after a change to the web side
cd apps/mobile/android
export JAVA_HOME=$(nix-shell -p jdk21 --run 'echo $JAVA_HOME') ANDROID_HOME=$HOME/Android/Sdk
./gradlew assembleDebug --no-daemon                          # app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest --tests 'org.triliumnotes.trilium.boox.*' --no-daemon
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb shell pm enable org.triliumnotes.trilium.debug           # a sideloaded package installs disabled
adb shell am start -n org.triliumnotes.trilium.debug/org.triliumnotes.trilium.MainActivity
```

A change to the Java alone needs no `sync`. The debug build has its own application id and database,
beside the nightly.

### Traps, each fixed once

- **Hidden API**: the firmware's methods are hidden from reflection on Android 9 and later.
  `OnyxFirmware` exempts `android.onyx.*` and `View`'s `invalidate` and `refreshScreen` with
  `HiddenApiBypass`, and only on an Onyx device, where `BooxInkPlugin.register()` creates it. A
  method that does not resolve logs `firmware method missing` once.
- **Unit tests compile against `android.jar`**, where `org.json`'s `JSONException` is checked: wrap
  `new JSONObject(…)` in the tests. A field initializer's lambda cannot read a `final` field set in
  the constructor; use a method reference to a private method.

## Logs

```bash
adb logcat -c; adb logcat -v time -s BooxInk:V Capacitor/Console:V AndroidRuntime:E > <file>
```

`BooxInk` holds each configuration (the paper's rectangle in device pixels, the excluded rectangles,
width, style, color, whether enabled), pen down and up, the region each handoff repaints, and the
controller's decisions that leave the firmware off. `Capacitor/Console` is the page's console. A release build forwards no
console lines; the debug build does. A recorder dies when the tablet leaves USB: restart it.

Questions the log answers, and how:

- **Did the firmware draw the stroke?** A stylus contact it draws logs `pen down at x,y: the
  firmware draws`; one it does not draw logs a warning, `not drawn by the firmware`, with each
  input that decided it (`rendering`, `configEnabled`, `onPaper`, the eraser, the pen's buttons and
  the controller's state). `onPaper=false` on the paper means a 0×0 or stale region: read the last
  `Boox ink: configure` line of the page before it.
- **Did the WebView get the pen?** Every stylus contact logs `pen down` and `pen up`. The
  firmware reads the digitizer itself, at a steady 350 points per second on the Go Color 7, which
  no log of the app shows.
- **Was the pen inside the firmware's region?** `pen down writing=` is whether the stylus came down on
  the paper, off the exclusions; a temporary log of the `MotionEvent`'s `getX()`/`getY()` (pixels of
  the WebView) compares it with the configured limit.
  The page's own `pointerdown`, logged to the console with `clientX * devicePixelRatio`, lands on the
  same pixel when the overlay lines up with the WebView.
- **Was the firmware enabled?** The last `configured … enabled=` before the pen down.

Tag temporary logs (`[boox-debug]`) and remove them before committing.

To reproduce without the pen, inject strokes: `adb shell input stylus swipe 300 500 900 560 250`
reaches the WebView's touch listener as a stylus, so the plugin decides and logs as for the pen,
and loops with `sleep` between swipes hit timing windows such as the handoff's pause. The firmware
reads the digitizer, not injected events, so it draws none of them: the log, not the panel, is the
result. Drive the page between strokes with `webview-cdp.mjs eval` (switch tabs through
`glob.appContext.tabManager.activateNoteContext()`, create a note with a `fetch()` to `api/notes`).

## Seeing the screen

| Tool | Shows | Misses |
|---|---|---|
| `adb exec-out screencap -p > f.png` | the WebView's last frame | the firmware's ink, the panel's actual state |
| `adb shell screenrecord --time-limit 180 /sdcard/r.mp4` | every frame the page renders, even those the panel never shows while raw drawing holds it | the firmware's ink |
| a phone's camera | what the user sees: the firmware ink, its lag, artifacts | page frames the panel holds back |

No method on the tablet captures the firmware's ink (`SKILL.md`, "Matching the firmware ink to the
saved stroke", lists the ones that failed), so a before and after of the handoff is two photos.

`adb shell settings put system show_touches 1` marks each touch in a recording (put it back to `0`;
it is `null` by default). Stop a recording early with `adb shell pkill -INT screenrecord`, pull it
with `adb exec-out cat /sdcard/r.mp4 > r.mp4` (`adb pull` silently wrote nothing once), and read it
as a contact sheet:

```bash
nix-shell -p ffmpeg --run "ffmpeg -v error -i r.mp4 -vf 'fps=2,scale=252:-1,tile=8x4' -frames:v 1 sheet.png"
```

`-ss <seconds>` before `-i` starts at a moment, for instance a camera take the user names by its time.

## DevTools on the WebView

The debug build's WebView is inspectable over adb. `scripts/webview-cdp.mjs` forwards the socket and
runs one command:

- `eval '<expression>'`: read the page's state, such as a surface's resolved CSS variables or the
  body's classes.
- `paint-flash [seconds]`: flash every repainted region green, for a screen recording to capture.
  It showed the live stroke's canvas repainted whole on every frame, which turned out not to be the
  cause of anything; compare a good and a bad case before concluding from it.
- `css '<rules>'`: try a style change without a build. Code that reads styles once (the handwriting
  surface reads the desk color when it is created) needs the note reopened.

Never drive the app's UI from here (`adb shell input …`): a tap after a layout change once created a
note in the user's database. The user operates the app; these tools only observe or style.

## Reading the SDK and Boox's own apps

- **The Onyx SDK** is not linked, but it is the reference for what the firmware offers and in what
  order to call it. Its AARs come from
  `http://repo.boox.com/repository/maven-public/com/onyx/android/sdk/` (`maven-metadata.xml` lists
  the versions; `onyxsdk-pen` and `onyxsdk-device`). Decompile a `classes.jar` with jadx as below;
  `scripts/classdump.mjs <file.class>…` prints a class's public fields and methods without a JDK.
  What to read:
  - `pen/touch/SFTouchRender` and `pen/EpdPenManager`: the sequence of the firmware render, which
    `BooxInkPlugin` follows.
  - `device/SDMDevice.createDevice()`: every method of `android.onyx.ViewUpdateHelper` and
    `android.view.View` that the SDK reflects into, with its signature. `Device.detectDeviceIndex()`
    picks that class for Qualcomm boards (`ro.board.platform` is `lito` on the Go Color 7); the
    Rockchip and i.MX classes reach other methods, which `OnyxFirmware` does not cover.
  - `pen/RawInputReader`: its native library only reads the pen from `/dev/input` to call the app
    back, and takes no part in the drawing.
  Take signatures and call order from it, never code: the SDK has no license.
- **Boox's Notes app** is the reference for how the firmware is meant to be driven:
  `adb exec-out cat /system/app/knote2-release/knote2-release.apk > knote.apk`. Decompile only the
  dex files that matter, with a capped heap: the whole APK with eight jadx threads exhausted the
  machine's memory once.

  ```bash
  for f in x/classes*.dex; do strings "$f" | grep -c setRawDrawingRenderEnabled; done   # find the dex
  JAVA_OPTS=-Xmx3g nix-shell -p jadx --run "JAVA_OPTS=-Xmx3g jadx --no-res -j 2 -d out x/classes8.dex"
  ```

  What it gave: `ConfigRawPenArgsUpdateHelper` and `OriginRawPenArgsUpdateHelper` set the pen per
  tool, `ShapeFactory.getStrokeStyle()` maps the marker (type 15) to firmware style 2, the marker's
  default is opaque black at 48 px with `MARKER_PEN_DEFAULT_OPACITY` 0.5, and `MarkerScribbleShape`
  saves it with `PorterDuff.Mode.DARKEN`.

## A method that worked

The slow-desk case took five rounds; the order that finally separated causes:

1. Log what the firmware was told and what it received (region, enabled, points per second).
2. Ask the user exactly which stroke was slow and what slow looked like.
3. Record the screen and, separately, the panel with a camera; match them to the log by time.
4. Test the leading theory by changing one thing without a build (`webview-cdp.mjs css`), and drop
   a theory the test refutes, with its code: a build that skipped the page's live drawing changed
   nothing and was reverted.
