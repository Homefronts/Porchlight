# Native Porchlight: overview

Date: 2026-11-15. Decided with the user in conversation; each project below gets its own design before it is built.

## Why

- Elgato Wave Link (and anything else that routes audio per app) can't capture Porchlight: WebView2 plays the music from `msedgewebview2.exe`, not `porchlight.exe`.
- The user doesn't want Porchlight to be a web browser underneath. Today it runs two WebView2 process trees: the app's, and a hidden session keeper (`src-tauri/src/lib.rs:1361`) that stays open with music.youtube.com loaded.

## What success looks like

Porchlight is one native process tree. Wave Link and Windows' volume mixer see "Porchlight" as the audio source. Every screen, look and layout of today's app exists natively and looks as good or better. It ships first as a **Beta** to current YTubic and Porchlight users, and only when it is as polished as possible.

## Decisions

- **Platforms:** Windows and Linux. macOS is dropped. Linux is tested on the Windows PC through WSL (installed later, when there's a Linux build).
- **Toolkit:** Slint (Rust, GPLv3 like Porchlight). Rejected: iced (custom styling and animation take much more hand-written code), Qt via Rust bindings (heavy C++ toolchain, youngest and most fiddly layer), WinUI 3 (Windows only).
- **Sign-in:** Google sign-in still needs a small web view, opened only while signing in. Nothing else uses a web engine; keeping the session alive must not need a resident hidden browser.
- **Languages:** the parked app-languages work carries over. Slint screens take their text from `src/locales/*.json`; translations are written once the Slint screens are finished.
- **Existing Rust carries over:** downloads, Discord, Last.fm/Libre.fm/ListenBrainz, taskbar buttons, tray, updates, migration.

## Order (three projects, each designed and built in turn)

1. **Native audio engine.** Rust plays the music in `porchlight.exe`; the current web UI drives it through Tauri commands and events. Fixes Wave Link early, and the native app needs this engine anyway.
2. **YouTube Music client in Rust.** Everything in `src/lib/innertube` (about 5,400 lines) and the stores that call it.
3. **Slint interface,** screen by screen. The web UI keeps working until the Slint app covers everything; then the Slint app ships as the Beta.

## Moving existing users over

Added 2026-11-16 at the user's request: current users must be able to move to the native app and keep their data.

- **Already in Rust's files, read in place:** sign-in (encrypted cookie jars and the accounts index), downloads, Last.fm/Libre.fm/ListenBrainz keys and queues, Discord settings. The native app keeps the same app identifier and data folder, so these just work. Project 2 must keep the jar format unchanged.
- **Only inside the web engine:** everything the web app keeps in WebView2 localStorage and IndexedDB, which the native app can't read. That means settings and looks, layout, Rewind history, the queue and resume point, podcast episode progress, pinned playlists, dislikes, search history, lyric files and AI overrides (`src/lib/store/*`, `src/lib/rewind/log.ts`, `src/lib/ai/*`, `src/lib/lyrics/user-files.ts`, and others).
  - The fix is a **web handoff**. A small web-app update writes a full snapshot of that storage to `web-handoff.json` in the data folder, at launch and on quit. It reuses the `HandoffFrontend` format (`src/lib/bridge/handoff.ts`) that the YTubic Plus move already uses.
  - The native app imports the snapshot on its first run and translates each store's saved keys into its own settings.
  - The web storage itself is never touched, so a Beta tester who goes back to the web app finds their data where they left it.
- **When:** the exporter ships in the next ordinary web release, long before the Beta, so every user who updates has a fresh snapshot waiting. The importer is part of project 3. Each Slint screen's design lists which saved keys it takes over.
- **YTubic Plus users** still get the existing move (`src-tauri/src/migrate.rs`), which is Rust and carries over unchanged.
- **NUber's original YTubic** is never touched (standing rule).

## Non-goals for now

- Rewriting features while porting them. The native app matches today's behaviour first; improvements come after.
- macOS.
