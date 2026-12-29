# FreeFall

FreeFall is a local desktop assistant for Windows and macOS. Click the floating logo to open a command box. FreeFall can open apps and URLs, work in folders you approve, browse in a separate profile in an installed browser, and capture the primary display with your permission.

## Install on Windows

1. Run `FreeFall Setup 0.2.0.exe` and finish the installer. This build is unsigned. Windows may ask you to review it before running it.
2. Open **FreeFall** from the desktop shortcut or the Start menu. The round FreeFall logo sits at the edge of the desktop. Drag it to another edge if you prefer.
3. In setup, choose **Import keys from my .env file** and select your existing `.env.txt` or `.env` in the project folder. You can also paste your Gemini and OpenRouter keys individually.
4. Read the privacy notice and choose whether FreeFall starts at Windows sign-in. Launch at sign-in is enabled by default and can be changed under **Settings → Desktop widget**.
5. Click the widget or press **Ctrl+Shift+Space**, then try **Open Google Chrome**, **Open my default browser**, or **What time is it?**

If you hid the widget, click the FreeFall icon in the Windows notification area or open the desktop shortcut again. After turning FreeFall off, use the desktop shortcut or Start menu to launch it. Windows may place the tray icon behind the up arrow.

## Update inside FreeFall

Install version 0.2.0 once to add the updater. In later versions, open **Settings → Updates**, choose **Check for updates**, then **Download update** and **Restart and install**. Updates use FreeFall’s public GitHub Releases and keep your local profile. Current Windows builds use the NSIS installer.

Turning FreeFall off exits every FreeFall process. The optional sign-in setting controls whether it starts again after a Windows sign-in. Use the desktop shortcut to reopen it during the current session.

See [the Skydive feature comparison](SKYDIVE_FEATURES.md) for available equivalents and limitations.

## Widget controls

| Action                        | How                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Open or close the command box | Click the widget or press **Ctrl+Shift+Space** on Windows or **Cmd+Shift+Space** on macOS                                             |
| Turn FreeFall off             | Use the widget power button or choose **Turn off FreeFall** in its menu. This exits FreeFall and closes its separate browser session. |
| Stop or redirect a task       | Click **Stop**, press **Esc** twice, or enter new instructions and select **Redirect task**.                                          |
| Speak a command               | Use the microphone button or **Win+H** in the command field. Send the dictated text when it is ready.                                 |
| Send a typed command          | Press **Enter** in the command box                                                                                                    |
| Permit a risky action         | Check the action and target, then choose **Approve**, **Deny**, or **Take over**                                                      |

The default stop shortcut is **Ctrl/Cmd+Shift+Esc**. If the OS already owns it, FreeFall tries **Ctrl/Cmd+Alt+Esc**. **Esc twice** works during an active task if the OS lets FreeFall register it.

## Browser, voice, and desktop permissions

- **Browser.** Basic launch commands use Windows directly. Website actions open a separate profile in an installed Chrome, Edge, or Brave. FreeFall blocks private and local network destinations in that session.
- **Dictation.** The command box uses the operating system’s dictation. Windows voice typing uses Microsoft’s online speech recognition. FreeFall receives the resulting text in the command field. [Microsoft voice typing](https://support.microsoft.com/en-us/accessibility/windows/use-voice-typing-to-talk-instead-of-type-on-your-pc).
- **Files.** Add folders such as Downloads in **Settings → Privacy and limits**. The default scratch folder is `Documents/FreeFall/workspace`. FreeFall asks before overwriting, moving, or trashing files.
- **Desktop.** FreeFall supports approved input in common productivity apps such as Calculator, Settings, Notepad, TextEdit, Paint, and Office. Ask it to point to a control or draw a circle for visual guidance. Use **Clear screen annotations** in the widget menu to remove the overlay. Enter credentials and payment details yourself through **Take over**.
- **macOS.** Build the DMG on a Mac, then drag FreeFall into Applications. Allow **Screen Recording** and **Accessibility** under **System Settings → Privacy & Security** and reopen FreeFall. The macOS package is unsigned. Windows desktop input cannot control apps running as Administrator.

## Provider limits and privacy

Use a Gemini key from a free-tier Google AI project and an OpenRouter key with free models. FreeFall requests OpenRouter providers with data collection denied. Gemini’s free tier can use prompts and screenshots to improve its models. FreeFall can see content in screenshots you share, so approve captures only when you’re comfortable sending the visible contents.

FreeFall tries Gemini, its fallback model, and then eligible OpenRouter free models. You can reverse that order in Settings. During a task, FreeFall continues with the model that last answered and switches again if that model becomes unavailable. Gemini resets daily quotas at midnight Pacific and OpenRouter resets daily quota at midnight UTC. Settings shows requests made by FreeFall and known cooldowns. Both providers can also throttle requests for a minute or return a capacity error.

- **API key invalid.** Import or replace the key in Settings and choose **Test**. Check that the selected model is available to the key’s project.
- **Rate limit or server error.** FreeFall attempts failover. If every model is unavailable, retry after the cooldown shown in Settings.
- **Browser launch failed.** Check the selected web browser in **Windows Settings → Apps → Default apps**. FreeFall checks Chrome, Edge, Firefox, and Brave when launching by name.
- **Missing screen access.** Confirm the macOS permissions and restart FreeFall. On Windows, bring a supported non-elevated app to the foreground.
- **No widget after launch.** Start FreeFall again or use the tray menu to show it.

See [Gemini API pricing](https://aistudio.google.com/docs/pricing), [Gemini project rate limits](https://aistudio.google.com/rate-limit), and [OpenRouter API limits](https://openrouter.ai/docs/api_reference/limits).

## Develop or build from source

Use Node 22.12 or newer.

```powershell
npm ci
npm run check:env
npm run dev
```

Development reads the project’s `.env` or `.env.txt` when present. `npm run check:models` uses a synthetic image to test image input and tool calling. A live probe consumes provider requests.

```powershell
npm run lint
npm test
npm run build
npm run test:e2e
npm run dist:win
```

To publish a Windows update, bump the app version and build the Windows installer. Attach `latest.yml`, the installer under the filename listed in its `path` field, and the matching `.exe.blockmap` to a public GitHub Release with the tag `v<version>`.

Windows installers go in `dist/`. Use `npm run dist:mac` on macOS for the arm64 and x64 DMGs. Only packaged builds register launch at sign-in.

FreeFall stores credentials with Electron Safe Storage and keeps history in its local SQLite database. The repository and installer exclude credential files, history, logs, and downloaded models. FreeFall has no hosted backend. The dedicated browser uses a temporary, authenticated loopback proxy in the app process to enforce destination restrictions.
