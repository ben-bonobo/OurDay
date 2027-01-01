# OurDay

A small family dashboard for the school day: timetable, homework, tests and school messages, pulled each night and again in the afternoon from [Mashov](https://web.mashov.info) and shown as a phone-friendly page you can add to your home screen.

## How it works

```
GitHub Actions (night + 3 PM)          GitHub Pages
  scripts/sync.mts                        public/index.html + shim.js
   ├─ logs in to Mashov (repo secrets)     ├─ asks for the dashboard password
   ├─ builds the day's data                └─ decrypts data/ourday.enc in the browser
   └─ commits public/data/ourday.enc  ─────►
       (AES-256-GCM, key from DASH_PASSWORD)
```

- **Nothing readable is stored here.** (The optional widget keeps a readable day file in a separate private repo; see *Home screen widget* below.) The dashboard data is encrypted with a password before it is committed, and the page decrypts it in your browser. The Mashov session (cookies and device id) is kept in `state/session.enc`, encrypted with the Mashov login, so Mashov doesn't treat every night as a new device.
- **The Mashov login never leaves GitHub's secret store.** The job reads it from repo secrets and never prints it.
- **Homework ticks** sync both ways between the parent and kids' devices as encrypted per-child snapshots, and are stored in git. A small Cloudflare Worker (`worker/ticks.mjs`) takes each change and commits it to the `ticks` branch as `homework/<digest>.json`; the device encrypts before sending, so the Worker and the branch hold only ciphertext. Changes are queued locally while offline; the app checks every 15 seconds while visible, and on reconnect and resume. The Worker accepts only links listed (as SHA-256 digests) in `data/task-access.json` on Pages, and is the only thing holding a GitHub token, scoped to this repo. Until it is deployed and has its GitHub token, ticks stay queued on each device. Resetting the dashboard password rotates child access and starts new tick channels. See [docs/setup.md](docs/setup.md#homework-ticks).
- **Inbox read status** syncs the same way between parent devices: marking a school message read (or unread) on one shows on the others, and is committed encrypted to the `ticks` branch. It has its own channel whose secret is only in the parent data, so kids' phones never get it. Messages read on a device before this existed are imported the next time it opens.
- **Teacher chat (parent only):** *הודעות* → *שיחות עם מורים* shows Mashov mail as a chat (a floating window on desktop, full screen on phones): read a conversation, reply, write to one teacher, attach files (up to 5, 10 MB each; iPhone photos turn into JPEG on the device) and open attachments. It talks to a second Cloudflare Worker (`worker/chat.mjs`) that holds the Mashov login as its own secrets and calls Mashov the way Mashov's site does (save a draft, upload each file, send). Only the parent data carries the chat token (`meta.chat`), checked against `data/chat-access.json`; kids' links never get it. It writes only to individual teachers (no class or parent groups), never replies where a teacher closed replies, gives 5 seconds to cancel each send, and stops at 20 sends a day. A refused Mashov login pauses its logins for an hour, so it can't lock the account. Conversations load live when opened (refreshing every minute while open); no message text is stored in git or on the device. Opening an unread conversation marks it read in Mashov, as it would there. See [docs/setup.md](docs/setup.md#teacher-chat).
- **Second copy:** every sync run also reads each child's ticks through the Worker and keeps a copy on `main` in `state/homework.enc`, sealed with `DASH_PASSWORD` (a commit only when something changed). If a channel was lost or a child got a new link, the run writes the missing ticks back (newest change per item wins, as on the devices). The log says only `saved`, `unchanged`, `restored`, `conflict` or `error` (with a status code) per child.
- **Kids' phones:** unlock the parent page, tap the phone, then share privately via the system share sheet, copy a link, or scan the QR. Open in the phone’s regular browser. Each link grants ongoing access to one child’s timetable and dated items. Anyone with the link can read that view. No parent inbox or sibling data is included.
- **New link for one child:** Actions → *OurDay nightly sync* → Run workflow → `rotate_link` (the child's id, as after `#` in its link, for example `gil`, or `all`). That child's old link stops opening after the run; send the new one from the share dialog. The parent password and the other child's link stay as they are.
- **Family settings:** `family.json` says which Mashov child gets which id (by name), boy or girl wording, each child's starting look, the custody days and who collects whom (`pickup`). Nothing in the code names a child: without the file the children are `kid1`, `kid2`… in Mashov's order, with no custody days and no pickup line. It holds first names only. See [docs/setup.md](docs/setup.md#family-settings).
- **Custody:** the weekly pattern (Mon+Wed Dad, Sun+Tue Mom, Thursday and the weekend alternate) is on when `family.json` has `custody`, anchored by its `anchor` or the `CUSTODY_ANCHOR` repo variable, a Friday whose weekend is with Dad (default 2026-11-27). It is synced, so every device, kids' phones included, shows the same.
- **Upcoming dates:** under the children's sheets, each kind has its own section, in every view (kids' phones too): *מבחנים קרובים* (tests and quizzes found in lesson plans, and in homework that names a date; also a note on that day and a dot on the day strip), *חופשות וחגים* (the next school holidays) and *ימי הולדת* (the family birthdays, by next date). A section with nothing in it is hidden.
- **Top menu:** *הורים* (the parent view: both children together), one button per child and, on parent devices, *הודעות* (school messages, with the unread count). Messages are parent-only: kids' links never get the inbox, the button or the setting. The ⚙ settings button (parent devices only) has a switch to hide *הודעות* from the menu on that device.
- **Header:** the star and *OurDay* sit top left, the sync status and buttons (⚙, share, theme) top right, also on narrow phones (the name hides only under 340px).
- **View as child (parent only):** ⚙ → *תצוגה כמו אצל הילדים* → a child's name shows that child's page as their link does (their looks, no messages, settings or share). It is read-only: ticks and looks can't be changed there. *חזרה להורים* in the banner, or a reload, returns to the parent page.
- **School messages:** every inbox message opens in OurDay with its text, also ones not yet read in Mashov. To get the text, the sync opens each new conversation, which marks it read in Mashov; OurDay's own read status (*חדשות* / *נקראו*) is separate and syncs between parent devices. A conversation with a new reply is read again.
- **Tab icon:** the star alone, on a transparent background, is the browser tab icon (`favicon.svg`, with `favicon.ico` for older browsers; home-screen icons keep the purple background); the icon links sit at the top of the page head, where browsers look for them.
- **Touch feedback (phones):** a soft, short tick on taps (buttons, messages, days) and a haptic tap when switching between the top-menu topics, days and weeks. Sounds follow each person's sounds on/off look setting and, on iPhone, the silent switch. Haptics use the Vibration API on Android; iPhones have none, so they use the iOS 18+ native-switch tap where it works and otherwise get sound only.
- **Phones:** text can't be drag-selected on touch screens (input fields and the chat box stay editable, and the text of school messages and teacher-chat messages can still be selected and copied), so swipes and taps don't highlight text.
- **Google Calendar:** the parent view's *הוספה ליומן* (with a count of dates not added yet) opens a list of the coming tests (next 60 days), school holidays and family birthdays (yearly). *הוספה* on a row opens Google Calendar's own add-event screen, filled in; you pick the calendar there (for example the shared-parenting one) and press Save, so nothing lands in a calendar without your approval. Rows you sent are marked *✓ נוסף* on every parent device, so a date isn't added twice; *ביטול* clears a mark if you didn't save. No Google sign-in, app or secret is involved. *קובץ יומן לכל התאריכים* at the bottom still gives the old .ics file (iPhone, Outlook).
- **Personal looks:** each child picks their own icon, colour, card background, all-done celebration and sounds; the parents pick an icon and colour for their custody days and the parent page's sounds. Choices sync to every device through the same Worker, each child in its own encrypted channel tied to their link, so a child can change only their own look; the parent page can change everyone's. See [docs/setup.md](docs/setup.md#personal-looks).
- **What's new:** at the top of the timetable, *חדש מאז הפעם הקודמת* lists grades, behaviour notes and homework that appeared since that device last looked (grades first), with a count. Tapping a row opens its day and clears it; *ראיתי* clears them all. Each device keeps its own list (a kid's phone only its child); the first open just remembers what is there, and the parent's *view as child* preview neither shows nor clears it.
- **Homework streak:** 🔥 N in each child's header counts school days in a row with every homework task ticked (from two days up).
- **Evening digest (optional):** on evenings before a school day at 7 PM, `.github/workflows/digest.yml` sends one short Telegram message about the next day: who has the kids, each child's end time, homework count, what to pack, tests in the next days. It does nothing until the `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` secrets exist, and never prints the content (Actions logs are public). Note that the message leaves the encrypted bundle and is stored by Telegram. See [docs/setup.md](docs/setup.md#evening-digest).
- **Home screen widget (optional):** after each sync, `scripts/widget-day.mts` writes a small readable file with the next 8 days (lessons, homework and ticks, what to pack, tests, who has the kids) to the private repo `ourday-widget`, where the Claude widget on the parent's phone reads it through the GitHub connector. Grades, behaviour notes, messages, class and keys never go into it. It does nothing until the `WIDGET_GITHUB_TOKEN` secret exists, and refuses to write if that repo is ever made public. See [docs/setup.md](docs/setup.md#home-screen-widget).
- **Migration:** the first sync with this version changes the parent salt. Sign in again with the same password and issue fresh child links. Old links may still unlock historical copies. To invalidate current invitations, change DASH_PASSWORD and run the sync again. Previously downloaded data cannot be recalled.
- **Failure alerts:** every run ends by writing `status/last-sync.json` (time, event, run link, each job's result, Mashov's own result, `ok`) and, if the sync, Mashov (login rejected, outage) or the Pages deploy failed, opening or commenting on a GitHub issue labelled `sync-failure`. The next good run closes it. See [docs/setup.md](docs/setup.md#failure-alerts).
- **Mashov errors:** a server error on the timetable, homework or holidays keeps the last good data and marks the sync as failed, so one bad night never publishes an empty day. Times use Israel time with summer time.
- **Test:** run `node --test tests/*.test.*` on Node 24.
- **Updates:** a service worker loads the newest page and data on every open, and the last copy when offline.

## Files

| Path | What it is |
|---|---|
| `.github/workflows/nightly.yml` | Nightly and afternoon job: sync, commit the encrypted data, publish to Pages |
| `.github/workflows/tests.yml` | Runs the tests on every pull request |
| `scripts/sync.mts` | The sync entry point (Node 24, no dependencies) |
| `scripts/digest.mts` | Evening digest: decrypts the data in the Actions run and sends the next-day note |
| `scripts/sync-status.mjs` | Builds `status/last-sync.json` from the run's job results |
| `status/last-sync.json` | Result of the latest run, readable without a GitHub login |
| `worker/ticks.mjs` | The ticks Worker: stores each child's encrypted ticks on the `ticks` branch |
| `.github/workflows/worker.yml` | Deploys the Worker (`scripts/deploy-worker.mjs`) and saves its address to `state/ticks-url.txt` |
| `worker/chat.mjs` | The chat Worker: Mashov mail for the parent chat (threads, conversation, files, teachers, send) |
| `.github/workflows/chat-worker.yml` | Deploys the chat Worker (`scripts/deploy-chat-worker.mjs`) and saves its address to `state/chat-url.txt` |
| `public/chat.js` | The parent chat screen (loaded only when the parent data has a chat token) |
| `src/widget.mts`, `scripts/widget-day.mts` | The Home screen widget's day file: what goes in, and writing it to the private repo |
| `src/homework.mts` | Homework copy in git: reads, merges and restores each child's ticks |
| `state/homework.enc` | Copy of the homework ticks, sealed with `DASH_PASSWORD` |
| `src/mashov.mts` | Mashov client: timetable, homework, events, messages. No Node-only imports; requests go straight to Mashov or through a relay |
| `public/mashov.js` | The same client with types stripped, for the phone version (`node scripts/build-mashov.mjs`; a test checks they match) |
| `worker/relay.mjs` | Mashov relay for the phone version: forwards one read request (or the login) and keeps nothing |
| `public/app.json` | The relay's address for the phone version (`?app`); empty until it's deployed |
| `family.json` | Family settings: child ids by name, boy/girl wording, starting looks, custody, pickup |
| `public/school.js` | Pure page helpers: family settings, custody, upcoming tests, homework streak, calendar events, Google Calendar links, calendar file |
| `public/looks.js` | Personal looks catalog and rules (icons, colours, worlds, celebrations), shared with the sync |
| `public/looks-ui.js` | The looks picker, card worlds and celebrations on the page |
| `src/crypto.mts` | PBKDF2 + AES-GCM, same format as the page uses |
| `public/` | The page, icons, app manifests (one per child), `shim.js` (data layer, password gate, install and share QR) and `sw.js` |
| `docs/setup.md` | Setting it up on your own repo |

## Phone version

The aim: any parent opens a link, signs in with their Mashov login on their phone, and gets OurDay, with no GitHub, secrets or setup. The login and the data stay on the phone.

- **Done:** nothing in the code names a child (`family.json`); the Mashov client runs in a browser (`public/mashov.js`); `worker/relay.mjs` forwards the browser's requests to Mashov, since a browser can't send Mashov's cookies or Origin itself. It allows only the paths the sync reads (read-only, plus the login), answers only the page origins in `ALLOW_ORIGINS`, stores and logs nothing, and returns Mashov's session to the phone. Tests run the whole sync through it against a fake Mashov.
- **Sign-in page:** the same page with `?app` (`https://<user>.github.io/<repo>/?app`, its own home-screen app). The parent picks the school from a searchable list (name, town or school code; `public/schools.json`, Mashov's own public list of current schools, refreshed by the nightly job with `scripts/schools.mjs`), then types the Mashov username and password once; the page syncs through the relay and shows the usual dashboard for their children (no `family.json` needed). The login, Mashov session and data are saved only in that browser, sealed with a key that can't be taken out of it (both in IndexedDB; the key is non-extractable). If opening fails, the page says so with a retry button instead of staying blank. It shows the saved day at once and fetches a fresh one on every open, and again on return to the app (at most every 5 minutes), so there's nothing to refresh by hand. It keeps Mashov's session and sends back Mashov's device key (`devicePass`) when it has to log in again, as Mashov's own app does, so Mashov sees one known device; the nightly sync does the same. ⚙ → *התנתקות מהמכשיר* deletes it all from the device. Like the nightly sync, it opens new inbox conversations, which marks them read in Mashov.
- **Relay:** deployed Jan 1, 2027 as `ourday-relay` on the repo owner's Cloudflare (free plan, no secrets, no storage, Workers logs off, `ALLOW_ORIGINS=https://ben-bonobo.github.io`); its address is in `public/app.json`. Redeploy after a change to `worker/relay.mjs`.
- **First open:** a five-page tour (kids' names from the data) opens once after the first sign-in; ⚙ → *איך זה עובד* opens it again. ⚙ → *פרטיות ואבטחה*, the footer and the sign-in screen open a plain-language page on what is stored where, what the relay sees and how to delete it (not a legal policy).
- **Also on the parent page (both versions):** *התנהגות בשבועיים האחרונים* groups the last 14 days of behaviour notes per child by Mashov's own names (notes first, praise after; tap to open that day). The footer shows the school (name from `public/schools.json` by the school code), each child's teachers by subject when Mashov's `groups` list has them, and a link to write to teachers in Mashov. ⚙ → *חזרה מבית הספר* chooses the daily line: off, when each child finishes, or any child collecting another; it overrides `family.json`'s `pickup` on that device.
- **Several schools, students:** one Mashov login per school; ⚙ → *הוספת בית ספר נוסף* adds another (the second school's children get ids `kidb1`…, each keeps its own bell times; the same child through two logins shows once; the same login twice is refused). A student's own Mashov login works too: the student is the one child. See `mergeAccounts` in `public/school.js`.
- **Tour, sharing, updates:** the first open of the phone version walks a spotlight over the real buttons (steps not on screen are skipped); ⚙ replays it. ⚙ / footer → *שיתוף עם הורים אחרים* shares the plain `?app` address (share sheet, copy, QR), with nothing of the family in it. The page reloads itself when a new version is out (as before); then `public/changelog.json` (newest first, add an entry with each release) shows what's new once.
- **Privacy by design:** no analytics or tracking of any kind, so nothing to consent to. ⚙ → *התנתקות ומחיקה מהטלפון* removes everything the app keeps on the device (sealed login and data in IndexedDB, settings, ticks, caches); only the family password page's own key stays.
- **Not yet:** sharing a child's view from the phone (kids' links exist only on the family password page).
- **Keep in mind:** the login passes through the relay on its way to Mashov (over HTTPS, never stored), so whoever runs the relay must be trusted, as with any app that signs in for you. It is an unofficial use of Mashov's web API: if Mashov changes it, the phone version stops until it's updated, as the nightly sync would.

## Setup

See [docs/setup.md](docs/setup.md).

## Security notes

- The data file is public ciphertext, so its safety depends on `DASH_PASSWORD`. Use a long passphrase (four or more random words).
- Changing `DASH_PASSWORD` starts the data over on the next run and asks for the new password on each device.
- To stop the sync, disable the workflow under **Actions**.
