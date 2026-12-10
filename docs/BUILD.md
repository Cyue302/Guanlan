# Build and deploy / 构建与部署

This repository is the Guanlan 1.0.1 source baseline. Release bundles contain code and public assets only. User accounts and provider credentials are created after installation.

For the exact source of each revised 1.0.1 binary, use the [package-to-source mapping](RELEASE-SOURCES.md). The source release includes historical platform snapshots; the outer tree is the integrated source for further development and Web deployment.

## Requirements

- Node.js 24+ and npm for source builds and Web hosting. End users of packaged desktop/mobile apps do not install Node.
- macOS desktop and iOS: macOS with Xcode, command-line tools, the iOS SDK and a Simulator runtime. Apple signing is needed for normal device installation/distribution.
- Windows desktop: cross-building unsigned packages on macOS is supported; electron-builder applies the product icon and version resources on both hosts. Use an appropriate signing environment for signed distribution.
- Android: JDK 21, Android SDK/platform/build-tools matching the checked-in Gradle configuration; set `ANDROID_HOME` and `JAVA_HOME`.

Install dependencies at the root and, when building mobile, in `mobile`:

```sh
npm ci
npm --prefix mobile ci
npm run build
npm run check
npm test
```

`npm run build` regenerates the pinned Vela bundle, reapplies audited patches, builds Argon2, generates the drawing catalog and versioned Web cache. It also emits the optional `Guanlan.html`; real data still requires the local service. Do not edit minified vendor output manually.

## Web

```sh
npm start
# http://127.0.0.1:4173
```

`PORT` selects the port. `GUANLAN_DATA_DIR` selects persistent account data. `GUANLAN_STATIC_DIR` is normally left unset so the server uses `prototype/`. The server listens on loopback. It is not a public registration platform or multi-tenant hosting service; restrict access to your personal installation.

For a personal Linux server:

1. Install Node.js 24+, create an unprivileged `guanlan` service user, and put source in `/opt/guanlan/current`.
2. Run `npm ci --omit=dev` against the release source, which includes generated browser assets. For a fresh Git checkout, run the full build on the build machine first.
3. Create `/var/lib/guanlan` owned by the service user, mode 0700. Keep it outside source and deployments.
4. Copy `deploy/guanlan.env.example` to `/etc/guanlan/guanlan.env`, set the actual HTTPS origin and data directory. Configure secrets through each user's encrypted settings, not a shared shell environment.
5. Adjust `deploy/guanlan.service` to the installed Node path; enable it with systemd.
6. Use the Nginx example with your real hostname and TLS certificate. Forward to loopback port 4173. Keep account endpoints behind your own access controls/firewall if the server is Internet-accessible.
7. Open the HTTPS site, create the first account and save its recovery file. Other devices need the same Guanlan username/password for personal synchronization.

Web TradingView verification requires a Chromium installation and `GUANLAN_TV_WEB_VERIFICATION=1`; set `TRADINGVIEW_BROWSER_PATH` to the executable. Install appropriate fonts. The browser is launched per verification flow and must be able to write within the application's data directory. Check the service memory limit for your machine; the example is a starting point.

Chromium also needs a writable HOME for crash-report configuration. The systemd template uses `CacheDirectory=guanlan` and `HOME=/var/cache/guanlan`, with mode 0700. This avoids startup failure when the service user's default home is absent, without disabling Chromium's sandbox. Browser login profiles remain temporary and are removed after verification. Do not share these private cache/profile files in distribution archives.

Remote ChatGPT authorization uses a one-time loopback listener. Establish the SSH forwarding command displayed in the application before opening the authorization link, then close it afterward. The server does not expose the callback listener publicly.

Do not configure global TV/AI credentials for all users. Account workers filter shared credential environment variables. WebDAV/S3 settings are entered per account in the UI.

## Desktop

```sh
npm run desktop:mac
npm run desktop:win
```

The staging step bundles the Node backend and account worker, copies only allowlisted UI/desktop files and licenses, and runs a privacy audit before electron-builder. Outputs go to `dist/`.

macOS: DMG and ZIP for arm64/x64, with ad-hoc signatures and no notarization by default. Windows: NSIS installer, portable EXE and ZIP for x64. Supply your own platform signing identities for trusted public distribution; never commit signing keys.

A packaged desktop self-test requires a disposable data directory and report path:

```sh
'./dist/mac-arm64/Guanlan.app/Contents/MacOS/Guanlan' \
  --data-dir=/tmp/guanlan-package-check \
  --self-test=/tmp/guanlan-package-check/report.json
```

It generates a random test account only in that explicit directory. Run it twice to check persistence and startup cache handling; delete the directory afterward. Never point this test at personal data. Intel on Apple Silicon uses Rosetta and is not a substitute for physical Intel hardware validation. Windows helpers in `scripts/windows-*.cjs` are intended for a Windows build host.

## Mobile

```sh
npm --prefix mobile run sync
# iOS: Simulator app and unsigned device IPA
npm --prefix mobile run ios
```

The shared UI and local market/AI engines are bundled into native Capacitor applications. The public asset stage excludes server account data. Native bridges implement HTTP/WebSocket requests, verification/auth callbacks, encrypted store persistence, device posture, notification and share integration. No desktop server is required for local operation.

Outputs:

- `mobile/build/Guanlan-1.0.1-ios-unsigned.ipa`
- `mobile/build/ios-simulator/Build/Products/Debug-iphonesimulator/App.app`

Open `mobile/ios/App/App.xcodeproj` for signed builds. Select your team and provisioning, build/archive for a physical device, and export with Xcode. The repository does not contain an Apple distribution certificate or provisioning profile.

Android release builds require a persistent private signing key. Set these environment variables in your local build environment, never in a committed file:

```text
GUANLAN_KEYSTORE=<absolute path to your private .jks file>
GUANLAN_KEY_ALIAS=<key alias>
GUANLAN_STORE_PASSWORD=<store password>
GUANLAN_KEY_PASSWORD=<key password>
```

Then:

```sh
npm --prefix mobile run android
# mobile/build/Guanlan-1.0.1-android.apk
```

Back up the signing key separately; future Android updates must use the same key. Release mode is non-debuggable and disables WebView debugging. Debug builds are for development only and may require uninstalling a differently signed test build first.

## Automated browser checks

```sh
npx playwright install chromium
node scripts/verify-i18n-browser.mjs
node scripts/verify-mobile-chrome-browser.mjs
node scripts/verify-layout-viewport-browser.mjs
```

`GUANLAN_TEST_CHROMIUM` can select an existing Chromium executable for these scripts. The viewport test uses deterministic fixture candles to check rendering and disposal; fixtures are never shipped as a market source.

For account/offline integration, start a separate server with an empty `GUANLAN_DATA_DIR` and set `GUANLAN_TEST_URL` before running `scripts/verify-account-browser.mjs`. Never use a personal server/profile for this test. It creates disposable users, verifies account isolation, language persistence, offline upload and recovery, and closes its browser. Other browser scripts document their own prerequisites.

## Release checklist

1. Update root/mobile package versions and both native version fields together.
2. Build, syntax-check and run unit/integration tests; review any intentionally skipped external-network tests.
3. Exercise changed UI/lifecycle paths with code-driven browser tests. Keep credentials out of logs.
4. Stage clean applications, build all targets and inspect final assets/versions, signatures and names.
5. Run `node scripts/audit-distribution.mjs <app.asar paths>` and `node mobile/scripts/audit.mjs`. Run `node scripts/audit-public-source.mjs` against the exact staged Git index.
6. Verify packages contain no profiles, databases, accounts, TV cookies, AI settings, private keys or personal paths. Test clean startup.
7. Generate SHA-256 checksums, publish source/tag and artifacts, and describe actual capability and signing limits accurately.
8. Preserve current release source, final artifacts and private signing keys outside Git. Delete disposable test profiles, not unrelated user applications or credentials.
