<img src="docs/app-icon.png" width="72" align="right">

# WorkDesk Android - Design by Rashid

**Version 1.2.1** · Android 7.0+ · 64-bit ARM (arm64-v8a)

A phone version of the WorkDesk mail client. It is a **separate project** built from a copy of the desktop app's v2.10.10 source; the desktop project "WorkDesk - Design By Rashid" is untouched.

| | | |
|---|---|---|
| ![Mail list](docs/screenshots/01-mail-list.png) | ![Reading](docs/screenshots/04-reading.png) | ![Calendar invite](docs/screenshots/05-calendar-invite.png) |
| Mail list | Reading (pinch to zoom) | Calendar invite |

## Features
- **Mail accounts:** swipe down/up on the profile icon to cycle through accounts; Gmail and Yahoo (App Password), several accounts at once, a display name per account, Gmail "Send as" aliases per account, rich-text signatures (paste with formatting and images).
- **Mail list:** avatars (tap to select), 0-3 preview lines, conversation count under the date, swipe left = delete / right = archive, pull to refresh, first/last page buttons.
- **Reading:** faithful HTML rendering (colours, images), pinch-to-zoom with automatic reflow, compact From/To/Cc/Date block, deleting returns to the list.
- **Search:** one search box plus an Advanced Search sheet (From, To, Subject, words, size, date, folder, attachment).
- **Google Calendar and Google Contacts built in** (bottom bar). They use the Google account added in Android (Settings > Accounts) through Android's calendar/contacts providers: no extra sign-in or API project. Android syncs changes with Google. Calendars can be shown/hidden in Settings and events use each calendar's colour.
- **Calendar invitations:** an Accept / Maybe / Decline card appears in the message. Your answer is written to your own copy of the event (the organiser's copy is skipped), verified by reading it back, and synced to Google. If the event is not on the phone yet, it is added.
- **Compose:** icon-only action bar, scheduled send, drafts, spell-check, contact suggestions from Google Contacts.
- **Background sync:** a small foreground service keeps the mail engine running while the app is minimised or the screen is off. It checks your Inbox every 5/15/30/60 minutes (your choice), downloads new messages for instant opening and posts a notification for new mail. Needs the notification permission; allowing unrestricted battery use is recommended (Settings > Background sync). It does not start by itself after a phone restart until you open the app once.
- **Faster opening:** downloaded messages are cached in the app's private storage (up to about 400 MB, oldest removed first), so they open instantly, also after a restart and offline.
- **Settings:** collapsible sections, toolbar-button picker with ordering (up/down arrows), icon packs (including "Crisp line" from Lucide), theme and colour.
- No website bookmarks/tabs, no Notes module, no star.

## Screenshots
| | | |
|---|---|---|
| ![Folders and accounts](docs/screenshots/03-accounts-folders.png) | ![Advanced search](docs/screenshots/02-advanced-search.png) | ![Compose](docs/screenshots/10-compose.png) |
| Accounts and folders | Advanced Search | Compose |
| ![Calendar](docs/screenshots/06-calendar.png) | ![Contacts](docs/screenshots/07-contacts.png) | ![Settings](docs/screenshots/09-settings-about.png) |
| Calendar | Contacts | Settings / About |
| ![Background sync](docs/screenshots/11-background-sync-settings.png) | ![Toolbar order](docs/screenshots/12-toolbar-order.png) | |
| Background sync | Toolbar order | |

(Screenshots are taken from a desktop-browser emulation of the phone UI with demo data.)

## Install
1. Copy `WorkDesk Android - Design by Rashid v1.0.0.apk` to the phone and open it; allow "install unknown apps" if asked.
2. Add your Google account in Android (Settings > Accounts) and keep Calendar/Contacts sync on.
3. Open the app: Settings > Accounts & sending > Add account, enter your address and an **App Password** (Google: Security > 2-Step Verification > App passwords; Yahoo: Account security > Generate app password).
4. Open the Calendar and Contacts tabs once and allow access.

Updates must be signed with the same key (`keys/`), so keep it. Version 1.0.x uses versionCode 2000+, higher than the earlier pre-release builds (V1.0-V1.11), so it installs over them.

## Notes and limits
- Scheduled send runs while the app or its background service is running.
- Background checks are polling (no instant push); Android may delay them in deep sleep. Disabling background sync stops the service when you close the app.
- Saved attachments go to the phone's Downloads folder.
- Google Keep and Google Tasks are not integrated: Keep has no public API for consumer accounts, and Tasks needs a Google Cloud OAuth project.
- Yahoo conversations are grouped by subject (Yahoo has no server-side threads).
- Tested in emulation and with a simulated mail server; calendar/contacts behaviour depends on Android's providers and was not run on a physical phone before release.

## Project layout
`backend/` Rust mail engine (cross-compiled to aarch64 static musl, shipped as `libworkdesk.so`) · `dist/` interface (`android.js` / `android.css` = phone layout, Calendar, Contacts, invites) · `android/` app shell (Java, WebView, calendar/contacts bridge) · `docs/` documentation and screenshots · `keys/` signing key · `tests/` fake IMAP server and UI scripts.

See `docs/CHANGELOG.md` for history and `docs/BUILD.md` for build steps.
