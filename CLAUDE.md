# How Long Ago?

A daily browser game. Each round shows two historical events and the player guesses how many years apart they were. Five rounds a day, the same for everyone, then an unlimited mode. Plain HTML, CSS and JavaScript: no build step, no dependencies, no server code.

## Files

| File | What it does |
|---|---|
| `index.html` | All the screens (main menu, round, result, end) and the menu's boxes (stats, how to play, settings). `game.js` shows one at a time through `data-screen` on `<body>`. |
| `style.css` | Look and layout. Colours and fonts are variables at the top. |
| `game.js` | Game logic, saving, sound and the pixel-art canvas, in numbered sections. |
| `puzzles.json` | The event pairs. **Edit this one.** |
| `puzzles-offline.js` | Generated copy of `puzzles.json`. Never edit it by hand. |
| `tools/sync-puzzles.ps1` | Checks `puzzles.json` and rebuilds the offline copy. |
| `fonts/` | Self-hosted pixel fonts and their open licences. |

`puzzles-offline.js` exists because browsers block `fetch()` when `index.html` is opened by double-click. On a real website the game reads `puzzles.json` directly.

## Puzzle format

```json
{
  "eventA": "First iPhone released",
  "yearA": 2007,
  "eventB": "Fax machine patented",
  "yearB": 1843,
  "fact": "Shown after the guess. Should surprise people.",
  "source": "Where each date comes from, for fact-checking. Not shown to players."
}
```

- Years are whole numbers, negative for BC (`-44` is 44 BC). There was no year 0, so never use `0`.
- Add `"approxA": true` or `"approxB": true` when a date is an estimate. The game then shows "c. 2600 BC".
- Never store the gap. The code calculates it, including the missing year 0 (1 BC to AD 1 is one year).
- Don't give away dates in event names. Only use well-documented dates.
- Keep the number of pairs a multiple of 5. The largest gap the slider can reach is 15,000 years.

After every edit, run:

```
powershell -ExecutionPolicy Bypass -File tools\sync-puzzles.ps1
```

## Rules worth knowing before changing things

- **Which puzzles appear:** Day 1 is `LAUNCH` in `game.js`. Pairs 1-5 are day 1, 6-10 are day 2, and so on. Once the list runs out it repeats in a new shuffled order that is the same for everyone.
- **Adding pairs moves the schedule.** Append new ones before the first run through the list finishes, and the current days stay put. Changing the count after that changes the shuffle, possibly including today's set.
- **The day changes at the player's local midnight.**
- **Scoring** uses the ratio between guess and answer (`scoreFor`), so 10% off costs about the same for any gap. Being about 3.3 times too high or low scores 0.
- **Slider:** 0-100 years fills the first 40% evenly; the rest is logarithmic up to 15,000. The depth of the mole uses the same scale.
- **The mole never stops or resurfaces during play.** Each round's ruler starts at `base`, the depth where the last one ended, and `drift()` keeps the mole digging between big digs (off for reduced motion). The ground is endless, drawn in slabs by `groundChunk()`. Only the home screen returns to the surface.
- **A guess is saved the moment it is locked in**, so refreshing can't undo it.
- **Unlimited** joins events from different pairs, so it never shows an upcoming daily question, but it can reveal the year of an event used on a later day. Today's events are left out until today's daily is finished. Its text is calculated by `perspective()`.
- **The main menu always opens first**, even when today's daily is done. `unlimitedLock()` is the only place that decides whether Unlimited can be played (now: always). A future paywall check goes there, but real payment protection also needs a server, because players can edit browser code.
- **Settings** (sound, scan lines, reduce motion) are saved in the same `localStorage` entry and applied by `applySettings()`. Reduce motion follows the device until the player changes it.
- **Share text** must stay in this format: `How Long Ago? #12 — 410/500 🟩🟩🟨🟩🟥`
- All `localStorage` access is in `load()` and `save()`, inside try/catch.

## Design

Pixel-art dig site at dusk. Digging deeper means going further back. Dark theme with one accent, lantern gold (`--accent`). Green, yellow and red are only for scores. Pixelify Sans is for the title only, because its digits are hard to read. Mobile first; check 375x667 and 390x844.
