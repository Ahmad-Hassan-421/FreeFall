# FreeFall development log

| Setting                  | Value                            |
| ------------------------ | -------------------------------- |
| Name                     | FreeFall                         |
| App ID                   | `com.ahmadhassan.freefall`       |
| Primary test platform    | Windows x64                      |
| Additional build targets | macOS 13+, arm64 and x64         |
| Original artwork         | `Logo.jpeg`                      |
| Voice                    | Offline push-to-talk             |
| Launch at sign-in        | Enabled by default in onboarding |

## Phase 0 · Orientation

- [x] 0.1 Read the supplied master prompt.
- [x] 0.2 Found the original FreeFall brand sheet.
- [x] 0.3 Verified Windows x64, Node 24, npm, and Git. The native input, SQLite, and voice bindings use prebuilt binaries.
- [x] 0.4 Verified both keys in the user's `.env.txt` using presence checks. Both environment filenames are ignored.
- [x] 0.5 Probed both provider catalogs and the configured model IDs without printing credentials. See results below.
- [x] 0.6 Confirmed the app identity, Windows-first testing, offline voice, and launch at sign-in.
- [x] 0.7 Recorded the decisions and checks in this log.

## Phases 1–11

- [x] 1 · Scaffolded Electron, Vite, React, TypeScript, lint, and build scripts. Generated icons from the app marks in the original brand sheet.
- [x] 2 · Built the floating widget, edge snapping, command box, status bubble, tray, hotkeys, onboarding, and approval card.
- [x] 3 · Added migrated SQLite storage, workspace settings, encrypted keys, credential import, and live model lists.
- [x] 4 · Added Gemini and OpenRouter routing, streamed responses, quota cooldowns, local tool execution, and Stop. The Windows smoke test drives a mocked Gemini 429 through OpenRouter, executes the time tool, and checks history.
- [x] 5 · Added bounded local file operations, installed-app launch, clipboard, notifications, approvals, and the action log.
- [x] 6 · Added Playwright browser tools, isolated browser profile, screenshot approval, a domain/address guard with pinned DNS resolution in the local proxy, credential field checks, and take-over.
- [x] 7 · Added Electron display capture, a coordinate grid and zoom, native mouse and keyboard input for supported apps, a control indicator, and cancellation.
- [x] 8 · Added offline multilingual Whisper, press-and-hold input, microphone permission, download integrity checking, and optional spoken replies.
- [x] 9 · Added history, Run again, routines, controlled memory, the screen shortcut, and usage totals.
- [x] 10 · Added policy and routing checks, a Windows Electron smoke test, and manual verification scenarios.
- [x] 11 · Configured Windows NSIS install and desktop shortcuts, macOS DMG targets, and unsigned packaging.

## Model checks

| Provider   | Configured model             | Probe                                                             |
| ---------- | ---------------------------- | ----------------------------------------------------------------- |
| Gemini     | `gemini-3.8-flash`           | Listed. The live probe timed out.                                 |
| Gemini     | `gemini-3.5-flash-lite`      | Passed the image and tool-call probe.                             |
| OpenRouter | `google/gemma-4-31b-it:free` | Passed the image and tool-call probe with data collection denied. |
| OpenRouter | `openrouter/free`            | Listed. The live probe returned HTTP 429.                         |

## Decisions and remaining manual checks

- The original environment file stays intact. Development recognizes `.env` and `.env.txt`. Packaged builds import either via the file picker and store keys in OS-backed encrypted storage.
- FreeFall limits native desktop input to supported Calculator, Settings, Notepad, and TextEdit windows. Shell command execution is not available.
- Voice processing is local. The user chose to install and test Chromium and Whisper themselves. Live browser operation, microphone transcription, native desktop actions, and a Windows sign-out/sign-in cycle remain manual checks.
- The Windows installer is unsigned. macOS DMG configuration is present and requires a macOS build and permission check.
- Phase 12 and automatic updates are out of this release.

## 0.1.1 · Gemini tool session fix

- Reproduced HTTP 400 when the Gemini primary timed out, Gemini Flash-Lite called the time tool, and the next request returned to the primary model.
- Kept the last successful model for subsequent steps. If a model becomes unavailable mid-task, its tool results carry forward as completed activity.
- Verified the live Gemini Flash-Lite tool call and final response after simulating a primary-model outage. All 29 unit checks and the Windows workflow test passed.

## 0.2.0 · Windows workflow improvements

- Compared the documented Skydive capabilities with the equivalents in [FreeFall](SKYDIVE_FEATURES.md).
- Tested launching the installed Chrome and default browser through Windows, with zero AI requests. Both handoffs took about half a second.
- Tested a public page in the installed browser's separate profile and stopped the session through full power-off.
- Added the redesigned command panel, local quick actions, system dictation, on-screen annotations, configurable action speed, task redirection, and in-app updates.
- Reduced initial renderer JavaScript from about 966 kB to 664 kB and moved the dashboard and AI client to lazy loading.
- All 30 unit tests and the isolated Windows workflow test passed. Native dictation and macOS remain manual checks.

## 0.3.0 · Regular Chrome, approvals, and voice

- Website launches use the installed Chrome profile. The bundled FreeFall Chrome Link extension gives FreeFall access to a tab selected by the user.
- Added three approval presets with confirmation for sensitive actions. Denying a risky action stops the current task.
- Added microphone recordings to the command box and Gemini spoken replies with three voice choices. Verified Gemini speech synthesis and transcription with a synthetic command.
- Playwright is now a development dependency. FreeFall no longer starts an isolated browser process for web tasks.

## 1.0.0 · Desktop pointer and window reuse

- Fixed native keyboard calls that passed an invalid modifier. Voice uses the command-box microphone and now gives device-specific recording errors and a shortcut to Windows microphone settings.
- Connected Chrome windows receive new tabs by window ID. Simple “open Chrome and open YouTube” commands use the local route. FreeFall brings matching running Windows apps to the foreground before opening another instance.
- The desktop pointer has a visible ring. Space or manual mouse movement releases the pointer, pauses the task, and invalidates the screen coordinates before continuing.

## 1.1.0 · Live voice sessions and visible Chrome navigation

- Added a compact FreeFall voice panel and local pause detection. A session can execute several spoken commands without reopening the microphone.
- On Windows, public Chrome navigation uses real pointer clicks on the browser toolbar and checks the focused address bar before submitting the typed address.
- Verified two utterances in one Electron microphone session and real pointer clicks and typing in a disposable Chrome window.

## 1.2.0 · Private screen notes and faster command routing

- Routed “Open YouTube from my taskbar” to local Chrome controls and stopped repeated failed tool actions.
- Removed stored legacy screenshot thumbnails. Windows reads new captures with local OCR, discards the images, and encrypts text notes and verified control locations in the user profile.
- Added a quick layout comparison before reusing screen notes and a dedicated speech-to-text model with fallback. Gemini transcription still depends on network and provider latency.
