# OurDay

A small family dashboard for the school day: timetable, homework, tests and school messages, pulled each night from [Mashov](https://web.mashov.info) and shown as a phone-friendly page you can add to your home screen.

## How it works

```
GitHub Actions (every night)            GitHub Pages
  scripts/sync.mts                        public/index.html + shim.js
   ├─ logs in to Mashov (repo secrets)     ├─ asks for the dashboard password
   ├─ builds the day's data                └─ decrypts data/ourday.enc in the browser
   └─ commits public/data/ourday.enc  ─────►
       (AES-256-GCM, key from DASH_PASSWORD)
```

- **Nothing readable is stored here.** The dashboard data is encrypted with a password before it is committed, and the page decrypts it in your browser. The Mashov session (cookies and device id) is kept in `state/session.enc`, encrypted with the Mashov login, so Mashov doesn't treat every night as a new device.
- **The Mashov login never leaves GitHub's secret store.** The job reads it from repo secrets and never prints it.
- **Check-offs** (homework done, messages read) are saved on each device.
- **Kids' phones:** the phone button on the parent view shows a QR code per child. Scanning it opens that child's view already unlocked, and the page offers to add itself to the home screen. The QR works like the password: show it only to the kids, and change `DASH_PASSWORD` if it leaks.
- **Updates:** a service worker loads the newest page and data on every open, and the last copy when offline.

## Files

| Path | What it is |
|---|---|
| `.github/workflows/nightly.yml` | Nightly job: sync, commit the encrypted data, publish to Pages |
| `scripts/sync.mts` | The sync entry point (Node 24, no dependencies) |
| `src/mashov.mts` | Mashov client: timetable, homework, events, messages |
| `src/crypto.mts` | PBKDF2 + AES-GCM, same format as the page uses |
| `public/` | The page, icons, app manifests (one per child), `shim.js` (data layer, password gate, install and share QR) and `sw.js` |
| `docs/setup.md` | Setting it up on your own repo |

## Setup

See [docs/setup.md](docs/setup.md).

## Security notes

- The data file is public ciphertext, so its safety depends on `DASH_PASSWORD`. Use a long passphrase (four or more random words).
- Changing `DASH_PASSWORD` starts the data over on the next run and asks for the new password on each device.
- To stop the sync, disable the workflow under **Actions**.
