# Changelog

## 1.2.1
- PDF viewer header now fits in two rows with slightly smaller icons.
- Text tool: the box and keyboard no longer vanish. Opening the keyboard resized the screen, which redrew the page and destroyed the text box; the page is no longer redrawn while you type.

## 1.2.0
- PDF / image viewer: the toolbar now fits a portrait phone screen (title and zoom on the first row, annotation tools on a second row you can slide sideways).
- PDF viewer: new Back arrow returns to the email you opened the attachment from, and the Android Back button now does the same instead of leaving the app.
- PDF viewer: pages scroll by swiping up and down again (drawing tools only capture touch while Pen or Highlight is selected).
- PDF viewer: the Text tool keeps its box and keyboard after you tap the page.

## 1.1.5
- Compose / reply: From, To, Cc, Subject now scroll together with the message body, giving the editor the full screen. The formatting toolbar stays at the top and the Send bar at the bottom while you scroll; the bottom navigation bar is hidden while composing.

## 1.1.4
- New round monochrome app icon (white envelope on a dark circle) and a matching white outline notification icon. Source image: docs/app-icon.png.

## 1.1.3
- Swipe down on the profile icon (top right) to switch to the next account, swipe up for the previous one; it cycles round like Gmail and shows "Switched to <name>".

## 1.1.2
- Calendar invitations never guess the calendar any more. An existing copy is only updated if you are an attendee of it; if the event must be added and no calendar belongs to the address that received the invitation, you are asked which calendar to use (remembered per address).

## 1.1.1
- A new-mail notification is cleared automatically once you open mail of that account.
- Reply / Reply all / Forward are available on every message of a conversation (icons in each message header), not only the last one.

## 1.1.0
- Background sync: foreground service keeps the engine alive when minimised, periodic Inbox check (5/15/30/60 min), new-mail notifications, optional battery-optimisation exemption. New Settings section "Background sync & notifications".
- Messages are cached on the phone (private storage, ~400 MB cap), so they open at once, survive restarts and work offline; accounts are kept apart in the cache. Startup pre-download reduced to the newest 150 messages per folder.
- Mail refreshes when you return to the app.
- Toolbar buttons can be re-ordered (up/down arrows) for both the message-list and reading toolbars.
- App internals: engine and DNS helper now live in the service rather than the screen.

## 1.0.1
- Fixed e-mails showing enlarged text and oversized indents: pinch-zoom was saved between sessions and applied to every message; zoom now resets for each message (and is never saved).
- Fixed links in e-mails doing nothing: http(s) links open in the phone's browser, tel: links open the dialler, mailto: starts a message.
- E-mail links and lists keep the sender's own colours and use tighter line height/indent, closer to Gmail's rendering.

## 1.0.0 - first release
The previous working builds (V1.0-V1.11) are consolidated into this release.

- Phone UI for the WorkDesk engine; Gmail and Yahoo; multi-account with per-account display names, send-as and signatures.
- Google Calendar and Google Contacts through Android providers; calendar picker, colour-tinted events, pull to refresh.
- Calendar invites: Accept/Maybe/Decline updates your copy of the event and verifies it. Selected answer shown as a solid, readable button.
- Mail list: avatars, preview lines (0-3), conversation count, swipe delete/archive, pull to refresh, first/last page.
- Reading: HTML rendering fixes, pinch-to-zoom with reflow, compact header block.
- Header: folder title sits beside the search box; pager and action icons below.
- Advanced Search sheet adapted to phone width.
- Settings in collapsible sections plus an About section; icon packs including "Crisp line" (Lucide).
- Removed: website bookmarks/tabs, Notes, star, Keep/Tasks launchers.
- App renamed "WorkDesk Android - Design by Rashid".
