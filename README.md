# Software Factory — SDLC vs ADLC

A single-page GitHub Pages app that shows a team how agentic workflows transform both the
**inner loop** (spec → code → test) and the **outer loop** (review → deploy).

## Views

| Route | What it shows |
|---|---|
| `#/` | SDLC → ADLC lifecycles, side-by-side comparison, and the three launch buttons |
| `#/sdlc` | Traditional SDLC simulator — one developer typing every command |
| `#/adlc` | ADLC simulator — Orchestrator + Spec, Copilot Coding, Quality, Code Review and Deploy agents |
| `#/race` | Both simulators racing side by side, followed by the Race Results dialog |
| `#/app?city=London` | The resulting weather dashboard with **live** weather (`&v=traditional` shows the "traditional" build) |

Playback speed (0.5x–2x) is adjustable. Inner/outer loop times are reported at the end of each run.
The demo city is set on the home page (saved in `localStorage`) or via `?city=`.

## GitHub platform in the ADLC

The ADLC side uses a dark terminal style with green accents and shows where the GitHub platform
does the work:

- **GitHub Copilot**: coding agent (issue → draft PR), Copilot code review and Copilot Autofix.
- **GitHub Actions**: ephemeral agent runners, a CI workflow run, CodeQL and a `deploy.yml` run.
- **GitHub Advanced Security (GHAS)**: CodeQL code scanning, secret scanning with push protection,
  Dependabot, dependency review and artifact attestations.

A live status rail tracks all three during each run.

> Simulator results (2:42 vs 0:35, 87.4% coverage, 158 MB image, etc.) are scripted illustrations,
> not measurements.

## Live weather

The weather app calls [Open-Meteo](https://open-meteo.com/) geocoding and forecast APIs directly
from the browser. They need no API key, so nothing secret is exposed on GitHub Pages. City input is
validated (required, 1–100 chars, letters/spaces/`.,'-` only) and rendered with `textContent`.

## Run locally

No build step — it's plain HTML, CSS and JavaScript.

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

## Deploy

`.github/workflows/pages.yml` publishes the site to GitHub Pages on every push to `main`.
In **Settings → Pages**, set **Source** to **GitHub Actions**.
