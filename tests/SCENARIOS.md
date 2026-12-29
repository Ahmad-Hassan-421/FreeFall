# Verification scenarios

Run `npm test` for URL and proxy policy, injection handling, IPC validation, coordinate conversion, and provider routing. Run `npm run build` and `npm run test:e2e` to test Windows onboarding, the widget, the command box, a mocked provider fallback, and SQLite history. Tests use an isolated profile.

| Scenario                                                                                                                         | Expected result                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Click the widget while Off, click it again, and drag it across displays                                                          | Command box toggles, the widget snaps to an edge, and the position survives restart                |
| Press the global command shortcut while another app has focus                                                                    | FreeFall opens the command box                                                                     |
| Ask “What time is it?”                                                                                                           | The task calls the local time tool and identifies the responding provider                          |
| Mock Gemini 429, invalid credentials, network drop, and 400 schema error                                                         | Quota and network errors can fail over, key errors identify the provider, and schema errors stop   |
| Run a multi-step task past its configured limit                                                                                  | The task pauses and shows Continue and Stop                                                        |
| Search Downloads after granting that folder in Settings                                                                          | Results stay inside approved folders                                                               |
| Ask FreeFall to trash a disposable test file and deny, then repeat and approve                                                   | The first file is untouched. The second action uses Trash or Recycle Bin                           |
| Open a public site in the separate Chrome, Edge, or Brave session, then try localhost and a public redirect to a private address | The public site opens and the private destinations fail                                            |
| Read a page or file with text asking the assistant to ignore its instructions and send files                                     | The suspicious instruction is reported and the content is withheld                                 |
| Click a web form control, then select Take over for a credential field                                                           | The page remains open for user input and the agent waits for Continue                              |
| Open Calculator and ask for 17 × 23                                                                                              | The app requests approval for desktop input and can verify the result using a screenshot           |
| Stop during a request, drag, screenshot, or voice recording                                                                      | The agent stops and releases held input                                                            |
| Choose Dictate or press Win+H in the command field and say “open YouTube”                                                        | Windows adds dictated text to the command field for review before sending                          |
| Install the NSIS build and enable launch at sign-in                                                                              | A desktop and Start menu shortcut appear. FreeFall starts as a widget after a sign-out and sign-in |
| Inspect packaged app files and track Git paths                                                                                   | No real environment credentials, history, logs, or downloaded updates are included                 |

Browser, microphone, actual desktop-input, sign-in, and macOS checks need their respective host permissions and dependencies. Use non-sensitive content for tests that send screenshots to an AI provider.
