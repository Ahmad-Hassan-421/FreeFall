# FreeFall

FreeFall is a desktop assistant for Windows and macOS. Click the floating logo to open the command box. FreeFall can open apps and websites, work in folders you approve, use a connected tab in your regular Chrome, and capture the primary display with your permission.

## Install on Windows

1. Download the Windows installer from [GitHub Releases](https://github.com/Ahmad-Hassan-421/FreeFall/releases/latest) and run it. Windows may show a prompt because the installer is unsigned.
2. Open **FreeFall** from the desktop shortcut or the Start menu. The round FreeFall logo sits at the edge of the desktop. Drag it to another edge if you prefer.
3. In setup, choose **Import keys from my .env file** and select your existing `.env.txt` or `.env` in the project folder. You can also paste your Gemini and OpenRouter keys individually.
4. Read the privacy notice and choose whether FreeFall starts at Windows sign-in. Launch at sign-in is enabled by default and can be changed under **Settings → Desktop widget**.
5. Click the widget or press **Ctrl+Shift+Space**, then try **Open Google Chrome**, **Open my default browser**, or **What time is it?**

If you hid the widget, click the FreeFall icon in the Windows notification area or open the desktop shortcut again. After turning FreeFall off, use the desktop shortcut or Start menu to launch it. Windows may place the tray icon behind the up arrow.

## Update inside FreeFall

If you have version 0.2.1 or later installed, open **Settings → Updates**, choose **Check for updates**, then **Download update** and **Restart and install**. Updates use FreeFall’s public GitHub Releases and keep your local profile. Current Windows builds use the NSIS installer.

Turning FreeFall off exits every FreeFall process. The optional sign-in setting controls whether it starts again after a Windows sign-in. Use the desktop shortcut to reopen it during the current session.

See [the Skydive feature comparison](SKYDIVE_FEATURES.md) for available equivalents and limitations.

## Widget controls

| Action                        | How                                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Open or close the command box | Click the widget or press **Ctrl+Shift+Space** on Windows or **Cmd+Shift+Space** on macOS                                        |
| Turn FreeFall off             | Use the command box power button or choose **Turn off FreeFall** in the widget menu. This exits FreeFall and disconnects Chrome. |
| Stop or redirect a task       | Click **Stop**, press **Esc** twice, or enter new instructions and select **Redirect task**.                                     |
| Take the desktop cursor       | Press **Space** or move your mouse while the orange ring is visible. Select **Continue** when you’re ready to hand it back.      |
| Speak a command               | Click the microphone once. Pause after each command and keep speaking when ready. Choose **End voice session** to stop.          |
| Send a typed command          | Press **Enter** in the command box                                                                                               |
| Permit a risky action         | Check the action and target, then choose **Approve**, **Deny**, or **Take over**                                                 |

The default stop shortcut is **Ctrl/Cmd+Shift+Esc**. If the OS already owns it, FreeFall tries **Ctrl/Cmd+Alt+Esc**. **Esc twice** works during an active task if the OS lets FreeFall register it.

## Connect your Chrome tab

On Windows, try **Open Chrome and, inside a new tab, open YouTube**. FreeFall highlights the cursor as it clicks the Chrome taskbar button when available, clicks **New tab** and the address bar, and types the address. When Chrome is already in front, it starts at **New tab**. If the taskbar button is unavailable, FreeFall brings the installed browser forward through Windows and uses its visible toolbar.

**Open YouTube from my taskbar** uses the same local route. FreeFall verifies remembered Chrome control locations against Windows before clicking and updates them when the layout changes. If the toolbar cannot be located before opening a new tab, FreeFall hands the address to Chrome directly.

Connect Chrome Link to select a particular signed-in window when several are open, or for actions inside a page.

1. In **Settings → Chrome**, choose **Open Chrome extensions** and **Extension folder**.
2. Turn on **Developer mode** on Chrome’s Extensions page. Choose **Load unpacked** and select the folder opened by FreeFall.
3. Choose **Copy link code** in FreeFall. Go to the tab you want to use, open **FreeFall Chrome Link** from Chrome’s Extensions menu, paste the code, and choose **Connect this tab**.
4. Try **Read the connected tab** or **Click the About link in the connected tab**. Connect again after switching to another site or tab.

If you already installed FreeFall Chrome Link, open Chrome’s Extensions page and reload it to pick up the new extension. Then reconnect the tab.

The extension can read visible text and use controls on the connected tab. Sign-in and payment pages require you to take over. Tab access times out after five minutes of inactivity. You can disconnect from Settings or the extension.

## Voice, approvals, and desktop access

- **Approvals.** Choose **Approve everything**, **Approve all basic commands**, or **Ask every time** under **Settings → Approvals**. The default is **Approve all basic commands**. Sensitive actions, including sending, deleting, and uncertain clicks, still require review in every mode.
- **Voice.** The first use asks for permission to send audio and spoken reply text to Gemini. The compact voice panel detects pauses locally and sends one utterance at a time. The microphone releases when you end the session, close the command box, or leave the session idle for five minutes. Say **Stop listening** to end the session by voice. In **Settings → Voice**, turn off automatic sending to review commands first, or enable spoken replies and choose a voice. Voice requires an internet connection and uses your Gemini project’s quota.
- **Files.** Add folders such as Downloads in **Settings → Privacy and limits**. The default scratch folder is `Documents/FreeFall/workspace`. FreeFall asks before overwriting, moving, or trashing files.
- **Desktop.** FreeFall brings matching open Windows app windows forward before trying a launcher. An orange ring follows the real cursor during approved actions in supported apps, including Calculator, Settings, Notepad, Paint, and Office. Press **Space** or move your mouse to interrupt the action. **Continue** lets FreeFall reassess the screen from your new state. Enter credentials and payment details yourself through **Take over**.

## Local screen memory

Choose **On my screen**, type **Describe my screen**, or say **Take a screenshot**. Windows reads text on the device using its installed OCR languages. FreeFall discards the capture after processing it and encrypts the resulting note with the operating system’s protected storage. When a small local comparison capture matches an earlier layout, FreeFall can reuse its note. A changed screen is read again.

Use **Settings → Privacy and limits** to require approval for each local capture. **Settings → Memory → Clear screen memory** deletes saved screen notes and Chrome control locations. FreeFall keeps images and notes out of provider requests, activity exports, and the release workflow.

- **macOS.** Build the DMG on a Mac, then drag FreeFall into Applications. Allow **Screen Recording** and **Accessibility** under **System Settings → Privacy & Security** and reopen FreeFall. The macOS package is unsigned. Windows desktop input cannot control apps running as Administrator.

## Provider limits and privacy

Use a Gemini key from a free-tier Google AI project and an OpenRouter key with free models. FreeFall requests OpenRouter providers with data collection denied. The providers can receive task prompts, explicitly connected site or file data, and configured voice requests.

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

To publish a Windows update, bump the version and run **Windows release** from the repository’s Actions tab. The workflow tests the source and publishes the installer, update manifest, and block map together under `v<version>`.

Windows installers go in `dist/`. Use `npm run dist:mac` on macOS for the arm64 and x64 DMGs. Only packaged builds register launch at sign-in.

FreeFall stores credentials with Electron Safe Storage and keeps history in its local SQLite database. The repository and installer exclude credential files, history, and logs. The Chrome extension uses a paired loopback connection on the same computer.
