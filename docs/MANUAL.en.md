# Guanlan 1.0.1 User Manual

[简体中文](MANUAL.zh-CN.md) · [Home](../README.en.md) · [Build and deploy](BUILD.md)

## 1. Installation and first account

Choose the Apple Silicon `mac-arm64` build for M-series Macs, or `mac-x64` for Intel. Open the DMG or extract the ZIP and launch Guanlan.app. Windows offers Setup.exe, Portable.exe and ZIP; the runtime is included. Android uses a signed release APK. The unsigned iOS IPA needs your own Apple signing/provisioning; a device IPA cannot run in Simulator. Build a Simulator App with Xcode instead.

The Web application runs with a local Node service or your own HTTPS server. Desktop and mobile applications can run independently; personal-server synchronization is optional.

Create an account on first launch. Usernames are normalized to lowercase and contain 3–64 letters, digits or `_ . @ -`. Passwords contain 14–256 characters. There is no default or test account. Save the recovery file before entering the workspace. It contains recovery material, not a full copy of your drawings and notes.

The formal release accepts its current data format only. It has no pre-release import or migration interface.

## 2. Workspace and mobile layout

Desktop supports up to four charts with navigation, watchlists, details, research and notes panels. Close or resize panels as needed. Layout belongs to the current account on that device. A chart's upper-right full-screen button switches between a focused chart and the original layout while preserving time range, price scale, indicators and overlays.

Mobile navigation stays fixed at the bottom: Watchlist, Chart, Alerts, Research and Menu. Under Menu → Workspace settings → Charts and lists:

- **Mobile chart layout: Auto detect** is the default. Phones and folded devices display one chart. Tablets and unfolded devices display two. The hidden second chart retains its instrument, indicators and overlays, then returns when unfolded or when leaving single-chart focus.
- **Mobile drawing tools: Auto** is the default. Tools are off on ordinary phones and folded devices, and on for tablets or unfolded devices. You can explicitly choose always on/off. Hiding tools does not delete drawings.
- The chart's full-screen button temporarily focuses one chart; returning restores the second chart's configuration.

Native device and posture information drives detection. Browsers with limited hardware information fall back to usable viewport geometry. A posture the operating system does not expose cannot be inferred reliably.

## 3. Search, watchlists and feeds

Click the instrument name or the watchlist plus button. Search queries provider catalogs by symbol/name, with provider and market filters. Select a result for the main chart, or search within the comparison dialog to add an overlay. Verify the exchange, full symbol, currency and provider; similar names need not identify the same security.

Watchlists support grouping, adding/removing instruments and percentage sorting. Categories can appear as tabs or a list. An em dash denotes missing data, not zero.

Built-in sources include TradingView, Binance, Yahoo Finance, Eastmoney, Coinbase and credential-configured Alpaca. Coverage differs by source. Automatic selection uses exact instrument mappings; a proxy requires explicit acceptance.

### TradingView

Use public access or sign in under Data sources → TradingView. Public access does not require a personal login where the provider permits it. Basic accounts do not grant additional exchange subscriptions; real-time entitlements remain controlled by TradingView.

Complete the official login and any two-factor challenge, then return to Guanlan. Desktop/mobile use an official verification page. A personal Web server needs Chromium and the Web verification option to display the remote official page inside the client. Cancelled or closed verification is not reported as success. Saved sessions are encrypted per account, checked on restart, and removed by signing out of TradingView.

### Custom providers

Configure the base URL, bar endpoint, timeframe mapping, authentication and instrument mappings. A separate remote-search endpoint accepts a query parameter, result-array path and mappings for symbol, name, exchange, type and currency. Test the endpoint before enabling it. Search results can be added directly to the main chart or as overlays.

Standard JSON and a Binance-array preset are supported. Secrets go in headers, not URLs. Changing the service origin requires a new or cleared key. See [Data provider API](DATA-SOURCES.md) for request, response and price-basis contracts.

## 4. Timeframes, history and refresh

Available menu entries are **1m, 3m, 5m, 15m, 30m, 1H, 4H, 1D, 3D, 1W, 1M, 3M, 6M, 12M**. Lowercase m means minutes; uppercase M means months. Unsupported source/timeframe pairs show a message rather than relabeling different data.

Pan left or choose Load more history to request older bars. Provider depth, pagination and entitlements limit coverage. Missing bars are not fabricated or interpolated. Some larger intervals aggregate actual smaller bars and disclose this. Partial history is not presented as complete coverage.

The chart status line reports provider, update time, delay and warnings. Fetch time is not trade time. Network failures can retain cached data with a visible stale/error state. Eastmoney requests are paced and cooled down after failure; repeatedly pressing retry is counterproductive.

## 5. Chart interaction and overlays

Chart settings control candle appearance, chart type, grids, scales and timezone. Drag the chart to pan, use wheel/pinch to zoom, and adjust price scales manually, logarithmically or inverted. Zoom sensitivity, anchor and five animation switches are global preferences; they persist across instrument changes. Resize RSI/MACD and other auxiliary panes with their separators; heights persist.

The main chart retains candles and normal functionality. Other instruments use solid-line overlays with existing moving-average settings available. Comparisons are scaled from a common valid reference; an overlay's plotted position is not its raw quote. Check the baseline and source information. Different sessions, absent common history or incompatible adjustment bases produce explicit status rather than invented continuity.

## 6. Drawings, indicators and replay

Choose a category and tool, then place the requested anchors. Shift constrains applicable line directions. Select drawings to move anchors, edit styles, lock, hide, copy or delete. Use the object tree, favorites, undo and redo to manage work.

The tools cover lines, rays, channels, Fibonacci, Gann, ABC/harmonic/wave patterns, rectangles, circles, arcs, text, anchored annotations, images, tables, X posts, measurements and alerts. See the complete [drawing catalog](DRAWING-TOOLS.md). Anchor counts and editable properties depend on each tool.

Images are stored with the workspace and synchronize. External posts/news require accessible network sources. Volume-at-price is estimated from OHLCV ranges, not reconstructed tick trades. TPO depends on available bar resolution, timezone and session settings. Projections are hypothetical drawings, not real market observations.

Add indicators and adjust periods, input price and styles. The same instrument shares drawings and indicators across chart periods. Changing source or price adjustment selects a separate drawing version to avoid misaligned coordinates.

Replay selects a historical start and advances stepwise or automatically; exiting restores the live chart. Replay prices are isolated from live alerts. Replay is not order execution or a full strategy backtest.

Drawing versions are separated by source and price basis. Export produces an encrypted current-format file. Import requires matching account credentials and preserves conflicts. It does not accept old plaintext/pre-release formats.

## 7. Adjustments and daily change

| Option | Effect |
| --- | --- |
| Source basis | Keeps the provider's declared adjustment. Unknown conventions cannot support reliable cross-source conversion. |
| Unadjusted | Keeps historical nominal prices, including capital-event gaps; indicators use those values. |
| Forward adjusted, default | Keeps today's actual quote while adjusting historical OHLC to the current share basis; volume scales inversely. New events can change historical bars and indicator values. |
| Backward adjusted, advanced | Uses a fixed anchor date. Plotted prices may differ substantially from today's actual quote. Quote headers, daily change and alerts use actual prices. |

Only share-capital events are handled, not cash dividends, rights offerings or spin-offs. Unsupported or unverified adjustments fail explicitly. Event marks use effective dates and source evidence. History and cache keys include source, adjustment and event version; drawings remain in their corresponding versions.

The daily-change preference applies consistently to the watchlist, quote headers, details and percentage sorting:

- **Provider** uses that provider's reported change and percentage.
- **Previous trading-day close** computes against daily bars from the same provider, instrument, relevant exchange date and price basis. Missing or unverified daily data stays missing.

Crosshair “this bar” change still describes the selected candle. An hourly bar's own move is not forced to equal daily change. Pre/post-market quotes retain their own session and timing conventions.

## 8. AI research and event annotations

In AI settings choose:

1. **ChatGPT account**: Continue with ChatGPT opens official authorization. Grant subscription-usage permission, return, read the model list or enter an available model ID, save, and run the real connection test. Signing into a website alone does not grant model access.
2. **API**: use OpenAI, Gemini, DeepSeek or a custom service with Responses, Chat Completions or Gemini protocols. Configure the endpoint, model and your own key. Gemini and DeepSeek use API credentials in this version; their website login is not portrayed as API authorization.

For remote Web, the callback listener is on the personal server. The UI provides the current SSH port-forward command: establish the tunnel locally, then open the official authorization link. Close the tunnel afterward. Do not expose the callback port publicly. Mobile and local desktop handle the local callback automatically.

Ask questions in Research, attach current chart context and save results as notes. For range research, select a chart interval and submit the question. Guanlan searches for related news, reads accessible original pages, verifies publication evidence, and supplies the text and bars to the model. A marker requires a matching original-text citation and a supported time inside the selection. If evidence is insufficient, no marker is preferable to an invented event. Open a marker to inspect its sources. Date-only sources do not become guessed timestamps; temporal proximity does not prove causation.

Tasks can be cancelled and have configurable timeouts. Locking closes pending tasks and authorization. Provider quotas, model availability and article access remain external constraints; errors do not become simulated research.

## 9. Alerts and notes

Create an alert from the alert screen or a chart alert line. Choose crossing, at/above or at/below and enter an **actual-price threshold**. A backward-adjusted chart position is converted to actual price. Rules pin the provider and full symbol used at creation.

The active execution host checks every 10 seconds using new quotes after arming. Rules trigger once, then stop until re-enabled. Pause, delete or edit the rule, or drag its line. New capital events rebase the threshold and previous observation together; revised historical events require confirmation. Temporary missing data is retried; uncertain prices do not cause false triggers.

Desktop/local-server or personal-server execution requires the service and account session to remain active. Mobile checks only while unlocked and foregrounded; locking or background suspension pauses checks. OS notification permission is also required. Missed background triggers are not fabricated later.

Create/edit text notes or save research results. Changing interface language never rewrites note bodies or source articles. Deletions and conflict resolution participate in synchronization.

## 10. Local, personal-server and WebDAV synchronization

Drawings, images and notes save locally first. Offline changes queue for upload. Layout and panel dimensions remain device-specific so phone layouts do not replace desktop layouts.

- **Local**: no remote required. Clearing browser site data deletes that browser's local records; maintain backups.
- **Personal server**: create an account with the same Guanlan username/password on the server, then connect to its HTTPS URL. Identity is verified after local unlock; the password is not separately stored in sync settings.
- **WebDAV**: enter an HTTPS object URL and storage credentials, test and connect. Devices use the same object and Guanlan credentials. WebDAV credentials grant storage access; they do not replace the Guanlan decryption password.
- **S3 / R2, desktop and Web**: configure bucket, region, key, optional endpoint and access credentials, then test. Standalone mobile offers local, server and WebDAV modes.

Concurrent edits preserve conflict branches for explicit resolution. Do not replace the whole remote file to work around conflicts. Authentication, network or decryption failures do not clear local data. TradingView/AI authorizations are stored by terminal/account and are not automatically copied to another device.

## 11. Appearance, language and locking

Menu shortcuts switch light/dark appearance. Workspace settings offer system appearance and separate custom light/dark palettes. Language supports Simplified Chinese, English and system default. Language changes flush the workspace before reload; personal notes, source articles and drawing text remain unchanged.

Account settings offer **5, 15 (default), 30 or 60 minutes, or Never**. Market updates and synchronization are not user activity. Never still permits manual locking. Closing the app does not sign out every third-party account. Users have separate data and recovery material.

## 12. Account protection and backups

Argon2id uses 64 MiB, three iterations and parallelism four. AES-256-GCM protects records with random IVs and authenticated account/record context. Usernames identify accounts but are not secrets and do not strengthen weak passwords. Store recovery files separately.

This is not an implementation of ML-KEM or another post-quantum public-key protocol. An unlocked personal server can process decrypted data and credentials; encrypted files do not make the running server opaque to its administrator. Remote connections require HTTPS.

Distributions contain no personal/test accounts, TradingView sessions or AI keys. Do not publish personal data directories. With the app/service stopped, back up complete account directories, including descriptors and encrypted records. Drawing exports cover drawings only, not the entire installation. File → Open data folder locates desktop data. Restore only with matching current-format credentials.

## 13. Troubleshooting

| Problem | Check |
| --- | --- |
| Missing market data | Full symbol, provider status, supported timeframe, entitlement and cooldown. |
| TV login does not return | Return to Guanlan, show verification again, inspect account status; cancel and retry if necessary. |
| AI models/test fail | Saved provider/model, actual account permission or key, returned error and provider quota. |
| Only one mobile chart | Phone/folded posture is expected; on tablets check auto detection and focus/full-screen mode. |
| Drawings disappear after adjustment | Check drawing versions and restore the original source/basis. |
| Sync/decryption fails | Same Guanlan credentials and object; distinguish storage login from vault login. |
| Forgotten password | Use the matching recovery file. Without password or recovery material, encrypted data cannot be unlocked. |

Report the version, OS, provider, timeframe, reproducible steps and redacted errors. Never include passwords, authorization tokens or session files.
