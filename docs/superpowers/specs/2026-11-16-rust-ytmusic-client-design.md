# Project 2: the YouTube Music client in Rust

Part of the native Porchlight effort (see `2026-11-15-native-porchlight-overview.md`). Project 1, the native audio engine, shipped in 1.3.0.

## Why

The Slint app (project 3) can't run TypeScript. Everything Porchlight does to talk to YouTube Music lives in `src/lib/innertube/` (about 5,400 lines of TypeScript). It sends InnerTube requests and turns YouTube's raw JSON into Porchlight's own shapes. That has to exist in Rust before any Slint screen can show real data.

As with the audio engine, today's web interface switches to the Rust client first. The app keeps working the whole time, and the Rust client is proven against real use before Slint depends on it.

## Goals

- Every request and parser in `src/lib/innertube/` runs in Rust and returns the exact data the TypeScript returns today, field for field, in the same JSON shape (`types.ts` and the per-module types).
- The web interface calls it through Tauri commands. The exported function names and signatures in `src/lib/innertube/` stay the same, so the 65 files that import them don't change.
- Sign-in headers, cookie rotation, visitor data and the session-renewal wait all move to Rust, next to the cookie jar they already read.
- The existing innertube tests carry over as Rust tests. New parity tests prove that the Rust and TypeScript parsers agree on recorded real responses before each area switches over.
- The Rust client is a plain Rust module with no Tauri types in its core, so the Slint app can call it directly later.

## Non-goals

- Changing what any screen shows. A known quirk gets ported as-is and noted, not fixed (overview: "matches today's behaviour first").
- Caching. react-query stays the cache for the web interface. Slint caching is decided in project 3.
- The zustand stores. They hold interface state and are rebuilt for Slint in project 3. *(My call: the overview names "the stores that call it" as part of project 2, but they only call the innertube functions. Once those functions are Rust-backed, the stores have nothing YouTube-specific left to port.)*
- Lyrics (`src/lib/lyrics/`, including its separate YouTube Music lyrics path), Last.fm, ListenBrainz, Discord, downloads and stream resolving. These are either already Rust or belong to a later step.
- Stream resolving (`player.ts`) is already yt-dlp in Rust and stays that way.

## Anti-goals

- A second source of truth. Once an area switches, its TypeScript parser is deleted, not kept as a fallback.
- Any change in how the account looks to Google: same client name and version, headers, `hl: "en"`/`gl: "US"`, SAPISIDHASH, X-Goog-PageId and Set-Cookie echoing. A slip here is what got sessions revoked in v0.2.0.
- Personal account data committed to git.

## Approaches

1. **Port our own client to Rust with today's data shapes (picked).** Each area becomes a Rust module returning what the TypeScript returns now. Parity can be proven on the same replies, and every quirk fix carries over.
2. **Adopt a Rust YouTube Music library (rustypipe, ytmapi-rs).** Less code up front, but its data doesn't match Porchlight's, so every screen needs a translation layer. We'd lose our own quirk fixes and wait on their releases when YouTube changes.
3. **Embed a JavaScript engine and run the existing TypeScript.** No rewrite, but the native app would still carry a JavaScript engine, which defeats the point.

The user picked 1.

## Design

### Shape

```
src-tauri/src/ytm/
  mod.rs        Client: post(endpoint, body) -> serde_json::Value; auth; visitor data
  auth.rs       Cookie header + SAPISIDHASH + PageId, Set-Cookie merge, renewal wait
  nodes.rs      shared.ts helpers: runs, thumbnails, durations, continuations, item mappers
  types.rs      serde structs mirroring types.ts (camelCase, same optional fields)
  home.rs explore.rs search.rs album.rs artist.rs playlist.rs radio.rs
  library.rs podcasts.rs mutations.rs account.rs channels.rs browse.rs alternate.rs
  commands.rs   #[tauri::command] ytm_* wrappers, the only Tauri-aware file
  tests/        unit tests ported from *.test.ts + parity tests
```

- **One network path from step 1.** Step 1 turns TypeScript's `innertubePost` into a single `invoke("ytm_post", { endpoint, body })` that returns the raw JSON. From then on every InnerTube request goes through Rust, including those for areas whose parsers are still TypeScript. Auth caching, cookie rotation and visitor data have exactly one owner during the whole migration. Endpoints carrying query strings (`browse?ctoken=…`) pass through verbatim.
- **HTTP stack:** this is the same stack Google sees today. `@tauri-apps/plugin-http` is reqwest 0.12 with rustls and http2. Our `reqwest` 0.12 dependency is the same crate, so Cargo already compiles those features in. The client is built with `use_rustls_tls()`, no cookie store, a hand-built `Cookie` header, and no automatic gzip or brotli (the plugin enables neither). Step 1 includes a test asserting the exact header set a request carries, signed in and signed out. *(My call.)*
- **Errors:** `Result<T, String>` at the command boundary, with the same message text as today (`InnerTube <endpoint> → HTTP <status>: <body…>`) so existing error handling in the web code keeps matching.
- **Auth, without refactoring the jar:** the core client takes a small `Session` trait with three methods: `auth_context()`, `merge_set_cookies(host, lines)` and `wait_ready()`. `lib.rs` implements it with the `AppHandle` by calling the existing jar functions directly, not through IPC. The core stays free of Tauri types, and the jar code (where the v0.2.0 bug lived) isn't restructured. The keeper re-check that `merge_response_cookies` triggers stays exactly where it is. The 5-minute auth cache, reset-on-rotation and "never cache a failure" rules move into the Rust client, ported exactly. `resetInnertube()` calls `ytm_reset_auth`. *(My call.)*
- **Session wait:** `SessionRenewal` gains a `tokio::sync::watch` updated at the same three points where it already emits `session-renewing`, `session-refreshed` and `session-refresh-failed`. `wait_ready()` awaits it with the same 45 s cap as `session-gate.ts`. Nothing about when or how the keeper renews changes. `session-gate.ts` has no other caller besides `shared.ts`, so it is deleted in step 1. *(My call.)*
- **Visitor data:** stored by Rust in the app data folder instead of localStorage. On first run it is seeded once from the localStorage value the web code passes in, so the first requests after the update aren't treated as a fresh visitor.
- **Shapes:** Rust structs serialize to exactly today's JSON. Optional fields are omitted when today's code leaves them `undefined`, and `null` where today's code sets `null`. The parity tests catch any difference here.
- **Commands per area:** each Rust area builds its own request bodies. Commands take the same arguments as today's TypeScript function, and continuation tokens stay opaque strings.
- **Linux:** `secure_store` already has a Linux branch. Committed fixtures run parity on both CI platforms without a real jar.

### Web side

Each `src/lib/innertube/<area>.ts` shrinks to thin `invoke("ytm_…")` calls under the same export names. Pure helpers exported for other code (for example `parseTrackCount`, `SEARCH_FILTERS`, `showIdFromBrowseId`) stay TypeScript when interface code uses them directly. Their Rust twin lives in `nodes.rs`. The plan's first task surveys the 65 importers for the full list of these helpers. Each pair shares one table of test cases, run by both a vitest test and a Rust test. *(My call.)* `youtubei.js` is unused today (only mentioned in comments) and is removed from `package.json`.

TypeScript tests that mock `innertubePost` keep working until their area moves, because the mock sits above `ytm_post`. When an area moves, its tests are rewritten as Rust tests over fixtures, and the TypeScript tests are deleted along with the parser.

### Parity

1. **Record:** in debug builds only, Rust's `post` saves each raw InnerTube response, together with its request body, to a git-ignored folder. From step 1 on, every request passes through `post`, so the recorder sees everything. A coverage check lists every endpoint and browse id with zero recordings, so gaps show up before an area switches. The user browses normally for a few minutes to cover every area.
2. **Golden:** a vitest script runs today's TypeScript parsers on each recording with the network mocked, and writes the parsed output next to it.
3. **Compare:** a Rust test parses every recording and asserts that its output equals the golden output. Both are compared as parsed `serde_json::Value`, not as text, with numbers compared by value (so `1` equals `1.0`). `JSON.stringify` already drops `undefined`, which matches Rust omitting the field. The parsers have no clock or random input (checked), so no other normalising is needed.
   - Mutations are exempt from parity. Their replies are barely parsed, so they get unit tests plus a manual check on a throwaway playlist.
4. **Fixtures:** recordings with personal data stay git-ignored. A small anonymised set (public album, artist, search, playlist, plus the existing podcast fixtures) is committed so CI runs parity too.

An area switches only when it passes parity on every recording. Its TypeScript parser and tests are then deleted.

### Order

The core first, then one area per step, cheapest and most-used first, so problems surface early:

1. client, auth, visitor data, the session wait, and recording. TypeScript `innertubePost` switches to `ytm_post`, so all traffic is Rust from here. This is the step to check sign-in on your real account: stay signed in for a day before going further.
2. `nodes.rs` (the shared helpers) plus the parity tooling
3. album, artist, browse
4. search
5. playlist (pages, continuations, suggestions, shuffle, editable)
6. home and explore
7. radio and watch queue
8. library, account and channels
9. podcasts
10. mutations (likes, playlist edits, follow)
11. alternate source

Each step is a commit set that leaves the app fully working.

## Constraints

- Windows and Linux, and CI must pass on both.
- Run nothing that starts playback on the user's account without asking. Recording happens in a dev build with the user's data backed up first.
- Subagents never launch the app.
- Mutations (likes, playlist edits) are verified on a throwaway playlist the user approves, never on their real library.
- Existing users keep their sign-in: the cookie jar files and the accounts index keep their exact format and location. Visitor data is the only piece moving out of web storage, and it is seeded as described above. The rest of the user migration is in the overview ("Moving existing users over").

## Left to the builder

- Struct names and how `nodes.rs` is split.
- Whether helpers take `&Value` or typed partial structs (expected: `&Value`, matching the TypeScript's loose walking).
- Recording file naming.
