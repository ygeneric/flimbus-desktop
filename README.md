# Flimbus Desktop

The Windows desktop app for [Chatting Flimbus](https://flimbus.generic.city/), an end to end encrypted chat. It is an Electron shell around the live site with the things a browser cannot do.

- **Tray.** Closing the window hides it to the tray, so messages, sounds, calls and screen shares keep going. Unread count on the taskbar icon and tray dot. `--hidden` starts it in the tray.
- **Native notifications.** Messages and missed calls become Windows notifications, and clicking one opens that chat. A ringing call opens a small always-on-top Answer and Decline popup that never takes keyboard focus.
- **Shortcuts that work in the background.** Push to talk, push to mute, mute, deafen, camera, screen share, hang up, answer and show or hide. Keys, combos and mouse side buttons are read by polling `GetAsyncKeyState`, so no key is swallowed.
- **Screen sharing with sound.** A picker with live thumbnails and a 1440p 60 fps preset. Sound comes from `native/flimbus-audio.cpp`, a small C++ helper over the Windows per-process loopback API: sharing a screen sends everything except Flimbus, so the other person never hears themselves, and sharing one window sends only that app's sound.
- **Starts with Windows**, quietly in the tray. Turn it off in Settings, Desktop app.
- **Updates.** `electron-updater` reads `latest.yml` from `https://flimbus.generic.city/download/`, verifies the installer hash, and installs on restart.

## Build

Needs Node 20 or newer on Windows 10 (2004) or newer. The audio helper builds with MinGW-w64 `g++`.

```
npm install
npm run native
npm run dist
```

`npm run dist` writes `Flimbus-Setup-<version>.exe`, its `.blockmap` and `latest.yml` to `dist/`. Pass `-- --config.directories.output=release` to build somewhere else, for example while the app is running from `dist`. `npm start` runs it unpackaged, and `FLIMBUS_URL` points it at another server (https, or http on localhost).

The installer is per user, creates a desktop shortcut and a Start menu entry, and is not code signed, so SmartScreen asks for More info, then Run anyway.

## Layout

| File | What it does |
| --- | --- |
| `main.js` | Window, tray, close to tray, IPC |
| `preload.js` | The bridge the page sees as `window.flimbusDesktop`, only on the app's own origin |
| `keys.js` | Background shortcut poller and key parsing |
| `notify.js`, `popup.js`, `popup/` | Native notifications and the call popup |
| `badge.js` | Draws the taskbar badge and tray dot |
| `sysaudio.js`, `native/` | System audio capture through the helper |
| `prefs.js`, `startup.js` | Settings and the start with Windows default |
| `updater.js` | Update checks |

## Tests

The test scripts drive the app against a running Flimbus server and a second browser, so they expect this folder to sit as `desktop/` inside the Flimbus server checkout (they import `../test/lib-pair.mjs` and `puppeteer-core` from there). Run them on an unlocked desktop: they press F13 to F16 and Shift, play two quiet beeps and count frames from your primary screen.

```
FLIMBUS_URL=http://localhost:5231 node app-test.mjs
FLIMBUS_URL=http://localhost:5231 node app-lifecycle-test.mjs
node startup.test.mjs
```

`FLIMBUS_EXE` points `app-test.mjs` at a packaged build, and `startup-guard-test.mjs` proves a test run never touches your real startup list. `update-test.mjs` needs a newer build in `release-next` and never installs it.
