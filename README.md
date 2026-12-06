# myHellfest2027

Unofficial personal planner for Hellfest 2027. Independent project, not affiliated with Hellfest.

## v0.3 — development prototype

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

## v0.3 changes (2026-12-06)

- Time-proportional vertical schedule, sticky hour axis and stage headings, horizontal/vertical scrolling, 30-minute grid, midnight handling and priority colors. Days without exact times have a separate unscheduled section.
- 50 Thursday times remain from Clashfinder rev. 1. Partial running order for 26 Friday/Saturday entries from the current Clashfinder. Revisions 2–4 exist but exact times could not be retrieved through available public search; API requires authentication. Do not invent times.
- 280 of 307 entries now have country and genre: 37 newly sourced to HellPredict, 4 carried forward from v0.2, 239 provisional editorial classifications, 27 pending (including the unnamed guest). Provisional metadata must be verified before release. A separate TBA slot appears in Clashfinder but is not yet reconciled with the official lineup.
- Existing IDs and preferences preserved. Simulated DOM tests confirmed 50 proportional slots, correct overnight placement and changing priorities without losing saved music. Real browser testing pending.
