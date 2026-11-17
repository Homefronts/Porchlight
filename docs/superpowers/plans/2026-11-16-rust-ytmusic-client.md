# Rust YouTube Music Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move every InnerTube request and parser in `src/lib/innertube/` into a Tauri-free Rust module, `src-tauri/src/ytm/`. The web UI calls it through `ytm_*` commands under unchanged TypeScript export names, and parity tests prove the Rust output equals today's TypeScript output.

**Architecture:** The network moves first. TypeScript's `innertubePost` becomes `invoke("ytm_post")`, so auth, cookie rotation and visitor data have one owner, in Rust, from Task 3 on. Then shared helpers and the parity harness are built. Then each area moves its parser, gated by parity on recorded real responses, and the TypeScript parser and tests for that area are deleted.

**Tech Stack:** Rust 2021 (rustc 1.100), reqwest 0.12 (rustls, http2), serde/serde_json, tokio, a new `sha1 = "0.10"` dependency; TypeScript, vitest.

**Spec:** `docs/superpowers/specs/2026-11-16-rust-ytmusic-client-design.md` (read it first) and the overview `docs/superpowers/specs/2026-11-15-native-porchlight-overview.md` (section "Moving existing users over").

## Global Constraints

- Request identity unchanged:
  - Client name, version and headers: `clientName: "WEB_REMIX"`, `clientVersion: "1.20260510.02.00"`, `hl: "en"`, `gl: "US"`, `platform: "DESKTOP"`.
  - Context user agent: `"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36,gzip(gfe)"`.
  - Context fields: `originalUrl: "https://music.youtube.com/"`, `user: { lockedSafetyMode: false }`, `request: { useSsl: true }`.
  - `BASE_HEADERS` exactly as `src/lib/innertube/shared.ts:79-90`. The URL is `https://music.youtube.com/youtubei/v1/<endpoint>` plus `?` or `&`, then `prettyPrint=false`.
- `X-Goog-Visitor-Id` is sent when visitor data is known. `Cookie`, `X-Goog-PageId` and `Authorization: SAPISIDHASH <ts>_<sha1hex("<ts> <SAPISID> https://music.youtube.com")>` are sent when signed in. Use `__Secure-3PAPISID`, falling back to `SAPISID`.
- HTTP client: reqwest built with `.use_rustls_tls()`, no cookie store, no gzip or brotli, and http2 allowed (as the plugin does).
- Set-Cookie lines are merged into the jar on every response, including 4xx, before the error check. A merge that changed a value drops the auth cache.
- Auth cache: 5-minute TTL. A failed jar read is never cached. Resets are epoch-guarded so an in-flight read started before a reset can't write back.
- Error text: `InnerTube <endpoint> → HTTP <status>: <first 300 chars of body>`.
- Cookie jar files and the accounts index: format and location unchanged. Don't restructure the jar code in `lib.rs`.
- Core `ytm/` files take no Tauri types. Only `ytm/commands.rs` and the `Session` impl in `lib.rs` touch Tauri.
- Command JSON equals today's TypeScript output: camelCase, fields omitted where TypeScript leaves them `undefined`, `null` where TypeScript sets `null`.
- A port keeps known quirks as they are. Mark each one with `// quirk kept from TS: <what>`.
- Windows and Linux CI green: `cargo test`, `pnpm test`, `pnpm lint`, `pnpm typecheck`.
- No personal account data in git. `.parity/` is git-ignored.
- UI copy has no em or en dashes. The commit trailer is `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Leave `src-tauri/Cargo.toml` line-ending noise out of commits.
- Subagents never launch the app. Run pnpm and cargo from PowerShell with `$env:Path = "$env:USERPROFILE\.cargo\bin;$env:APPDATA\npm;C:\Program Files\CMake\bin;$env:Path"`.

## Review Focus

1. **Signed-out user:** with an empty jar there are no auth headers, requests succeed anonymously, and commands return the same shapes (library calls return what TypeScript returns signed out: an empty list or `null`). Covered in Task 1 (header test) and in each area's signed-out recordings.
2. **Cookie rotation mid-scroll:** during a 1000-track playlist, a response rotates SIDCC. The next request must send the new value and must not re-read the jar for every page. Test in Task 2: `rotation_resets_cache`.
3. **Launch during a keeper renewal:** requests wait until the session gate opens, never past 45 s, and an account switch's renewal raises the gate again. Test in Task 2: `gate_waits_then_opens` and `gate_caps_at_timeout`.
4. **Non-ASCII text** (Korean and Japanese titles, emoji in playlist names): it passes through unchanged, and the 300-char error slice never splits a character. Test in Task 1: `error_text_truncates_on_char_boundary`. Parity recordings must include a Korean or Japanese search.
5. **A YouTube shape the parser has never seen** (a missing renderer or an extra shelf type): Rust skips the item exactly where TypeScript skips it, and never panics. No `unwrap()` on JSON in `ytm/`. Every area task's review checks this, and Task 5 adds `nodes_never_panic_on_garbage`.

---

## The area recipe (used by Tasks 6-14)

Every area task follows these steps. The task itself lists only its files, functions and special cases.

- [ ] **A. Record:** confirm `.parity/recordings/` holds cases for every function the task lists. Run `pnpm parity:golden`; its coverage report lists functions with zero cases. If a function has none, stop and report back. The controller asks the user to browse that screen in the dev build.
- [ ] **B. Golden:** `pnpm parity:golden` writes `.parity/golden/<fn>/<case>.json` for this area's functions using today's TypeScript.
- [ ] **C. Port the tests:** rewrite this area's `*.test.ts` cases as Rust unit tests in `src-tauri/src/ytm/tests/<area>.rs`, with the same inputs and expected values. Run them and see them fail.
- [ ] **D. Port the parser:** write `src-tauri/src/ytm/<area>.rs`, a faithful port of the TypeScript, using `nodes.rs` helpers. No `unwrap()`/`expect()` on JSON.
- [ ] **E. Parity:** add this area's functions to the dispatcher in `src-tauri/src/ytm/tests/parity.rs`. Run `cargo test ytm::tests::parity -- --nocapture`. Expected: every golden case equal for this area, and the committed public fixtures equal too.
- [ ] **F. Commands:** add `ytm_<snake_name>` commands to `ytm/commands.rs` and register them in `lib.rs`'s `invoke_handler`. The arguments are the TypeScript function's parameters, camelCase on the wire.
- [ ] **G. Switch TypeScript:** replace each listed function's body with `invoke<SameType>("ytm_<snake_name>", { …args })`. Keep the export name, signature and exported types. Delete the parsing code and any test that only exercised it. Keep pure helpers that other files import (see the Task 5 twin list).
- [ ] **H. Verify:** `cargo test`, `pnpm test`, `pnpm typecheck`, `pnpm lint`, all green.
- [ ] **I. Commit:** `git commit -m "feat(ytm): <area> parsed in Rust"`.

---

### Task 1: Rust client core (request building, no Tauri)

**Files:**
- Create: `src-tauri/src/ytm/mod.rs`, `src-tauri/src/ytm/auth.rs`, `src-tauri/src/ytm/tests/mod.rs`, `src-tauri/src/ytm/tests/client.rs`
- Modify: `src-tauri/src/lib.rs` (add `mod ytm;`), `src-tauri/Cargo.toml` (add `sha1 = "0.10"`)

**Interfaces:**
- Produces:
  ```rust
  pub type BoxFut<'a, T> = std::pin::Pin<Box<dyn std::future::Future<Output = T> + Send + 'a>>;
  pub struct AuthContext { pub cookie: String, pub page_id: Option<String> }
  pub trait Session: Send + Sync {
      fn auth_context(&self) -> BoxFut<'_, Result<AuthContext, String>>;
      /// Ok(true) when a cookie value changed.
      fn merge_set_cookies(&self, host: String, lines: Vec<String>) -> BoxFut<'_, Result<bool, String>>;
      fn wait_ready(&self) -> BoxFut<'_, ()>;
  }
  pub struct RawResponse { pub status: u16, pub url: String, pub set_cookies: Vec<String>, pub body: String }
  pub trait Net: Send + Sync {
      fn send(&self, req: reqwest::Request) -> BoxFut<'_, Result<RawResponse, String>>;
  }
  pub struct Client { /* session, net, auth cache, visitor */ }
  impl Client {
      pub fn new(session: Arc<dyn Session>, net: Arc<dyn Net>, visitor_path: Option<PathBuf>) -> Self;
      pub async fn post(&self, endpoint: &str, body: serde_json::Value) -> Result<serde_json::Value, String>;
      pub async fn get_text(&self, url: &str, extra: &[(&str, &str)]) -> Result<(u16, String), String>; // account switcher
      pub fn reset_auth(&self);
      pub fn seed_visitor(&self, value: &str); // no-op if one is already stored
  }
  pub struct ReqwestNet(reqwest::Client); // ReqwestNet::new() uses .use_rustls_tls(), no gzip, no cookie store
  // auth.rs
  pub fn auth_headers(ctx: &AuthContext, now_secs: u64) -> Vec<(&'static str, String)>;
  pub fn build_post(endpoint: &str, body: &Value, visitor: Option<&str>, auth: &[(&'static str, String)]) -> reqwest::Request;
  pub fn http_error(endpoint: &str, status: u16, body: &str) -> String;
  ```

- [ ] **Step 1: Write the failing tests** in `ytm/tests/client.rs`:
  - `signed_out_headers_exact`: `build_post("browse", &json!({"browseId":"FEmusic_home"}), None, &[])` gives a header map exactly equal to the 10 `BASE_HEADERS` (names and values from `shared.ts:79-90`). The URL is `https://music.youtube.com/youtubei/v1/browse?prettyPrint=false`. The body JSON has `context.client` equal to the Global Constraints values, with no `visitorData`, and `browseId` at the top level.
  - `query_endpoint_keeps_ctoken`: the endpoint `browse?ctoken=abc` gives the URL `…/browse?ctoken=abc&prettyPrint=false`.
  - `signed_in_headers`: `auth_headers(&AuthContext{cookie:"SAPISID=x; __Secure-3PAPISID=abc".into(), page_id:Some("123".into())}, 1700000000)` gives `Cookie`, `X-Goog-PageId: 123`, and `Authorization` equal to `SAPISIDHASH 1700000000_` + sha1hex(`"1700000000 abc https://music.youtube.com"`). Compute the expected hash in the test with the `sha1` crate.
  - `sapisid_fallback`: a cookie with only `SAPISID=q` hashes `q`. A cookie with neither gives no `Authorization`. An empty cookie gives no headers at all.
  - `visitor_sent_when_known`: `build_post(..., Some("VD"), ...)` has `X-Goog-Visitor-Id: VD` and `context.client.visitorData == "VD"`.
  - `error_text_truncates_on_char_boundary`: `http_error("search", 400, &"한".repeat(400))` equals `"InnerTube search → HTTP 400: "` followed by 300 `한`.
  - `post_merges_cookies_before_error`: a fake `Net` returns status 403 with one set-cookie line. A fake `Session` records the merge. `post` returns `Err` with the `http_error` text, and the merge was recorded.
  - `post_captures_visitor`: a response with `responseContext.visitorData = "NEW"` makes the next request carry `X-Goog-Visitor-Id: NEW`. With a temp `visitor_path`, the file holds `NEW`.
- [ ] **Step 2:** `cargo test ytm::` fails (module missing).
- [ ] **Step 3:** Implement `mod.rs` and `auth.rs`. `post` calls `session.wait_ready()`, then the cached auth, `build_post`, `net.send`, `merge_set_cookies` (ignore its errors; on `Ok(true)` call `reset_auth`), then the error check, then parses the JSON and captures visitor data. Write visitor data to `visitor_path` atomically (temp file, then rename). Read it lazily on first use.
- [ ] **Step 4:** `cargo test ytm::` passes.
- [ ] **Step 5:** Commit `feat(ytm): Rust InnerTube client core`.

### Task 2: Auth cache, session gate and the Tauri glue

**Files:**
- Create: `src-tauri/src/ytm/commands.rs`, `src-tauri/src/ytm/tests/auth_cache.rs`
- Modify: `src-tauri/src/ytm/mod.rs`, `src-tauri/src/lib.rs` (`SessionRenewal`, `announce_renewal`, the boot store near line 4691, `settle_refresh`, the `session-refreshed` emit near line 1677, the `TauriSession` impl, `.manage`, and the `invoke_handler`)

**Interfaces:**
- Consumes: Task 1 `Client`, `Session`, `Net`.
- Produces:
  - Commands:
    - `ytm_post(endpoint: String, body: Value) -> Result<Value, String>`
    - `ytm_reset_auth()`
    - `ytm_seed_visitor(value: String)`
    - `ytm_account_switcher_raw() -> Result<String, String>`. It does a GET to `SWITCHER_URL` from `channels.ts` with the auth headers plus `User-Agent: DESKTOP_UA`, `Referer: https://music.youtube.com/` and `Accept-Language: en-US,en;q=0.9`. It merges cookies. A non-200 status gives `Err("account switcher: HTTP <status>")`, and success returns the body text. Signed out, it returns `Ok("")`.
  - `SessionRenewal` gains `gate: tokio::sync::watch::Sender<bool>` (true means open, default true) and `fn set_gate(&self, open: bool)`.
  - Managed state is `YtmState(Arc<ytm::Client>)`. The visitor file is at `<app_data_dir>/ytm-visitor.txt`.

- [ ] **Step 1: Write the failing tests** in `ytm/tests/auth_cache.rs`, using a fake `Session` that counts `auth_context` calls:
  - `auth_cached_for_ttl`: two posts make one `auth_context` call. With the injected clock advanced 5 min + 1 s, the next post makes a second call. *(Give `Client` an injectable `now: fn() -> Instant`, or a test-only setter.)*
  - `failure_not_cached`: the first `auth_context` returns `Err`, so the post goes out with no auth headers. The second post calls `auth_context` again.
  - `rotation_resets_cache`: a merge returns `Ok(true)`, so the next post calls `auth_context` again.
  - `reset_during_inflight_discards`: `reset_auth()` is called while `auth_context` is pending (the fake waits on a `Notify`). The in-flight result is used for that request but isn't cached, so the next post calls `auth_context` again.
  - `gate_waits_then_opens`: a `watch` channel starts false. A post doesn't send until it's set true.
  - `gate_caps_at_timeout`: the gate stays false, and with tokio paused time the post sends after 45 s.
- [ ] **Step 2:** `cargo test ytm::` fails.
- [ ] **Step 3: Implement.**
  - `TauriSession(AppHandle)` in `lib.rs`:
    - `auth_context` uses the body of today's `get_auth_context`. Move that body into `async fn auth_context_for(app, host)` and have both the command and the impl call it.
    - `merge_set_cookies` calls the `merge_response_cookies` logic. Extract its body into `async fn merge_cookies_for(app, host, lines)` taking the `JarWriteLock` via `app.state()`. The command keeps calling it, and the keeper re-check stays inside.
    - `wait_ready` subscribes to `gate` and waits for `true`, with `tokio::time::timeout(45 s)`.
  - Gate updates sit next to the existing state changes:
    - `set_gate(false)` in `announce_renewal`, and at boot when `boot_stale` is true
    - `set_gate(true)` right before `emit("session-refreshed")`, and inside `settle_refresh` right before `emit("session-refresh-failed")`
    - No other changes to keeper code.
- [ ] **Step 4:** `cargo test` passes in full (including `boot_renewal_tests`).
- [ ] **Step 5:** Commit `feat(ytm): auth cache, session gate and ytm_post`.

### Task 3: Switch the web app's network to Rust

**Files:**
- Modify: `src/lib/innertube/shared.ts` (delete the visitor, auth, sha1 and `captureSetCookies` code and `BASE_HEADERS`; `innertubePost` becomes an invoke), `src/lib/innertube/channels.ts`, `src/lib/innertube/client.ts`, `package.json` (remove `youtubei.js`), `pnpm-lock.yaml`, `src/lib/innertube/shared.test.ts`, `src/lib/innertube/continuations.test.ts` (mocks)
- Delete: `src/lib/session-gate.ts` and its test, if one exists

**Interfaces:**
- Consumes: the Task 2 commands.
- Produces:
  - `innertubePost(endpoint, body)` keeps its signature and returns `invoke<YtNode>("ytm_post", { endpoint, body })`. The body excludes `context`, which Rust adds.
  - Before the first post of a session, `shared.ts` calls `invoke("ytm_seed_visitor", { value })` once if `localStorage["ytm-visitor-data"]` exists. It leaves the key in place.
  - `resetInnertube()` calls `invoke("ytm_reset_auth")`.
  - `fetchChannelList()` calls `ytm_account_switcher_raw`. An empty string returns `[]`; anything else returns `parseAccountSwitcher(JSON.parse(stripXssiPrefix(text)))`, with the same "response is not JSON" error.
  - `DESKTOP_UA` stays exported only if something still imports it.

- [ ] **Step 1:** Update the tests that mocked `tauriFetch` so they mock `invoke` for `"ytm_post"` instead. The suites must keep asserting the same parsed outputs.
- [ ] **Step 2:** Make the code change. Run `pnpm test`, `pnpm typecheck`, `pnpm lint` and `cargo test`, all green. `rg -n "plugin-http" src/lib/innertube` has no hits.
- [ ] **Step 3:** Commit `feat(ytm): every InnerTube request goes through Rust`.
- [ ] **Step 4: USER CHECKPOINT (controller, not a subagent).**
  - Back up the user's data (both data folders, plus `reg export` of `HKCU\Software\Classes\porchlight` and `ytubic-plus`).
  - The user runs the dev build signed in and browses Home, Library, a playlist, search and an artist. Start no playback without asking.
  - Confirm with the user that they stay signed in for about a day before Task 6.
  - Log the result in the handoff doc.

### Task 4: Recorder and the parity harness

**Files:**
- Create:
  - `src-tauri/src/ytm/record.rs`
  - `src-tauri/src/ytm/tests/parity.rs`
  - `src-tauri/src/ytm/replay.rs` (a `ReplayNet` plus a no-op `Session`)
  - `src/lib/innertube/parity/golden.test.ts`, `src/lib/innertube/parity/cases.ts`
  - `scripts/parity/record-public.mjs`
  - `src-tauri/tests-fixtures/parity/` (committed public set)
- Modify: `src-tauri/src/ytm/mod.rs`, `.gitignore` (add `.parity/`), `package.json` (scripts `parity:golden` and `parity:public`)

**Interfaces:**
- Produces:
  - **Recording file:** `.parity/recordings/<sha1 of key>.json` = `{ "endpoint": str, "body": Value (without context), "response": Value }`.
  - **Key:** `endpoint + "\n" + canonical_json(body)`, where canonical JSON has sorted object keys and no whitespace. `pub fn recording_key(endpoint: &str, body: &Value) -> String` lives in `replay.rs`, with a matching `recordingKey` in `golden.test.ts`.
  - Recording happens in `Client::post` only under `cfg(debug_assertions)`, and only when `<app_data_dir>/.parity-record` exists or `PORCHLIGHT_PARITY_DIR` is set. Errors are ignored.
  - `ReplayNet::from_dirs(&[PathBuf])` answers `send` by key. A missing key gives `Err("no recording: <endpoint> <body>")`.
  - **Golden file:** `.parity/golden/<fn>/<n>.json` = `{ "fn": "fetchAlbum", "args": [...], "output": Value }`, plus `{ "error": string }` when TypeScript threw.
  - `cases.ts` exports `casesFor(recordings): { fn: string; args: unknown[] }[]`. Each area task adds its own rule. Example: a browse whose `browseId` starts with `MPREb` gives `{ fn: "fetchAlbum", args: [browseId] }`.
  - The golden test runs only when `PARITY_DIR` is set (`describe.skipIf`). `parity:golden` sets `PARITY_DIR=.parity` and runs vitest on that file. It prints a coverage table of fn and case count, plus endpoints and browse-id prefixes with no fn.
  - `parity.rs` reads golden dirs from `.parity/golden` (if present) and `src-tauri/tests-fixtures/parity/golden`. For each case it calls `dispatch(fn, args, &client)` and compares with `values_equal`. `dispatch` starts as a `match` with no arms and an `_ => skip` that prints "not ported yet".
  - `pub fn values_equal(a: &Value, b: &Value) -> bool` treats numbers as equal when their f64 values are equal, and compares objects ignoring key order.
  - `record-public.mjs` makes anonymous, signed-out POSTs with the Global Constraints context and headers. It covers a public album, artist and playlist, a search for "radiohead", a search for "아이유", Explore, Charts, New Releases and Moods. Responses are written into `src-tauri/tests-fixtures/parity/recordings/` in the same file format, with no cookies sent. `parity:public` runs it, then the golden step against that folder.

- [ ] **Step 1:** Write tests in `parity.rs`:
  - `values_equal_numbers_and_key_order`: `{"a":1,"b":[1.0]}` equals `{"b":[1],"a":1.0}`, `{"a":null}` doesn't equal `{}`, and `"1"` doesn't equal `1`.
  - `recording_key_canonical`: two bodies that differ only in key order give the same key.
  - `replay_serves_recording`: a temp dir with one recording; `Client::post` via `ReplayNet` returns its `response`.
  - Also add a vitest case in `golden.test.ts` (it runs without `PARITY_DIR`): `recordingKey` matches a hard-coded string that the Rust test also asserts.
- [ ] **Step 2:** Implement, then run `cargo test ytm::` and `pnpm test`, both green.
- [ ] **Step 3:** Run `pnpm parity:public` (network, anonymous). Check that no file under `tests-fixtures/parity` contains `SAPISID`, `LOGIN_INFO`, an email or `accountName`, using `rg -i "sapisid|login_info|@gmail|accountName" src-tauri/tests-fixtures`.
- [ ] **Step 4:** Commit `feat(ytm): parity recorder and harness`, including the public fixtures.
- [ ] **Step 5: CONTROLLER.**
  - With data backed up, create `.parity-record` in the dev data folder.
  - The user browses every screen for about 10 minutes: Home (scroll), Explore and each tab, a mood, search with every filter including a Korean query, an album, an artist, a 500+ track playlist (scroll to the end), their library tabs, liked songs, podcasts with a show and New Episodes, and starting a radio. Start no playback without asking.
  - Then delete the flag file.

### Task 5: Shared node helpers and types

**Files:**
- Create: `src-tauri/src/ytm/nodes.rs`, `src-tauri/src/ytm/types.rs`, `src-tauri/src/ytm/tests/nodes.rs`, `src/lib/innertube/twin-cases.json`
- Modify: `src/lib/innertube/shared.test.ts` (read `twin-cases.json` for the twin helpers)

**Interfaces:**
- Produces:
  - Rust ports (snake_case) of these `shared.ts` helpers, all taking `&Value`:
    - `read_paging_token`, `parse_continuation_page`, `find_continuation_token`
    - `map_playlist_panel_video`, `read_explicit`, `read_thumbnails`, `deep_find_thumbnails`, `read_runs`, `parse_duration`
    - `show_id_from_browse_id`, `page_type_to_kind`
    - `map_navigation_button`, `map_two_row_item`, `map_responsive_list_item`, `collect_responsive_rows`, `collect_shelf_nodes`, `map_shelf_wrapper`
  - `collect_continuation_items` is async and needs the `Client`.
  - Plus `parse_track_count` from `parse-count.ts`.
  - `types.rs` holds serde structs for every type in `types.ts`, with `#[serde(rename_all = "camelCase")]` and `#[serde(skip_serializing_if = "Option::is_none")]` on optional fields. Fields TypeScript types as `T | null` serialize `null` (no skip).
  - **Twin list:** first survey with `rg "from \"@/lib/innertube" src -g '!src/lib/innertube/**'` for pure helpers imported outside `innertube/`. Today's candidates are `parseTrackCount`, `showIdFromBrowseId`, `SEARCH_FILTERS`, `GROUP_FILTER`, `pairOf`, `matchesTrack` and `readExplicit`. Record the final list at the top of `twin-cases.json` as `{ "<helper>": [{ "in": ..., "out": ... }] }`. Both `shared.test.ts` and `tests/nodes.rs` iterate it.
- [ ] **Step 1:** Port every case in `shared.test.ts`, `continuations.test.ts` and `parse-count.test.ts` into `tests/nodes.rs`. Add `nodes_never_panic_on_garbage`, which feeds `null`, `[]`, `"x"`, `{}` and deeply nested junk to every helper and checks they return empty or `None` results.
- [ ] **Step 2:** `cargo test ytm::tests::nodes` fails.
- [ ] **Step 3:** Implement the ports line by line from `shared.ts`.
- [ ] **Step 4:** `cargo test` and `pnpm test` green (TypeScript twins read the same JSON).
- [ ] **Step 5:** Commit `feat(ytm): shared InnerTube node helpers in Rust`.

### Task 6: Album, artist, browse

Recipe A-I. Functions: `fetchAlbum(id)`, `fetchArtist(id)`, `setArtistSubscribed(...)` (a mutation, so it's exempt from parity: unit-test its request body only), `fetchBrowsePage(...)`. Files: `album.rs`, `artist.rs`, `browse.rs`. Case rules: browse `MPREb…` → `fetchAlbum`; browse `UC…` → `fetchArtist`; any other browse id reached from a "more" link → `fetchBrowsePage` with its params.

### Task 7: Search

Recipe A-I. Functions: `fetchSearch(query, filter?)`. Twins stay in TypeScript: `SEARCH_FILTERS`, `GROUP_FILTER`. Port `classifyAllRow`, `mapTopResultCard` and `extractCardAction` into `search.rs`, along with all 15 `search.test.ts` cases. Case rule: endpoint `search` maps `params` back to the filter key through `SEARCH_FILTERS`. Parity must include the Korean query.

### Task 8: Playlist

Recipe A-I. Functions:
- `fetchPlaylistFirstPage`, `fetchPlaylistContinuation`, `collectAllPages`, `fetchPlaylist`
- `fetchPlaylistSuggestions`, `detectEditable`, `extractShuffleEndpoint`, `extractSuggestions`

The parity case for `fetchPlaylist` is the 500+ track playlist (every continuation must be in the recordings). If `collectAllPages` takes a callback, keep that loop in TypeScript on top of `ytm_playlist_continuation`, and port only the page fetch. Note this in the code with `shortcut:`.

### Task 9: Home and explore

Recipe A-I. Functions: `fetchHomeFeedPage(cursor?)`, and `fetchExploreFeedPage`, `fetchChartsFeedPage`, `fetchNewReleasesFeedPage`, `fetchMoodsAndGenresFeedPage` and `fetchMoodCategoryFeedPage`, all with `cursor?`. `HOME_KEY` stays in TypeScript.

### Task 10: Radio and the watch queue

Recipe A-I. Functions: `fetchRadio`, `fetchRadioStation`, `fetchWatchQueue`, `fetchShuffleQueue`, `fetchWatchQueueContinuation` (endpoint `next`).

### Task 11: Library, account, channels

Recipe A-I. Functions:
- `fetchLibraryPlaylists`, `fetchLibraryAlbums`, `fetchLibraryArtists`, `fetchLikedSongs`, `fetchLibraryTracks`
- `fetchAccountInfo`, `fetchPremiumStatus`
- `fetchChannelList`: move `parseAccountSwitcher` to Rust and drop `ytm_account_switcher_raw` from TypeScript use. Its 6 tests move too.

`libraryPlaylistsQuery` stays in TypeScript (react-query). The recordings are personal, so these areas have no committed fixtures: parity runs only locally. Say so in the report.

### Task 12: Podcasts

Recipe A-I. Functions: `fetchLibraryShows`, `fetchShowFirstPage`, `fetchShowContinuation`, `fetchNewEpisodes`. The existing `src/lib/innertube/__fixtures__/podcast-*.json` move to `src-tauri/tests-fixtures/parity/` as committed cases, with golden output generated from today's TypeScript.

### Task 13: Mutations

Not parity-gated. Functions:
- `likeTrack`, `dislikeTrack`, `removeRating`, `followShow`, `unfollowShow`
- `fetchUserPlaylists` (this one is parity-gated: it's a read)
- `addToPlaylist`, `addManyToPlaylist`, `removeFromPlaylist`, `removeManyFromPlaylist`, `renamePlaylist`, `deletePlaylist`
- `createPlaylistWithTrack`, `createPlaylistWithTracks`

For each write, a Rust unit test asserts the exact endpoint and body sent (capture through a fake `Net`), matching today's TypeScript. Port `mutations-*.test.ts`, including batching and limits in `addManyToPlaylist` and `removeManyFromPlaylist`.

**CONTROLLER:** the user creates a throwaway playlist. Through the app: add, remove, rename, then delete it, and like then un-like one track they choose.

### Task 14: Alternate source

Recipe A-I. Functions: `findAlternateVideoId`. `pairOf` and `matchesTrack` are twins (their TypeScript copies stay only if something outside `innertube/` imports them; otherwise they're deleted). The 7 tests move.

### Task 15: Web handoff exporter (overview, "Moving existing users over")

**Files:**
- Create: `src/lib/bridge/export.ts`, `src/lib/bridge/export.test.ts`
- Modify: `src-tauri/src/lib.rs` (command `write_web_handoff(json: String)`, which writes atomically to `<app_data_dir>/web-handoff.json`), `src/main.tsx` or wherever `importHandoff` runs (call the export after the store load at launch), and the existing `quit-requested` listener (export before quit).

**Interfaces:**
- Consumes: the `HandoffFrontend` type from `src/lib/bridge/handoff.ts`.
- Produces: `export async function snapshotFrontend(): Promise<HandoffFrontend>`. It covers every localStorage key, plus every idb-keyval store the app uses (find them via `createStore(` in `src/`, including `src/lib/store/idb-storage.ts`), with each store's entries.
- [ ] **Step 1:** Write the test `snapshot_round_trips`. Seed localStorage plus a fake-indexeddb store (if fake-indexeddb isn't installed, mock `idb-keyval`'s `entries` and `createStore`). `snapshotFrontend()` output passes `importHandoff`'s `isHandoff` check (export `isHandoff` for the test) and contains every seeded key.
- [ ] **Step 2:** Implement. The export never throws to the caller: failures are `console.warn` only. The quit path awaits it inside the existing 2.5 s backstop.
- [ ] **Step 3:** `pnpm test`, `cargo test`, `pnpm typecheck`, `pnpm lint` green. Commit `feat: save a web handoff for the native app`.

### Task 16: Wrap-up

- [ ] `rg -n "innertubePost|rawBrowse|YtNode" src` shows only what remains on purpose. List it in the report.
- [ ] The README needs no change (nothing visible to users). Add a `whats-new.ts` line only if the user wants one.
- [ ] Update `docs/superpowers/handoffs/2026-10-31-full-project.md` ("State right now", newest on top) and the memory pointer.
- [ ] Commit `docs: handoff after the Rust YouTube Music client`. Don't push.
