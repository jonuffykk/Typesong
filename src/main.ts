import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/jetbrains-mono'
import './style.css'
import { html, nothing } from 'lit-html'
import { ref } from 'lit-html/directives/ref.js'
import { LoaderCircle, Search } from 'lucide'
import { cover, draw, header, mount, recentStore, routes, songKey, topBest } from './app'
import { play } from './game'
import { findLyrics, fmtTime, searchSongs, type Song } from './lyrics'
import { cx, icon } from './ui'

const SUGGESTIONS = ['Yellow Coldplay', 'Hello Adele', 'Get Lucky', 'Birds of a Feather', 'Mr. Brightside', 'Bohemian Rhapsody']
const spinner = (cls = 'size-4') => icon(LoaderCircle, `${cls} animate-spin`)

const state = {
  query: '',
  results: [] as Song[],
  searching: false,
  error: '',
  rows: new Map<string, { busy?: boolean; note?: string; dead?: boolean }>(),
}

function home() {
  let timer = 0
  let ctrl: AbortController | null = null
  let input: HTMLInputElement | undefined

  const run = async (q: string) => {
    state.query = q
    ctrl?.abort()
    clearTimeout(timer)
    state.error = ''
    if (q.trim().length < 2) {
      state.results = []
      state.searching = false
      return draw()
    }
    ctrl = new AbortController()
    state.searching = true
    draw()
    try {
      state.results = await searchSongs(q, ctrl.signal)
      state.searching = false
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      state.error = (err as Error).message
      state.searching = false
    }
    draw()
  }

  async function open(song: Song) {
    const key = songKey(song)
    const row = state.rows.get(key)
    if (row?.busy || row?.dead) return
    state.rows.set(key, { busy: true, note: 'Finding lyrics' })
    draw()
    try {
      const lyrics = await findLyrics(song)
      if (!lyrics) {
        state.rows.set(key, { dead: true, note: 'No lyrics found' })
        return draw()
      }
      state.rows.delete(key)
      recentStore.set([song, ...recentStore.get().filter((r) => songKey(r) !== key)].slice(0, 5))
      play(song, lyrics)
    } catch (err) {
      state.rows.set(key, { note: (err as Error).message })
      draw()
      setTimeout(() => (state.rows.delete(key), draw()), 4000)
    }
  }

  const row = (s: Song) => {
    const best = topBest(s)
    const st = state.rows.get(songKey(s))
    return html`<li class="border-line not-first:border-t">
      <button
        class=${cx(
          'tap -mx-2.5 flex min-h-[68px] w-[calc(100%+20px)] cursor-pointer items-center gap-3.5 rounded-xl p-2.5 text-left hover:bg-surface active:scale-[0.99]',
          st?.busy && 'cursor-progress',
          st?.dead && 'cursor-default opacity-55',
        )}
        aria-busy=${st?.busy ? 'true' : 'false'}
        @click=${() => open(s)}
      >
        ${cover(s)}
        <span class="flex min-w-0 flex-1 flex-col">
          <strong class="truncate font-semibold">${s.title}</strong>
          <span class="truncate text-sm text-muted">${[s.artist, s.album].filter(Boolean).join(' · ')}</span>
        </span>
        ${best && !st
          ? html`<span class="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-accent" title="Best: ${best.score.toLocaleString()} points"
              >${best.grade} · ${best.wpm} wpm</span
            >`
          : nothing}
        <span class=${cx('inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap tabular-nums', st?.note && !st.busy && !st.dead ? 'text-bad' : 'text-muted')}>
          ${st?.busy ? spinner('size-4 text-accent') : nothing}${st?.note ?? (s.duration ? fmtTime(s.duration) : '')}
        </span>
      </button>
    </li>`
  }
  const list = (songs: Song[], title?: string) =>
    songs.length
      ? html`${title ? html`<h2 class="mt-7 mb-2.5 text-[0.8125rem] font-semibold text-muted first:mt-0">${title}</h2>` : nothing}
          <ul class="m-0 list-none p-0">${songs.map(row)}</ul>`
      : nothing

  const body = () => {
    if (state.searching) return html`<p class="inline-flex items-center gap-2 text-muted">${spinner()} Searching</p>`
    if (state.error) return html`<p class="text-bad">${state.error}</p>`
    if (state.query.trim().length >= 2)
      return state.results.length ? list(state.results) : html`<p class="mt-3.5 text-muted">Nothing found. Try the song title with the artist.</p>`
    return html`${list(recentStore.get(), 'Recently typed')}
      <h2 class="mt-7 mb-2.5 text-[0.8125rem] font-semibold text-muted first:mt-0">Try one of these</h2>
      <div class="flex flex-wrap gap-2">
        ${SUGGESTIONS.map(
          (s) =>
            html`<button
              class="tap min-h-10 cursor-pointer rounded-full border border-line bg-surface px-3.5 text-muted hover:border-line-strong hover:text-fg"
              @click=${() => {
                if (input) input.value = s
                run(s)
              }}
            >
              ${s}
            </button>`,
        )}
      </div>`
  }

  const onSlash = (e: KeyboardEvent) => {
    if (e.key !== '/' || document.activeElement === input) return
    e.preventDefault()
    input?.focus()
    input?.select()
  }
  window.addEventListener('keydown', onSlash)

  mount(
    () => html`${header()}
      <main class="mx-auto w-full max-w-[760px] flex-1 px-[clamp(16px,5vw,64px)] pt-[clamp(24px,9vh,112px)] pb-14">
        <h1 class="text-[clamp(2.25rem,6vw,4rem)] leading-[1.02] font-semibold tracking-[-0.035em] text-balance">Type the lyrics of any song while it plays.</h1>
        <p class="mt-4 max-w-[34em] text-lg text-pretty text-muted">
          Search a song. Typesong finds its synced lyrics and the track on YouTube Music, and the words fill in as they are sung.
        </p>
        <form
          role="search"
          class="mt-9 flex h-15 items-center gap-3 rounded-2xl border border-line bg-surface px-4 shadow-card transition-colors duration-150 focus-within:border-accent"
          @submit=${(e: Event) => {
            e.preventDefault()
            run(input!.value)
            input!.blur()
          }}
        >
          ${icon(Search, 'size-5 text-muted')}
          <input
            ${ref((el) => (input = el as HTMLInputElement))}
            name="q"
            type="search"
            autocomplete="off"
            spellcheck="false"
            enterkeyhint="search"
            placeholder="Song or artist"
            aria-label="Search songs"
            .value=${state.query}
            @input=${(e: Event) => {
              const v = (e.target as HTMLInputElement).value
              clearTimeout(timer)
              timer = window.setTimeout(() => run(v), 260)
            }}
            class="min-w-0 flex-1 border-0 bg-transparent text-lg outline-none placeholder:text-dim [&::-webkit-search-cancel-button]:hidden"
          />
          <kbd class="kbd max-sm:hidden">/</kbd>
        </form>
        <div class="mt-7" aria-live="polite">${body()}</div>
      </main>`,
    () => {
      window.removeEventListener('keydown', onSlash)
      ctrl?.abort()
      clearTimeout(timer)
    },
  )
  input?.focus()
  input?.select()
}

routes.home = home
home()
