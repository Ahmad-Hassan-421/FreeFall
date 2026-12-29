# FreeFall development log

| Setting | Value |
| --- | --- |
| Name | FreeFall |
| App ID | `com.ahmadhassan.freefall` |
| Primary test platform | Windows x64 |
| Additional target | macOS 13+, arm64 and x64 |
| Original logo | `Logo.jpeg` |
| Voice | Offline push-to-talk requested |
| Launch at sign-in | Enabled by default, configurable in onboarding |
| Hosted services | Gemini API and OpenRouter only for inference |

## Phase 0 · Orientation

- [x] 0.1 Read the master prompt.
- [x] 0.2 Found the original logo.
- [x] 0.3 Verified Windows x64, Node 24, npm and Git. Native build toolchain still to verify if a prebuilt binary is unavailable.
- [x] 0.4 Found both keys in the user's Windows file `.env.txt`. Both filenames are excluded from Git and packaging.
- [ ] 0.5 Verify configured model IDs and multimodal tool calling.
- [x] 0.6 Confirmed app identity, test platform, voice, and sign-in preferences.
- [x] 0.7 Created the progress log.

## Remaining phases

- [ ] 1 · Scaffold and branding
- [ ] 2 · Widget, windows, tray, shortcuts, onboarding
- [ ] 3 · SQLite, settings, and encrypted credentials
- [ ] 4 · Provider routing and agent loop
- [ ] 5 · Local tools and approvals
- [ ] 6 · Dedicated Playwright browser
- [ ] 7 · Screen capture and desktop controls
- [ ] 8 · Offline voice
- [ ] 9 · History, routines, memory, screen shortcut, usage
- [ ] 10 · Tests and verification
- [ ] 11 · Packaging and installation

## Decisions

- Keep the original logo and environment file intact. Development accepts both `.env` and the existing `.env.txt`.
- The repository has no remote refs, so its first branch will be `main`.

## Model checks

Pending live checks.
