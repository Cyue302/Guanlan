# Guanlan / 观澜

A personal multi-market charting, technical analysis and AI research application for macOS, Windows, iOS, Android and the Web. Mobile apps operate independently; a desktop backend is not required.

[简体中文](README.md) · [User manual](docs/MANUAL.en.md) · [Download 1.0.1](https://github.com/Felix-Theodore-Zeng/Guanlan/releases/tag/v1.0.1) · [Build and deploy](docs/BUILD.md) · [iOS SideStore guide (中文)](docs/IOS-SIDESTORE.zh-CN.md)

1.0.1 adds cross-device chart-indicator sync (switchable under Settings > Sync) and rebuilds every package. Android is now signed with a new release key, so the old app must be uninstalled before upgrading. See the [changelog](CHANGELOG.md), [package-to-source mapping](docs/RELEASE-SOURCES.md) and [validation notes](docs/VALIDATION.md).

## Features

- Real market data and remote symbol search from TradingView, Binance, Yahoo Finance, Eastmoney and configurable HTTP providers. Availability, delays and historical depth depend on the provider.
- Up to four desktop charts, one chart on phones, and two on tablets or unfolded devices. Compare instruments as solid-line overlays while retaining the main candlestick chart. Switching chart layouts preserves views and configuration.
- Drawing tools, Fibonacci and Gann studies, patterns, arcs, text, images, tables, measurements, volume profiles, TPO, indicators, replay, object trees and undo/redo, based on the open-source [Vela](https://velacharts.dev) engine.
- Cursor-centered zoom, configurable wheel sensitivity, global animation options, persistent indicator pane heights and resizable workspace panels. Mobile drawing tools follow device posture or an explicit preference.
- Source, unadjusted, forward-adjusted and advanced backward-adjusted prices with corporate-action markers. Daily change can use source quotes or the previous trading day's daily close.
- ChatGPT official account authorization and OpenAI, Gemini, DeepSeek or compatible APIs. Range research reads original news, checks publication evidence and citations, and places supported events on the chart.
- Separate encrypted user accounts, recovery keys, configurable idle lock, offline saves, personal-server and WebDAV synchronization. Desktop/Web additionally support S3 / R2. Conflicting records remain available for resolution.
- Simplified Chinese, English or system language; light, dark, system appearance and custom colors.

## Get started

Download a package from [Releases](https://github.com/Felix-Theodore-Zeng/Guanlan/releases). Create your own account on first launch and save the recovery file. No account, TradingView session or AI credentials are included.

macOS builds are available for Apple Silicon and Intel. Windows offers an installer, portable executable and ZIP. Android is a signed release APK. The iOS IPA is unsigned and requires your own signing/provisioning before installation; it cannot be installed in a simulator. macOS builds are not notarized; Windows builds do not carry a commercial signing certificate.

Local Web, with Node.js 24 or newer:

```sh
npm ci
npm run build
npm start
# Open http://127.0.0.1:4173
```

See the [manual](docs/MANUAL.en.md) and [deployment guide](docs/BUILD.md) for personal-server hosting, sync, TradingView two-factor verification and remote ChatGPT authorization.

## Scope and data

Free feeds do not guarantee real-time data or unlimited history. Missing data and errors remain explicit; no simulated candles fill gaps. Price adjustment covers share-capital events, not cash dividends, rights offerings or spin-offs. Volume profiles and TPO estimate from available bars and disclose that limitation. Alerts require the execution host to remain active; mobile background suspension prevents continuous monitoring. This release does not place brokerage orders.

Account storage uses Argon2id and AES-256-GCM, not a claimed implementation of post-quantum public-key protocols. An unlocked personal server can process decrypted account data. Read the manual's account and privacy section for details.

## A Final Note

Although I developed "Guanlan" to provide a free research terminal for those just entering the market, I strongly advise that if your investment capital exceeds 50,000 CNY (or 8,000 USD), you should opt for a paid subscription to a professional platform like TradingView.
Such platforms are maintained by large organizations with the capacity to rapidly adapt to new market data processing methods, regulatory changes, and other updates.
In contrast, open-source projects are often constrained by limited maintenance resources; they may suffer from delayed updates, and the stability of their data sources cannot be guaranteed.
Under certain circumstances, this could lead to misjudgments in the market, resulting in financial losses.
As the saying goes, the true cost of "free" things is often hidden elsewhere.
For any open-source project you intend to use, do not rely on it unless you are personally prepared to contribute to its long-term maintenance.

## Development and license

```sh
npm run build
npm run check
npm test
```

[Developer handoff](docs/HANDOFF.md) · [Handoff prompt](docs/HANDOFF-PROMPT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

MIT; see [LICENSE](LICENSE). Dependencies retain their licenses and attribution. No private DMCharts, EzyView or OpenChart assets are distributed.
