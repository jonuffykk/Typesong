# Typesong

Type the lyrics of any song while it plays. Search a song, and Typesong finds its synced lyrics on LRCLIB and the track on YouTube Music. You need no account and no API key.

## Features

- One search box. Results come from YouTube Music, with album audio first, so the lyric timing lines up.
- Synced lyrics from LRCLIB, with a picker for other lyrics versions.
- Three modes for synced lyrics:
  - **Flow**: the song never stops. Each line has a deadline; finish it before the next one starts.
  - **Practice**: the song waits at the end of each line until you finish it.
  - **Survival**: Flow with three lives. Every missed or skipped line costs one.
- Two text styles: **Casual** (lowercase, no punctuation, accents optional) and **Exact**.
- Score with combo multiplier, Perfect/Great/Good judgments per line, and a grade from S to D. Bests are kept per song, mode and text style.
- The current line fills in as it is sung, using word timing when the lyrics have it. Words the singer passed that you haven't typed are highlighted, and the line turns red just before its deadline.
- A playback clock that filters YouTube's coarse time updates (lowest-latency sample wins) and holds through seeks, a per-track sync offset (`[` `]`), and an intro/instrumental countdown you can skip.
- Untimed lyrics play along with the song at your own pace.
- If a video can't be embedded, Typesong tries other uploads of the same song.
- Light, dark or system theme. Scores, offsets and recent songs stay in your browser.

## Run it

Requires Node 20 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173. `npm run build` type-checks and builds `dist/`. `npm run preview` serves the build together with the search endpoint.

## Deploy

On Vercel, import the repository and keep the defaults. Vercel builds the Vite app and serves `api/search.ts` as a function.

Typesong needs the search function, so static-only hosts are not supported.

## Keys

| Key | Action |
|---|---|
| `Enter` | Start, resume, or play again |
| `Esc` | Pause or resume |
| `Tab` | Skip the current line, intro or instrumental |
| `[` `]` | Move lyrics 50 ms earlier or later, saved per track |
| `Ctrl` `Enter` | Restart |
| `/` | Focus search |

## How it works

`api/search.ts` calls YouTube Music's InnerTube search with the `WEB_REMIX` client and the songs filter, the same approach as the Metrolist app. Browsers can't call it directly (no CORS), so it runs as a Vercel function at `/api/search`. In development, `vite.config.ts` serves the same handler. Lyrics come from LRCLIB straight from the browser. Playback uses the official YouTube IFrame Player API. The UI is lit-html templates styled with Tailwind CSS v4, with Lucide icons, Floating UI and the Popover API for the dropdown, and Motion for animation.

```
api/search.ts    InnerTube search, parser, cache and the Vercel function
src/main.ts      search screen
src/game.ts      play screen, modes, scoring, game loop
src/app.ts       shared state, storage, theme, header
src/ui.ts        lucide icons, motion helpers, segmented control, <ts-select> dropdown
src/lyrics.ts    search client, lyrics matching, LRC parser
src/player.ts    YouTube player with a smoothed clock
src/style.css    Tailwind v4 theme tokens for light and dark
```

## Roadmap

- A heatmap of the keys you miss most.
- Playback speed 0.75x and 0.9x.
- Share a run by link.
- Search suggestions while you type.
- More lyrics providers (BetterLyrics, KuGou, Megalobiz) when LRCLIB has nothing.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Legal

Typesong is an independent project. It is not affiliated with, endorsed by, or sponsored by YouTube, Google, or LRCLIB.

- Lyrics belong to their authors and publishers. Typesong shows them one line at a time as typing practice and doesn't store or republish them.
- Music plays through the official YouTube embed. Typesong never downloads, records, or proxies audio or video.
- The search endpoint uses an undocumented YouTube Music interface. It may change or stop working, and using it may be subject to YouTube's Terms of Service. If you deploy Typesong, you're responsible for that use.
- Typesong collects no personal data. Settings and scores stay in your browser's `localStorage`.

Code is released under the [MIT License](LICENSE). Lucide icons are under the ISC license. lit-html is BSD-3-Clause; Tailwind CSS, Floating UI and Motion are MIT. Instrument Sans and JetBrains Mono are under the SIL Open Font License.
