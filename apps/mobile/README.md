# Seamind Mobile

Independent Android application for Seamind. The initial shell is built with Tauri 2.12.4, React 19 and Vite.

## Windows development

The Android toolchain must provide a JDK, Android SDK Platform Tools, Android SDK Build Tools, the Android SDK command-line tools and the Android NDK. Configure `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME`, then add the Rust Android targets:

```powershell
rustup target add aarch64-linux-android x86_64-linux-android
```

On Windows, enable Developer Mode (or grant the current user symbolic-link privilege) so Tauri can link the compiled Rust library into the Android project. The Gradle project invokes the workspace-local Tauri CLI, so the mobile workspace dependencies must be installed before building.

Run the workspace install from the repository root, then start the Android app:

```powershell
corepack pnpm@9.15.9 install --filter @markmap/mobile... --frozen-lockfile
corepack pnpm@9.15.9 --filter @markmap/mobile tauri android dev
```

Build a sideloadable arm64 debug APK with:

```powershell
corepack pnpm@9.15.9 --filter @markmap/mobile tauri android build --debug --apk --target aarch64
```

The generated Android project is checked in, so `tauri android init` is only needed when intentionally regenerating it. The Vite dev URL stays on port 1421. Android debug builds keep cleartext traffic disabled by default and allow it only for Tauri's local `tauri.localhost` dev origin; the release manifest has no debug exception.

This app keeps the architecture plan's Tauri 2.12.4 pin. Tauri 2.13.0 adds the Android 17 `ACCESS_LOCAL_NETWORK` permission handling needed by `tauri android dev` on physical Android 17 devices; upgrade the CLI, Rust crates and generated Android project together before using such a device for PR1 acceptance.

## Player (P1–P3)

The mobile player opens YouTube videos through the IFrame API and HTTPS DASH streams through Shaka. It provides play/pause, seek, status/error reporting, resume position and a recent-played list. The separate P0 compatibility probe remains accessible from the home screen.

The player code is divided by responsibility: `src/player/MobilePlayer.tsx` coordinates playback and screen state, `MobilePlayerLibrary.tsx` renders the queue, playlists and history, `player-source.ts` handles source parsing and the YouTube API loader, and `mobile-player-api.ts` / `mobile-media-api.ts` provide typed bridges to SQLite and Android Media3. Keep persistence and background playback in the native layers rather than duplicating them in the WebView. When changing media or returning from background, save a position with the media ID and the old player's own time snapshot; ignore late async results from a previously selected item.

Mobile playback history and progress live in the app data directory as `mobile-player.sqlite3` (schema version 2). The schema adds metadata, named playlists and an ordered queue. Progress follows the desktop player's five-second/quarter-video save threshold and near-end watched rule. The queue and playlists survive process restarts; the mobile database is independent of the desktop `player.sqlite3` and is not part of Markdown/task sync.

YouTube title, author, duration and thumbnail are taken from the IFrame API when available. DASH duration, subtitle tracks and variant heights come from Shaka. Metadata is kept in SQLite for recent items, playlists and queue entries. This stage does not download video segments for offline playback.

When a playing HTTPS DASH stream leaves the foreground, the Android Activity lifecycle hands its URL and position to a Media3 `MediaSessionService`. Android owns audio focus, a foreground media notification and its play/pause action until the app returns, when the position is transferred back to the WebView player. The service uses Media3 ExoPlayer 1.11.1. YouTube remains an IFrame player and pauses when the app is backgrounded; the desktop YouTube resolver, local proxy, BotGuard, SABR and MPV chain are desktop-only.

## Android package and acceptance (P4)

The project targets API 37 with API 24 as its minimum. Build an ARM64 APK using the command above. The manual `Seamind Android APK` GitHub Actions workflow builds an ARM64 debug APK artifact. This is a sideloadable development artifact, not a signed production release. Production signing requires a release keystore and a separate signing configuration.

On an ARM64 phone with USB debugging, install the debug APK with `adb install -r <apk>` and check YouTube/DASH foreground playback, DASH notification play/pause, background-to-foreground progress transfer, audio route changes, subtitles and playlists. The API 24 x86_64 emulator verifies the minimum Android version, but does not replace ARM64 device acceptance.

When building the Rust Android library manually for a packaged APK, pass `--features tauri/custom-protocol` to `cargo build`. Without it, Tauri tries to load the Vite development URL (`localhost:1421`) instead of the bundled assets.
