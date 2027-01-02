# Setup

1. **Secrets** — Settings → Secrets and variables → Actions → *Secrets* → New repository secret:
   - `MASHOV_USER` — the Mashov parent username
   - `MASHOV_PASS` — the Mashov password
   - `DASH_PASSWORD` — a long passphrase; you type it once on each device to open the page
2. **Variable** — same page → *Variables* → New repository variable:
   - `MASHOV_SEMEL` — the school's Mashov code (the number you pick the school by when logging in)
   - `CUSTODY_ANCHOR` (optional) — a Friday, as `YYYY-MM-DD`, whose weekend is with Dad. Overrides `custody.anchor` in `family.json`. Change it when the alternation shifts; the next run updates every device.
3. **Pages** — Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. **First run** — Actions → *OurDay nightly sync* → Run workflow. After it finishes, open `https://<user>.github.io/<repo>/` (the repo name is case-sensitive here: this one is `/OurDay/`).

## Family settings

`family.json` at the top of the repo. Every part is optional; delete the file and the children show as Mashov lists them, with ids `kid1`, `kid2`…

```json
{
  "kids": [
    { "id": "gil", "match": "gil|גיל", "gender": "m", "look": { "icon": "🚀", "color": "blue", "world": "space" } }
  ],
  "custody": { "anchor": "2026-11-27" },
  "pickup": { "by": "gil", "of": "libby" }
}
```

- `kids[].id`: short, lowercase English letters and digits; it is the end of the child's link (`#gil`) and names their look channel, so don't change it once links are out. `match`: part of the child's name in Mashov (a `|` between options). `gender`: `m` or `f`, for wording like *אוסף* / *אוספת*. `look`: the starting icon, colour and card background, from the catalog in `public/looks.js`; the child can change it.
- Family setup and family dates are chosen in the app (⚙ → *מבנה המשפחה*, *תאריכים משפחתיים*), not here. Once the family setup is saved there, it replaces `custody` below and `CUSTODY_ANCHOR`. Never put birthdays or other family dates in this file: it is public.
- `custody`: turns on the custody days (Mon+Wed Dad, Sun+Tue Mom, Thursday and the weekend alternate; the only pattern so far). `anchor` is a Friday whose weekend is with Dad.
- `pickup`: the pickup line for two children: who walks to collect the other when finishing first.
- Each sync makes a home-screen app file per child (`manifest-<id>.webmanifest`) for that run's Pages upload; they aren't committed.

## Phone version

`?app` on the page address is the phone version: a parent signs in with Mashov on their own phone, with no GitHub or secrets. It needs the relay (`worker/relay.mjs`) running on a Cloudflare account:

1. Deploy `worker/relay.mjs` as a Worker (for example `ourday-relay`, free plan). No secrets, no storage.
2. Set its variable `ALLOW_ORIGINS` to the page origin, for example `https://ben-bonobo.github.io` (comma-separated for more than one).
3. Put its address in `public/app.json`: `{"relay": "https://ourday-relay.<account>.workers.dev/"}` and merge.

The relay refuses every path except what the sync reads, and stores nothing; the parent's login passes through it on the way to Mashov, so only run one you trust.

## Replacing a child's link

Actions → *OurDay nightly sync* → Run workflow → type the child's id in `rotate_link` (what follows `#` in its link, for example `gil`), or `all`. After the run and the Pages deploy, the old link shows "צריך קישור אישי חדש" and the share dialog has the new one. Homework ticks move to the new link the next time the parent page opens.

## Evening digest

Optional. In Telegram, message @BotFather, send `/newbot` and copy the token. Send your new bot any message, then open `https://api.telegram.org/bot<token>/getUpdates` and copy `message.chat.id`. Add both as repo secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Test with Actions → *OurDay evening digest* → Run workflow. Delete the secrets to stop it.

## Homework ticks

Ticks, and inbox read status and Google Calendar marks (*✓ נוסף*) on parent devices, move between devices through a free Cloudflare Worker (`ourday-ticks`) that commits them to the `ticks` branch. Read status has its own channel (`meta.inbox` in the parent data, never in a child view); calendar marks ride in the same channel as `cal:<event id>` and never expire. The channel is backed up as `inbox` in `state/homework.enc` too. Its address is in `state/ticks-url.txt`; every sync puts it inside the encrypted data for each device.

**This repo's Worker is deployed** (account of the repo owner, `https://ourday-ticks.ben-naaman.workers.dev/`). It needs one secret, set in the Cloudflare dashboard so no workflow ever handles it:

1. **GitHub token:** github.com → Settings → Developer settings → Personal access tokens → *Fine-grained tokens* → Generate new token. Repository access: **Only select repositories → OurDay**. Repository permissions: **Contents: Read and write** (nothing else). Pick the longest expiry you're comfortable with; when it expires, ticks stop syncing until you set a new one.
2. **Worker secret:** dash.cloudflare.com → *Workers & Pages* → **ourday-ticks** → *Settings* → *Variables and Secrets* → Add → Type **Secret**, name `GITHUB_TOKEN`, paste the token → Deploy.
3. Open the parent page once. Ticks queued on each device go up; the first one creates the `ticks` branch.

**Redeploying from GitHub** (after a change to `worker/ticks.mjs`, or on a fresh setup): add repo secrets `CLOUDFLARE_API_TOKEN` (Cloudflare → My Profile → API Tokens → *Edit Cloudflare Workers* template) and `CLOUDFLARE_ACCOUNT_ID`, then Actions → *OurDay ticks Worker* → Run workflow. It uploads the Worker, keeps the `GITHUB_TOKEN` secret set in the dashboard (or sets it from an optional `TICKS_GITHUB_TOKEN` repo secret), turns on the `workers.dev` address, checks it answers, saves the address and starts a sync. Without the Cloudflare secrets the workflow only leaves a notice.

How it holds up:

- The Worker sees only a child's link token and ciphertext. It checks `sha256(token)` against `data/task-access.json` on Pages (refreshed each minute), so a rotated link stops working once the new list is published.
- Each change is a commit on `ticks` (never `main`, so no sync or Pages run starts). Two devices writing at once are settled with the file's git sha: one wins, the other gets the current list, merges and retries, as before.
- Polls are conditional GitHub reads, so an unchanged poll doesn't use up the token's hourly limit.
- `TICKS_URL` (repo variable) overrides `state/ticks-url.txt` if you ever host the Worker elsewhere.

## Teacher chat

Parent-only chat with teachers through Mashov mail (*הודעות* → *שיחות עם מורים*), served by a second Worker, `ourday-chat`, on the same Cloudflare account.

**This repo's chat Worker is deployed** (`https://ourday-chat.ben-naaman.workers.dev/`, address in `state/chat-url.txt`; every sync puts it inside the encrypted parent data). It needs the Mashov login as three secrets, set once in the Cloudflare dashboard so no workflow handles them:

1. dash.cloudflare.com → *Workers & Pages* → **ourday-chat** → *Settings* → *Variables and Secrets*.
2. Add → Type **Secret** → `MASHOV_SEMEL` (the school code, same as the repo variable) → then `MASHOV_USER` and `MASHOV_PASS` (same as the repo secrets) → Deploy.
3. Open *הודעות* → *שיחות עם מורים* on the parent page.

**Redeploying from GitHub** (after a change to `worker/chat.mjs`): with repo secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set (see Homework ticks), Actions → *OurDay chat Worker* runs on every change to `main` and keeps the Worker's secrets. Running it by hand with **copy_login** ticked copies the three Mashov values from this repo into the Worker's secrets instead of step 2. Without the Cloudflare secrets it only leaves a notice.

Until it has the login, the chat shows a line saying so and sends nothing.

How it holds up:

- **Access:** only the parent token (`meta.chat`, inside the encrypted parent data) is served; the Worker checks `sha256(token)` against `data/chat-access.json` on Pages and the request's origin. Changing `DASH_PASSWORD` starts a new token.
- **Mashov session:** kept in a KV namespace (`ourday-chat`), sealed with a key made from the Mashov password, with a fixed device id so Mashov sees one known device. If the API token lacks *Workers KV Storage: Edit*, the Worker still runs and keeps the session in memory (more logins). Its own session doesn't end the nightly sync's (checked on Dec 25, 2026).
- **Guardrails:** individual teachers only; replies only where the teacher allows them; body up to 4,000 characters, sent as escaped text; files PDF, images, Word, Excel, PowerPoint or text, up to 5 × 10 MB; 20 sends a day; a refused login pauses logins for an hour; a failed upload deletes the half-made draft.
- **Nothing stored:** conversations load live; the Worker logs only a short error code; message text never goes to git, Actions logs or the device's storage.
- **Unofficial API:** the send flow follows Mashov's own web app (draft → `mail/messages/{id}/files` → `mail/messages/{id}`). If Mashov changes it, sending fails with an error in the chat and nothing goes out.

## Personal looks

Nothing to set up: looks ride the same Worker, branch and git copy as the ticks.

- **What each person picks:** on a child's phone the palette button at the top opens the picker; on the parent page it's ⚙ → *אייקון, צבע ואפקטים*. Kids pick an icon, a colour, the background world on their card (space, cats, sea, garden or none), the celebration when all homework is ticked (confetti, fireworks, icon rain or calm, with a preview) and sounds on or off. Parents pick an icon and colour for their custody days and whether the parent page plays sounds.
- **Who can change what:** each child's look is its own encrypted channel, derived from that child's link (`meta.looks.<id>`), and a child's link carries only its own, so a child can't change (or read) a sibling's look. The parents' looks are one channel derived from the parent-only secret (`meta.looks.parents`). The parent page holds all three, so a parent can also set up or undo a child's look; the child sees the change on its next refresh.
- **Where it shows:** the child's icon and colour everywhere the child appears (switcher, card, progress bar, celebration); the parents' icon on the custody line and their colour on the custody labels. Kids' phones get the parents' looks from the data copy at each sync (night and afternoon), not live.
- **Defaults** match the look before this feature (Gil 🚀 blue space, Libby 🐱 pink cats, confetti, sounds on). Anything outside the built-in list is ignored, so a bad value can never reach the page.
- Each run backs the channels up as `look-<id>` per child and `look-parents` in `state/homework.enc` and copies the values (not the keys) into the data. After `rotate_link`, the child's look channel starts empty and the next run writes the saved look back. Reduced motion turns off the card worlds and the celebration animations.

## Home screen widget

The widget can't hold the dashboard password, so the sync gives it a small readable file in a private repo.

1. Create a **private** repo named `ourday-widget` with a README (a release needs one commit).
2. Give the Claude GitHub app access to it (GitHub → Settings → Applications → Claude → Configure → Repository access).
3. Make a fine-grained token (GitHub → Settings → Developer settings → Fine-grained tokens): only `ourday-widget`, *Contents: Read and write*. Add it to this repo as the Actions secret `WIDGET_GITHUB_TOKEN`.
4. Actions → *OurDay nightly sync* → Run workflow. The log says `Widget day file written.`

- The file is the text of the release tagged `day`. Each run replaces it, so past days don't pile up.
- It holds the next 8 days: first names, lessons, homework with ticks, what to pack, tests, custody, holidays. No grades, notes, messages, class, school code or keys.
- Ticks in the widget are as of the last sync, not live.
- A problem here only leaves a warning; the sync itself goes on. To stop it, delete the secret and the repo.
- `WIDGET_REPO` (environment variable) overrides the repo name.

## Second copy of the ticks

Nothing to set up: the sync uses the child access already inside the encrypted data, the same as a phone.

- Each run (night, afternoon, and every push to `main`) asks the Worker for each child's ticks, using the links that are live on Pages. A new link from `rotate_link` is picked up on the run after it.
- It merges them into `state/homework.enc` (AES-GCM, key from `DASH_PASSWORD`) with the devices' rule: the newest change per homework item wins, and items gone from Mashov drop out after 90 days. The file is committed with the nightly data, only when it changed.
- If the copy has ticks the Worker lacks (a lost file, or a fresh child link), the run writes them back. If a device writes at the same moment, the run backs off and tries on the next run.
- If the Worker can't be reached or its data can't be opened, the copy in git stays as it was and the run shows a warning. This does not count as a failed sync.
- Changing `DASH_PASSWORD` starts the dashboard and the tick channels over, so the old copy can't be opened; the run warns and leaves the file alone.
- The log shows one word per child and never the ticks (Actions logs are public). Reading the copy needs `DASH_PASSWORD`.

## Failure alerts

The workflow's last job, `report`, runs even when the others fail:

- It writes `status/last-sync.json` and commits it to `main` (`[skip ci]`, and `status/**` is ignored by the push trigger, so it never starts another run). Fields: `time` (UTC), `event`, `run_id`, `run_url`, `sync`, `deploy` (each job's result), `mashov` (the sync's own word on Mashov: `ok`, `login`, `error`, `network` or `missing-login`) and `ok`. A skipped deploy counts as ok only when Pages is off. The file holds no kids' data and no secrets.
- The sync job saves the last good data even when Mashov refuses the login or is down, so the job itself stays green; `mashov` is what turns that into an alert.
- If `ok` is false, it opens an issue labelled `sync-failure` (or comments on the open one) with the run link and which job failed, mentioning the repo owner so GitHub notifies you. The next successful run comments and closes it.
- Anything outside GitHub can check health by reading the raw file. A stale `time` (over a day old) means the workflow didn't run at all.

## Notes

- *חדש מאז הפעם הקודמת* needs no setup: it is kept in each device's browser storage (`fresh.parents`, or `fresh.<kid>` on a kid's phone). Clearing site data starts it over, quietly.
- The schedule is `0 22 * * *` UTC (midnight in Israel in winter) plus `0 13 * * 0-5` UTC (3 PM Sunday to Friday, so homework posted after class shows the same afternoon). GitHub may start scheduled runs some minutes late.
- Pull requests run the tests (`.github/workflows/tests.yml`).
- On a public repo, Actions minutes are free. On a private repo, GitHub's free plan gives 2,000 minutes a month (a run takes about a minute) but publishes Pages only from public repos.
- Kid view: add `#<kid>` to the page address for a read-only view of one child.
