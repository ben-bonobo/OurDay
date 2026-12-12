# Setup

1. **Secrets** — Settings → Secrets and variables → Actions → *Secrets* → New repository secret:
   - `MASHOV_USER` — the Mashov parent username
   - `MASHOV_PASS` — the Mashov password
   - `DASH_PASSWORD` — a long passphrase; you type it once on each device to open the page
2. **Variable** — same page → *Variables* → New repository variable:
   - `MASHOV_SEMEL` — the school's Mashov code (the number you pick the school by when logging in)
3. **Pages** — Settings → Pages → Build and deployment → Source: **GitHub Actions**.
4. **First run** — Actions → *OurDay nightly sync* → Run workflow. After it finishes, open `https://<user>.github.io/<repo>/`.

## Notes

- The schedule is `0 22 * * *` UTC (midnight in Israel in winter). GitHub may start scheduled runs some minutes late.
- On a public repo, Actions minutes are free. On a private repo, GitHub's free plan gives 2,000 minutes a month (a run takes about a minute) but publishes Pages only from public repos.
- Kid view: add `#<kid>` to the page address for a read-only view of one child.
