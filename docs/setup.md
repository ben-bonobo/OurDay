# Setup

1. **Secrets** — Settings → Secrets and variables → Actions → *Secrets* → New repository secret:
   - `MASHOV_USER` — the Mashov parent username
   - `MASHOV_PASS` — the Mashov password
   - `DASH_PASSWORD` — a long passphrase; you type it once on each device to open the page
2. **Variable** — same page → *Variables* → New repository variable:
   - `MASHOV_SEMEL` — the school's Mashov code (the number you pick the school by when logging in)
   - `CUSTODY_ANCHOR` (optional) — a Friday, as `YYYY-MM-DD`, whose weekend is with Dad. Default `2026-11-27`. Change it when the alternation shifts; the next run updates every device.
3. **Pages** — Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. **First run** — Actions → *OurDay nightly sync* → Run workflow. After it finishes, open `https://<user>.github.io/<repo>/`.

## Replacing a child's link

Actions → *OurDay nightly sync* → Run workflow → pick `rotate_link`: `gil`, `libby` or `both`. After the run and the Pages deploy, the old link shows "צריך קישור אישי חדש" and the share dialog has the new one. Homework ticks move to the new link the next time the parent page opens.

## Evening digest

Optional. In Telegram, message @BotFather, send `/newbot` and copy the token. Send your new bot any message, then open `https://api.telegram.org/bot<token>/getUpdates` and copy `message.chat.id`. Add both as repo secrets: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Test with Actions → *OurDay evening digest* → Run workflow. Delete the secrets to stop it.

## Failure alerts

The workflow's last job, `report`, runs even when the others fail:

- It writes `status/last-sync.json` and commits it to `main` (`[skip ci]`, and `status/**` is ignored by the push trigger, so it never starts another run). Fields: `time` (UTC), `event`, `run_id`, `run_url`, `sync`, `deploy` (each job's result), `mashov` (the sync's own word on Mashov: `ok`, `login`, `error`, `network` or `missing-login`) and `ok`. A skipped deploy counts as ok only when Pages is off. The file holds no kids' data and no secrets.
- The sync job saves the last good data even when Mashov refuses the login or is down, so the job itself stays green; `mashov` is what turns that into an alert.
- If `ok` is false, it opens an issue labelled `sync-failure` (or comments on the open one) with the run link and which job failed, mentioning the repo owner so GitHub notifies you. The next successful run comments and closes it.
- Anything outside GitHub can check health by reading the raw file. A stale `time` (over a day old) means the workflow didn't run at all.

## Notes

- The schedule is `0 22 * * *` UTC (midnight in Israel in winter) plus `0 13 * * 0-5` UTC (3 PM Sunday to Friday, so homework posted after class shows the same afternoon). GitHub may start scheduled runs some minutes late.
- Pull requests run the tests (`.github/workflows/tests.yml`).
- On a public repo, Actions minutes are free. On a private repo, GitHub's free plan gives 2,000 minutes a month (a run takes about a minute) but publishes Pages only from public repos.
- Kid view: add `#<kid>` to the page address for a read-only view of one child.
