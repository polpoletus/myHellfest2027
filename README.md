# myHellfest2027

Unofficial personal planner for Hellfest 2027. Independent project, not affiliated with Hellfest.

## v0.6 — development prototype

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

## v0.4 (2026-12-06)

- All 308 provisional slots (306 named artists and two unannounced slots) transcribed from the user's ten Clashfinder screenshots: 50 Thursday, 89 Friday, 89 Saturday, 80 Sunday. Not official festival times. Previous day-specific limitations above describe older releases only.
- All named entries have genre and an origin label; 240 classifications are provisional, including Insidias whose country remains to confirm. Two unnamed slots have no artist metadata.
- 306 Spotify search links, five direct artist links. Two Creative Commons photographs (Parkway Drive and Evanescence), with attribution and license links in their cards. Remaining cards use initials, not actual artist logos. Photos require Internet and remote image loading has not been browser-tested.
- Simulated DOM tests: 308 cards, all four grids contain the correct number of slots, positive block sizes and no within-stage overlaps. Real browser testing pending.

## v0.5 (2026-12-06)

- Dedicated band profile within the same standalone HTML, using hash-based navigation. Accessible from the lineup, personal lists and timetable. Browser back and return button; retain filters and scroll when returning. Timetable blocks now open profiles instead of cycling priority directly.
- Large artwork or initials fallback, Spotify link, performance details, priority, previous attendance, notes and sources.
- Favorite songs and albums are individually removable chips; add via +, confirm or cancel, prevent case-insensitive duplicates. Existing preferences and legacy newline-separated songs preserved.
- Verified 17 additional band classifications using HellPredict; 223 provisional records remain marked. Media coverage unchanged (two photos, five direct Spotify links).
- Simulated DOM tests passed for rendering 308 cards, opening/closing profiles, retaining filters, adding/removing songs while preserving prior albums and priority, and opening a band from Friday's 89 timetable slots. Real browser testing pending.

## v0.6 (2026-12-06)

- Lineup cards display initials only; existing artist photos are reserved for a large full-width header on individual profiles, with initials fallback. Media coverage remains two photos and five direct Spotify links.
- 'Ya vistas' lists artists marked as seen live, respecting existing filters.
- 'Descubrir' offers a daily random artist, reroll, three pool modes (undecided and unseen, unseen, all named artists), Spotify and profile links, and a separate listened flag. Listened artists and unannounced slots are excluded. The daily pick and reroll history are saved locally; a new local calendar day resets the draw history. No push notification or automatic audio playback.
- Simulated DOM tests passed for initials-only cards, profile photo, seen filter, stable daily draw, reroll, listened persistence, navigation, and preserving previous preferences. Browser/device validation pending.

## v0.8 (2026-12-10)

- Individual band profiles list all overlapping sets, including partial overlaps, stage, full set times, exact overlapping interval and minutes, and current personal priority colors. Filter to must-see / want-to-see artists. Click a conflict to open its profile; original list filters and scroll remain available on return.
- Time arithmetic accounts for overnight sets; touching endpoints are not conflicts. Unannounced slots with known times are included. Uses existing provisional Clashfinder times, not walking times or official set times.
- Simulated tests passed: symmetric overlaps for all 308 entries, eight conflicts for Parkway Drive, preference filter and profile navigation, preserved saved songs. Offline cache bumped to v0.8. Real browser and live deployment not yet verified.
