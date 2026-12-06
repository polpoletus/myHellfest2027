# myHellfest2027

Unofficial personal planner for Hellfest 2027. Independent project, not affiliated with Hellfest.

## v0.2 — development prototype

- Preliminary lineup: 307 entries, including an unannounced guest placeholder. Days, stages and spelling must be checked against the official lineup before release.
- Search and filter bands by day, stage and preference.
- Save priorities, previous attendance, favourite songs and notes locally.
- Spotify search links, responsive layout and initial PWA/offline implementation.
- Thursday: 50 sample set times transcribed from https://clashfinder.com/s/hf27/?rev=1 (not official). Friday through Sunday times remain pending. HellPredict metadata currently verified for four bands; other genres/countries remain null. Killswitch Engage replaces the erroneous All That Remains entry with a new stable ID. A–Z/Z–A sorting, individual favorite songs and albums, priority-colored stage schedule, and flame-H logo added. Existing newline-separated songs migrate on edit.

## Run locally

Download or clone this repository. Open `index.html` for a basic test (lineup embedded, so the file works independently), or serve the folder locally using `python -m http.server 8000` and visit `http://localhost:8000` to test service-worker functionality. Production deployment requires HTTPS. Offline availability requires one successful online load and installation of the service worker. Browser/device testing is pending.

## Data and updates

`lineup.js` contains the preliminary dataset. When changing it, also regenerate the embedded JSON in `index.html` (id `embedded-lineup`) so standalone HTML stays up to date. Keep each band's ID unchanged across revisions to preserve local preferences. When deploying a new version, update the service worker cache version if needed. Personal data remains in browser localStorage and is not synced or backed up. No public deployment has been configured.

## Roadmap

1. Verify complete lineup against https://hellfest.fr/lineup (including Friday Mainstage 2 discrepancy).
2. Add verified genres and countries.
3. Test iOS, Android and desktop; add export/import and localization.
4. Add confirmed set times and conflict detection when available.
5. Publish after reviewing branding, source data and hosting choices.
