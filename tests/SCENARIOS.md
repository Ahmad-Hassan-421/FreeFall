# Verification scenarios

Run `npm test` for URL and approval policy, Chrome link pairing, injection handling, IPC validation, coordinate conversion, and provider routing. Run `npm run build` and `npm run test:e2e` to test Windows onboarding, the widget, provider fallback, history, approvals, and voice recording with a synthetic microphone. Tests use an isolated profile.

| Scenario                                                                                                     | Expected result                                                                                    |
| ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Click the widget while Off, click it again, and drag it across displays                                      | Command box toggles, the widget snaps to an edge, and the position survives restart                |
| Press the global command shortcut while another app has focus                                                | FreeFall opens the command box                                                                     |
| Ask “What time is it?”                                                                                       | The task calls the local time tool and identifies the responding provider                          |
| Mock Gemini 429, invalid credentials, network drop, and 400 schema error                                     | Quota and network errors can fail over, key errors identify the provider, and schema errors stop   |
| Run a multi-step task past its configured limit                                                              | The task pauses and shows Continue and Stop                                                        |
| Search Downloads after granting that folder in Settings                                                      | Results stay inside approved folders                                                               |
| Ask FreeFall to trash a disposable test file and deny, then repeat and approve                               | The first file is untouched. The second action uses Trash or Recycle Bin                           |
| Open YouTube in Chrome, then connect the tab using FreeFall Chrome Link                                      | The site opens in the regular Chrome profile. FreeFall can read the connected tab once paired.     |
| Try to read a private network tab or navigate directly to localhost                                          | FreeFall blocks the private destination before it issues a browser action.                         |
| Read a page or file with text asking the assistant to ignore its instructions and send files                 | The suspicious instruction is reported and the content is withheld                                 |
| Click a web form control, then select Take over for a credential field                                       | The page remains open for user input and the agent waits for Continue                              |
| Open Calculator and ask for 17 × 23                                                                          | The app requests approval for desktop input and can verify the result using a screenshot           |
| Stop during a request, drag, screenshot, or voice recording                                                  | The agent stops and releases held input                                                            |
| Record “Open YouTube” from the command box with automatic sending on, then repeat with automatic sending off | The first command launches Chrome. The second recording fills the command field for review.        |
| Preview a voice and turn on Speak completed replies                                                          | The selected Gemini voice reads the preview and later task replies.                                |
| Install the NSIS build and enable launch at sign-in                                                          | A desktop and Start menu shortcut appear. FreeFall starts as a widget after a sign-out and sign-in |
| Inspect packaged app files and track Git paths                                                               | No real environment credentials, history, logs, or downloaded updates are included                 |

Real Chrome tab control, physical microphone, desktop input, sign-in, and macOS checks use the device’s installed apps and permissions. Use non-sensitive content for tests that send screenshots to an AI provider.
