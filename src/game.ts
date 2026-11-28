import { html, nothing } from 'lit-html'
import { ref } from 'lit-html/directives/ref.js'
import { Check, CircleAlert, Clock3, Heart, Keyboard, LoaderCircle, Music, Play, RotateCcw, Search } from 'lucide'
import { animate } from 'motion/mini'
import { bestsStore, cover, draw, header, mount, offsetsStore, routes, saveSettings, settings, songKey, type Mode } from './app'
import { findVideos, fmtTime, lyricsChoices, target, toLyrics, type Lyrics, type LyricsChoice, type Song, type TextMode } from './lyrics'
import { RECOVERABLE, youtubeClock, type Clock } from './player'
import { btn, cx, ease, enter, icon, reduced, segmented, type Option } from './ui'

const EARLY = 1
const LEAD_IN = 1.5
const LIVES = 3
const choiceCache = new Map<string, LyricsChoice[] | Promise<LyricsChoice[]>>()

const MODES: Option<Mode>[] = [
  { value: 'flow', label: 'Flow' },
  { value: 'practice', label: 'Practice' },
  { value: 'survival', label: 'Survival' },
]
const MODE_HINT: Record<Mode, string> = {
  flow: 'The song never stops. Keep up with the words as they are sung.',
  practice: 'The song waits at the end of each line until you finish it.',
  survival: `The song never stops and you have ${LIVES} lives. Every missed line costs one.`,
}
const TEXTS: Option<TextMode>[] = [
  { value: 'casual', label: 'Casual' },
  { value: 'exact', label: 'Exact' },
]
const TEXT_HINT: Record<TextMode, string> = {
  casual: 'Lowercase, no punctuation, accents optional.',
  exact: 'Capitals and punctuation count.',
}
const label = (opts: Option<string>[], v: string) => opts.find((o) => o.value === v)!.label

type Status = 'idle' | 'done' | 'missed' | 'skipped'
interface Mark {
  at: number
  t: number
}
interface Row {
  start: number
  end: number
  marks: Mark[]
  text: string
  typed: string
  ok: number
  errors: number
  status: Status
  t0: number
  t1: number
  doneAt: number
}
type Panel = 'setup' | 'pause' | 'results' | 'fatal' | null
type Tier = 'perfect' | 'great' | 'good' | 'miss'

const foldCasual = (c: string) => c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const foldExact = (c: string) => c.replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"')
const spinner = (cls = 'size-4') => icon(LoaderCircle, `${cls} animate-spin`)
const CARET = 'before:absolute before:inset-y-[0.1em] before:-left-px before:w-0.5 before:animate-blink before:rounded-full before:bg-accent'

function grade(completion: number, acc: number) {
  if (completion >= 0.97 && acc >= 0.97) return 'S'
  if (completion >= 0.9 && acc >= 0.92) return 'A'
  if (completion >= 0.75) return 'B'
  if (completion >= 0.5) return 'C'
  return 'D'
}

function sungChars(r: Row, now: number) {
  const m = r.marks
  if (!m.length || now < m[0].t) return 0
  for (let i = 0; i < m.length - 1; i++) {
    const a = m[i]
    const b = m[i + 1]
    if (now < b.t) return Math.floor(a.at + ((now - a.t) / Math.max(0.01, b.t - a.t)) * (b.at - a.at))
  }
  return r.text.length
}

export function play(song: Song, initial: Lyrics) {
  let lyrics = initial
  let rows: Row[] = []
  let fold = foldCasual
  let p = 0
  let score = 0
  let combo = 0
  let maxCombo = 0
  let keys = 0
  let hits = 0
  let lives = LIVES
  let mode: Mode = settings.mode
  let started = false
  let paused = false
  let waiting = false
  let finished = false
  let panel: Panel = 'setup'
  let fatal = ''
  let status = ''
  let shown = ''
  let sung = 0
  let late = false
  let countdown = -1
  let pos = 0
  let dur = song.duration
  let sig = ''
  let speed = ''
  let finishTimer = 0
  let result: { wpm: number; acc: number; completion: number; grade: string; note: string; best: boolean } | null = null
  let clock: (Clock & { duration(): number }) | null = null
  let videoId = song.videoId
  let mountToken = 0
  let alternates: string[] | null = null
  const tried = new Set<string>()
  const key = songKey(song)
  const offsetKey = () => `${videoId}:${lyrics.id}`
  let offset = offsetsStore.get()[offsetKey()] ?? 0

  let frameEl: HTMLElement | undefined
  let sinkEl: HTMLInputElement | undefined
  let curEl: HTMLElement | undefined
  let judgeEl: HTMLElement | undefined
  let songBarEl: HTMLElement | undefined
  let overlayEl: HTMLElement | undefined

  const same = (typed: string, want: string) => fold(typed) === want
  const lyricNow = () => (clock ? clock.time() - offset / 1000 : 0)
  const seekLyric = (t: number) => clock?.seek(t + offset / 1000)
  const mult = () => 1 + Math.min(3, Math.floor(combo / 25))
  const fmtOffset = () => `${offset > 0 ? '+' : ''}${offset}ms`
  const focus = () => sinkEl?.focus({ preventScroll: true })
  const live = () => (shown === `t${p}` ? rows[p] : null)

  function build() {
    fold = settings.text === 'casual' ? foldCasual : foldExact
    rows = lyrics.lines.flatMap((l) => {
      const parts = l.words?.map((w) => ({ t: w.t, text: target(w.text, settings.text) })).filter((w) => w.text) ?? null
      const text = parts && parts.length > 1 ? parts.map((w) => w.text).join(' ') : target(l.text, settings.text)
      if (!text) return []
      const marks: Mark[] = []
      if (lyrics.timed) {
        let sweep: number
        if (parts && parts.length > 1) {
          let at = 0
          for (const w of parts) marks.push({ at, t: w.t }), (at += w.text.length + 1)
          const tail = parts.at(-1)!
          sweep = Math.min(l.end, tail.t + Math.max(0.35, tail.text.length * 0.12))
        } else {
          marks.push({ at: 0, t: l.start })
          sweep = l.start + Math.min(Math.max(0.6, l.end - l.start - 0.15), Math.max(1.2, text.length * 0.16))
        }
        marks.push({ at: text.length, t: sweep })
      }
      return [{ start: l.start, end: l.end, marks, text, typed: '', ok: 0, errors: 0, status: 'idle' as Status, t0: 0, t1: 0, doneAt: 0 }]
    })
  }

  function reset() {
    build()
    p = score = combo = maxCombo = keys = hits = 0
    lives = LIVES
    started = paused = waiting = finished = false
    shown = ''
    result = null
    clearTimeout(finishTimer)
    finishTimer = 0
    if (sinkEl) sinkEl.value = ''
    display(lyricNow())
  }

  function stats() {
    let chars = 0
    let total = 0
    let ms = 0
    let done = 0
    for (const r of rows) {
      chars += r.ok
      total += r.text.length
      if (r.t0) ms += r.t1 - r.t0 + 250
      if (r.status === 'done') done++
    }
    return { chars, total, done, wpm: ms > 1500 ? Math.round(chars / 5 / (ms / 60000)) : 0, acc: keys ? hits / keys : 1 }
  }

  function judge(text: string, tier: Tier) {
    if (!judgeEl) return
    judgeEl.textContent = text
    judgeEl.dataset.kind = tier
    judgeEl.getAnimations().forEach((a) => a.cancel())
    animate(
      judgeEl,
      {
        opacity: [0, 1, 1, 0],
        transform: ['translateY(6px) scale(0.95)', 'translateY(0px) scale(1)', 'translateY(0px) scale(1)', 'translateY(-8px) scale(1)'],
      },
      { duration: reduced.matches ? 0.6 : 0.9, times: [0, 0.15, 0.7, 1], ease },
    )
  }

  function display(now: number) {
    const r = rows[p]
    const prev = rows[p - 1]
    let next: string
    if (!lyrics.timed) next = r ? `t${p}` : 'b'
    else if (r && now >= r.start - EARLY) next = `t${p}`
    else if (prev?.status === 'done' && now < prev.doneAt + 1.2) next = `d${p - 1}`
    else next = `b${p}`
    const changed = next !== shown
    const fresh = changed && !(shown[0] === 't' && next[0] === 'd' && shown.slice(1) === next.slice(1))
    if (changed) {
      shown = next
      if (next[0] === 't' && sinkEl) sinkEl.value = rows[p].typed
    }
    const cur = next[0] === 'b' ? null : rows[+next.slice(1)]
    sung = cur && lyrics.timed ? sungChars(cur, now) : 0
    late = !!cur && lyrics.timed && cur.status === 'idle' && mode !== 'practice' && now >= cur.end - Math.min(1.2, Math.max(0.6, (cur.end - cur.start) * 0.15))
    countdown = next[0] === 'b' && r && lyrics.timed ? Math.max(0, Math.ceil(r.start - now)) : -1
    return fresh
  }

  function miss(r: Row, kind: Status = 'missed') {
    r.status = kind
    combo = 0
    judge(kind === 'skipped' ? 'Skipped' : 'Miss', 'miss')
    if (mode === 'survival' && --lives <= 0) finish(true)
  }

  function complete(r: Row) {
    r.status = 'done'
    r.doneAt = lyricNow()
    const tier = r.errors === 0 ? (['Perfect', 300, 'perfect'] as const) : r.errors <= 2 ? (['Great', 150, 'great'] as const) : (['Good', 50, 'good'] as const)
    score += tier[1] * mult()
    judge(tier[0], tier[2])
    p++
    if (waiting) {
      waiting = false
      if (!paused) clock?.play()
    }
    if (p >= rows.length && !lyrics.timed) scheduleFinish()
  }

  function handleInput() {
    if (!sinkEl) return
    const r = live()
    if (!started || paused || finished || !r) {
      sinkEl.value = r?.typed ?? ''
      return
    }
    const v = sinkEl.value.slice(0, r.text.length)
    let i = 0
    while (i < v.length && i < r.typed.length && v[i] === r.typed[i]) i++
    for (let j = i; j < v.length; j++) {
      keys++
      if (same(v[j], r.text[j])) {
        hits++
        combo++
        if (combo > maxCombo) maxCombo = combo
        score += 10 * mult()
      } else {
        if (combo >= 20) judge('Combo lost', 'miss')
        r.errors++
        combo = 0
      }
    }
    if (v !== r.typed) {
      const t = performance.now()
      r.t0 ||= t
      r.t1 = t
    }
    r.typed = v
    if (sinkEl.value !== v) sinkEl.value = v
    let ok = 0
    for (let j = 0; j < v.length; j++) if (same(v[j], r.text[j])) ok++
    r.ok = ok
    if (ok === r.text.length) complete(r)
    draw()
  }

  function scheduleFinish() {
    if (!finishTimer && !finished) finishTimer = window.setTimeout(() => finish(), 1400)
  }

  function tick(now: number) {
    if (paused) return
    const r = rows[p]
    if (r && mode === 'practice') {
      if (!waiting && now >= r.end - 0.06) {
        waiting = true
        clock?.pause()
      }
    } else while (!finished && p < rows.length && now >= rows[p].end) miss(rows[p++])
    if (p >= rows.length) scheduleFinish()
  }

  let raf = 0
  let frame = 0
  const loop = () => {
    raf = requestAnimationFrame(loop)
    if (!clock) return
    const vt = clock.time()
    dur = clock.duration() || song.duration
    if (songBarEl && dur) songBarEl.style.transform = `scaleX(${Math.min(1, Math.max(0, vt / dur))})`
    pos = Math.max(0, Math.floor(vt))
    let fresh = false
    if (started && !finished) {
      const now = vt - offset / 1000
      if (lyrics.timed) tick(now)
      if (!finished) fresh = display(now)
    }
    if (++frame % 6 === 0 || fresh) {
      const st = stats()
      speed = `${st.wpm}|${Math.round(st.acc * 100)}`
    }
    const next = `${pos}|${dur | 0}|${shown}|${sung}|${late}|${countdown}|${waiting}|${p}|${lives}|${score}|${combo}|${speed}`
    if (next === sig) return
    sig = next
    draw()
    if (fresh) enter(curEl)
  }

  async function mountVideo(id: string) {
    const token = ++mountToken
    tried.add(id)
    videoId = id
    const resume = started && !finished ? clock?.time() ?? 0 : 0
    clock?.destroy()
    clock = null
    draw()
    if (!frameEl) return
    frameEl.replaceChildren(document.createElement('div'))
    try {
      const c = await youtubeClock(frameEl.firstElementChild as HTMLElement, id, { onEnded, onError: recover })
      if (token !== mountToken || !frameEl.isConnected) return c.destroy()
      clock = c
      offset = offsetsStore.get()[offsetKey()] ?? 0
      if (started && !finished) {
        c.seek(resume)
        if (!paused && !waiting) c.play()
      }
      draw()
    } catch (err) {
      if (token === mountToken) fail((err as Error).message)
    }
  }

  async function recover(msg: string, code: number) {
    if (RECOVERABLE.has(code) && tried.size < 6) {
      status = "This upload can't play here. Trying another one."
      draw()
      alternates ??= (await findVideos(song)).map((s) => s.videoId)
      const next = alternates.find((id) => !tried.has(id))
      if (next && frameEl?.isConnected) {
        await mountVideo(next)
        status = 'Playing another upload of this song. If the words drift, press [ or ].'
        return draw()
      }
    }
    fail(msg)
  }

  function fail(msg: string) {
    fatal = msg
    mountToken++
    clock?.destroy()
    clock = null
    frameEl?.replaceChildren()
    status = ''
    started = finished = true
    clearTimeout(finishTimer)
    panel = 'fatal'
    draw()
  }

  function onEnded() {
    if (started && !finished && lyrics.timed) finish()
  }

  function begin() {
    if (started || !clock || fatal) return
    mode = lyrics.timed ? settings.mode : 'flow'
    started = true
    panel = null
    clock.play()
    draw()
    focus()
  }

  function restart() {
    if (!clock || fatal) return
    reset()
    clock.pause()
    clock.seek(0)
    begin()
  }

  function togglePause(force?: boolean) {
    if (!started || finished || !clock) return
    paused = force ?? !paused
    panel = paused ? 'pause' : null
    if (paused) clock.pause()
    else if (!waiting) clock.play()
    draw()
    if (!paused) focus()
  }

  function skip() {
    const r = rows[p]
    if (!r || !clock) return
    if (!lyrics.timed) {
      miss(r, 'skipped')
      p++
      if (p >= rows.length) scheduleFinish()
      return draw()
    }
    if (live()) miss(rows[p++], 'skipped')
    if (finished) return
    const next = rows[p]
    if (next && next.start - LEAD_IN > lyricNow()) seekLyric(next.start - LEAD_IN)
    if (waiting) {
      waiting = false
      if (!paused) clock.play()
    }
    draw()
  }

  function nudge(ms: number) {
    offset += ms
    const all = offsetsStore.get()
    if (offset) all[offsetKey()] = offset
    else delete all[offsetKey()]
    offsetsStore.set(all)
    status = `Words ${offset === 0 ? 'in original sync' : `${Math.abs(offset)}ms ${offset > 0 ? 'later' : 'earlier'}`}. Saved for this track.`
    draw()
  }

  function finish(out = false) {
    if (finished) return
    finished = true
    waiting = false
    clearTimeout(finishTimer)
    for (let i = p; i < rows.length; i++) if (rows[i].status === 'idle') rows[i].status = 'missed'
    if (out) clock?.pause()
    const st = stats()
    const completion = st.total ? st.chars / st.total : 0
    const g = out ? 'D' : grade(completion, st.acc)
    const variant = `${lyrics.timed ? mode : 'free'}:${settings.text}`
    const bests = bestsStore.get()
    const prev = bests[key]?.[variant]
    const best = score > 0 && (!prev || score > prev.score)
    if (best) bestsStore.set({ ...bests, [key]: { ...bests[key], [variant]: { score, wpm: st.wpm, acc: Math.round(st.acc * 100), grade: g } } })
    const run = `${lyrics.timed ? label(MODES, mode) : 'Untimed'} · ${label(TEXTS, settings.text)}`
    const note = out
      ? `Out of lives in ${run}`
      : !prev
        ? score
          ? `First run in ${run}`
          : 'Type a few lines to set a score'
        : best
          ? `New best in ${run}, up from ${prev.score.toLocaleString()}`
          : `Your best in ${run} is ${prev.score.toLocaleString()}`
    result = { wpm: st.wpm, acc: st.acc, completion, grade: g, note, best }
    panel = 'results'
    draw()
    const items = overlayEl?.querySelectorAll('[data-reveal]')
    if (items?.length && !reduced.matches)
      animate(items, { opacity: [0, 1], transform: ['translateY(10px)', 'translateY(0px)'] }, { duration: 0.35, delay: (i: number) => i * 0.05, ease })
    overlayEl?.querySelector<HTMLButtonElement>('[data-again]')?.focus({ preventScroll: true })
  }

  if (!choiceCache.has(key)) {
    const pending = lyricsChoices(song, lyrics.id).catch(() => [] as LyricsChoice[])
    choiceCache.set(key, pending)
    pending.then((list) => (choiceCache.set(key, list), draw()))
  }

  function pickLyrics(id: number) {
    const list = choiceCache.get(key)
    const c = Array.isArray(list) ? list.find((x) => x.id === id) : null
    const next = c && toLyrics(c.record, song.duration, c.timed)
    if (!next) return
    lyrics = next
    offset = offsetsStore.get()[offsetKey()] ?? 0
    reset()
    draw()
  }

  const ghost = (r: Row | undefined, cls: string) =>
    html`<p class=${cx('min-h-[1.5em] font-mono', cls, (r?.status === 'missed' || r?.status === 'skipped') && 'line-through decoration-bad/50')}>${r?.text ?? ''}</p>`

  function chars(r: Row) {
    const open = r.status === 'idle'
    const out = []
    for (let j = 0; j < r.text.length; j++) {
      const k = r.typed[j]
      const ch = r.text[j]
      const passed = lyrics.timed && j < sung
      let c = 'relative rounded-[3px] transition-[color,background-color,box-shadow] duration-150 ease-out'
      if (!open) c += k !== undefined && same(k, ch) ? ' text-accent' : ' text-dim'
      else {
        if (passed) c += ' shadow-[inset_0_-3px_0_var(--accent)]'
        if (k === undefined) {
          c += late ? ' bg-bad/12 text-fg/80' : waiting ? ' bg-gold/15 text-fg/80' : passed ? ' bg-accent/12 text-fg/80' : ' text-dim'
          if (j === r.typed.length) c += ` ${CARET}`
        } else if (same(k, ch)) c += ' text-fg'
        else c += ch === ' ' ? ' bg-bad/25' : ' text-bad underline decoration-bad/70 decoration-wavy decoration-2 underline-offset-[6px]'
      }
      out.push(html`<span class=${c}>${ch}</span>`)
    }
    if (open && r.typed.length === r.text.length) out.push(html`<span class="relative ${CARET}"> </span>`)
    if (r.status === 'done') out.push(html`<span class="ml-3 inline-block align-[-0.06em] text-accent">${icon(Check, 'block size-[0.8em]')}</span>`)
    return out
  }

  function stage() {
    const brk = shown[0] === 'b' || !shown
    const i = brk ? p - 0.5 : +shown.slice(1)
    const cur = brk ? null : rows[i]
    const what = !rows[p] ? 'End' : p === 0 ? 'Intro' : 'Instrumental'
    return html`<div class="flex flex-1 flex-col justify-center gap-4 py-4 sm:gap-5 sm:py-6">
      ${ghost(rows[Math.ceil(i) - 1], 'text-sm text-dim sm:text-base')}
      <div class="relative">
        <span
          ${ref((el) => (judgeEl = el as HTMLElement))}
          aria-hidden="true"
          class="pointer-events-none absolute right-0 bottom-[calc(100%+6px)] text-sm font-bold tracking-wider uppercase opacity-0 data-[kind=good]:text-fg data-[kind=great]:text-accent data-[kind=miss]:text-bad data-[kind=perfect]:text-gold"
        ></span>
        <p
          ${ref((el) => (curEl = el as HTMLElement))}
          class="min-h-[1.45em] font-mono text-[clamp(1.375rem,4.4vw,2.5rem)] leading-[1.45] whitespace-pre-wrap [overflow-wrap:anywhere]"
        >${cur
            ? chars(cur)
            : html`<span class="inline-flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-muted"
                >${icon(Music, 'size-[0.85em]')} ${what}${countdown > 0
                  ? html`<span class="font-mono text-fg tabular-nums">${countdown > 99 ? fmtTime(countdown) : countdown}</span>`
                  : nothing}${countdown > 4 && started
                  ? html`<span class="inline-flex items-center gap-1.5 text-sm"><kbd class="kbd">Tab</kbd> skip</span>`
                  : nothing}</span
              >`}</p>
      </div>
      ${ghost(rows[Math.floor(i) + 1], 'text-lg text-muted sm:text-xl')} ${ghost(rows[Math.floor(i) + 2], 'text-base text-dim sm:text-lg')}
    </div>`
  }

  function hud() {
    const st = stats()
    const item = (value: unknown, sub: unknown) =>
      html`<span class="flex flex-col leading-tight"><b class="text-xl font-semibold tabular-nums">${value}</b><small class="text-[0.8125rem] text-muted">${sub}</small></span>`
    const showLives = started ? mode === 'survival' : settings.mode === 'survival' && lyrics.timed
    return html`<div class="flex flex-wrap items-end gap-x-6 gap-y-2 sm:gap-x-7">
      <span class="flex min-w-[4.5ch] flex-col leading-tight"
        ><b class="text-[1.75rem] font-semibold tracking-tight tabular-nums">${score.toLocaleString()}</b><small class="text-[0.8125rem] text-muted">score</small></span
      >
      ${item(combo, html`combo <em class="font-semibold text-accent not-italic">×${mult()}</em>`)} ${item(st.wpm, 'wpm')} ${item(Math.round(st.acc * 100), 'accuracy')}
      ${item(st.done, `of ${rows.length} lines`)}
      ${showLives
        ? html`<span class="flex items-center gap-1 self-center" aria-label="${lives} lives left"
            >${Array.from(
              { length: LIVES },
              (_, n) =>
                html`<span class=${cx('grid transition-[color,transform] duration-250', n < lives ? 'text-bad [&_svg]:fill-current' : 'scale-85 text-line-strong')}
                  >${icon(Heart, 'size-5')}</span
                >`,
            )}</span
          >`
        : nothing}
      ${lyrics.timed
        ? html`<span class="ml-auto flex flex-col text-right leading-tight"
            ><b class="font-medium text-muted tabular-nums">${fmtOffset()}</b><small class="text-[0.8125rem] text-muted">sync</small></span
          >`
        : nothing}
    </div>`
  }

  const title = (main: unknown, sub: unknown) =>
    html`<p class="flex max-w-[36em] flex-col"><strong class="text-[1.375rem] font-semibold tracking-tight">${main}</strong><span class="text-muted">${sub}</span></p>`

  function setupPanel() {
    const choices = choiceCache.get(key)
    return html`<div class="flex w-full max-w-[420px] flex-col gap-4 text-left">
      <div class="flex items-center gap-4">
        ${cover(song, 'size-[84px] rounded-xl shadow-card')}
        <div class="flex min-w-0 flex-col gap-2">
          <p class="flex min-w-0 flex-col">
            <strong class="truncate text-[1.375rem] font-semibold tracking-tight">${song.title}</strong><span class="truncate text-muted">${song.artist}</span>
          </p>
          <span class="inline-flex w-fit items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-[0.8125rem] font-semibold text-accent"
            >${lyrics.timed ? html`${icon(Clock3, 'size-3.5')} Synced · ${rows.length} lines` : html`${icon(Keyboard, 'size-3.5')} Untimed · type at your own pace`}</span
          >
        </div>
      </div>
      ${lyrics.timed
        ? html`<div class="flex flex-col gap-1.5">
            <span class="text-[0.8125rem] font-semibold text-muted">Mode</span>
            ${segmented('mode', 'Mode', MODES, settings.mode, (v) => ((settings.mode = v), saveSettings(), draw()))}
            <small class="min-h-[1.25em] text-[0.8125rem] text-muted">${MODE_HINT[settings.mode]}</small>
          </div>`
        : nothing}
      <div class="flex flex-col gap-1.5">
        <span class="text-[0.8125rem] font-semibold text-muted">Text</span>
        ${segmented('text', 'Text', TEXTS, settings.text, (v) => ((settings.text = v), saveSettings(), reset(), draw()))}
        <small class="min-h-[1.25em] text-[0.8125rem] text-muted">${TEXT_HINT[settings.text]}</small>
      </div>
      ${!Array.isArray(choices)
        ? html`<small class="inline-flex items-center gap-2 text-[0.8125rem] text-muted">${spinner('size-3.5')} Looking for other lyrics versions</small>`
        : choices.length > 1
          ? html`<ts-select
              .label=${'Lyrics version'}
              .options=${choices.map((c) => ({ value: c.id, label: c.label, hint: c.hint }))}
              .value=${lyrics.id}
              @pick=${(e: CustomEvent<number>) => pickLyrics(e.detail)}
            ></ts-select>`
          : nothing}
      <div class="mt-1 flex flex-col items-center gap-2">
        <button class="${btn.base} ${btn.primary} min-h-13 w-full max-w-[260px] text-[1.0625rem]" ?disabled=${!clock} @click=${begin}>
          ${clock ? html`${icon(Play)} Start` : html`${spinner('size-[1.125rem]')} Loading track`}
        </button>
        <p class="min-h-[1.5em] text-sm text-muted">${clock ? html`or press <kbd class="kbd">Enter</kbd>` : ''}</p>
      </div>
    </div>`
  }

  function resultsPanel() {
    if (!result) return nothing
    const r = result
    const tone = r.grade === 'S' ? 'bg-gold/15 text-gold' : r.grade === 'A' ? 'bg-accent-soft text-accent' : r.grade === 'D' ? 'bg-raise text-bad' : 'bg-raise text-fg'
    const stat = (dt: string, dd: unknown) =>
      html`<div data-reveal class="border-t border-line py-3">
        <dt class="text-[0.8125rem] text-muted">${dt}</dt>
        <dd class="mt-0.5 text-[1.375rem] font-semibold tabular-nums">${dd}</dd>
      </div>`
    const small = (s: unknown) => html`<small class="text-sm font-medium text-muted">${s}</small>`
    return html`<div data-reveal class="flex items-center gap-5 text-left">
        <span class=${cx('grid size-20 shrink-0 place-items-center rounded-3xl text-5xl leading-none font-bold sm:size-24 sm:text-[3.5rem]', tone)}>${r.grade}</span>
        <div>
          <p class="text-[2.25rem] leading-none font-semibold tracking-tight tabular-nums sm:text-[2.5rem]">
            ${score.toLocaleString()}<span class="ml-2 text-base font-medium tracking-normal text-muted">points</span>
          </p>
          <p class=${cx('mt-1.5 text-sm', r.best ? 'text-accent' : 'text-muted')}>${r.note}</p>
        </div>
      </div>
      <dl class="my-1 grid w-full max-w-[480px] grid-cols-2 gap-x-7 text-left sm:grid-cols-3">
        ${stat('Speed', html`${r.wpm}${small(' wpm')}`)} ${stat('Accuracy', `${Math.round(r.acc * 100)}%`)} ${stat('Lyrics typed', `${Math.round(r.completion * 100)}%`)}
        ${stat('Perfect lines', html`${rows.filter((x) => x.status === 'done' && !x.errors).length}${small(`/${rows.length}`)}`)} ${stat('Best combo', maxCombo)}
        ${stat('Missed lines', rows.filter((x) => x.status === 'missed' || x.status === 'skipped').length)}
      </dl>
      <div data-reveal class="flex flex-wrap justify-center gap-2.5">
        <button data-again class="${btn.base} ${btn.primary}" @click=${restart}>${icon(RotateCcw)} Play again</button>
        <button class="${btn.base} ${btn.ghost}" @click=${() => routes.home()}>${icon(Search)} Another song</button>
      </div>
      <p data-reveal class="text-sm text-muted"><kbd class="kbd">Enter</kbd> to play again</p>`
  }

  function panelView() {
    if (panel === 'setup') return setupPanel()
    if (panel === 'results') return resultsPanel()
    if (panel === 'pause')
      return html`${title('Paused', `${fmtTime(pos)} · ${score.toLocaleString()} points`)}
        <div class="flex flex-wrap justify-center gap-2.5">
          <button class="${btn.base} ${btn.primary}" @click=${() => togglePause(false)}>${icon(Play)} Resume</button>
          <button class="${btn.base} ${btn.ghost}" @click=${restart}>${icon(RotateCcw)} Restart</button>
        </div>
        <p class="text-sm text-muted"><kbd class="kbd">Esc</kbd> to resume</p>`
    if (panel === 'fatal')
      return html`${icon(CircleAlert, 'size-8 text-bad')} ${title("This song can't play here", fatal)}
        <button class="${btn.base} ${btn.primary}" @click=${() => routes.home()}>${icon(Search)} Pick another song</button>`
    return nothing
  }

  const view = () => html`${header(true)}
    <main
      class="mx-auto grid w-full max-w-[1120px] flex-1 content-start gap-5 px-[clamp(16px,5vw,64px)] pt-1 pb-10 lg:grid-cols-[minmax(260px,340px)_1fr] lg:items-start lg:gap-14"
    >
      <aside class="grid grid-cols-[128px_1fr] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[176px_1fr] lg:sticky lg:top-4 lg:flex lg:flex-col lg:items-stretch lg:gap-2.5">
        <div class="relative row-span-2 aspect-video overflow-hidden rounded-xl bg-black text-[#a3a398]">
          <div ${ref((el) => (frameEl = el as HTMLElement))} class="absolute inset-0 [&_iframe]:pointer-events-none [&>*]:size-full"></div>
          ${!clock
            ? html`<span class="absolute inset-0 grid place-items-center">${fatal ? icon(CircleAlert, 'size-7 text-bad') : spinner('size-5')}</span>`
            : nothing}
        </div>
        <div class="flex min-w-0 items-center gap-2.5 lg:mt-0.5">
          <span class="max-lg:hidden">${cover(song, 'size-10 rounded-md')}</span>
          <span class="flex min-w-0 flex-col leading-snug"
            ><strong class="truncate font-semibold">${song.title}</strong><span class="truncate text-muted">${song.artist}</span></span
          >
        </div>
        <div class="flex flex-col gap-1">
          <div class="h-[3px] overflow-hidden rounded-full bg-line">
            <i ${ref((el) => (songBarEl = el as HTMLElement))} class="block h-full origin-left bg-muted" style="transform:scaleX(0)"></i>
          </div>
          <p class="flex justify-between text-[0.8125rem] text-muted tabular-nums"><span>${fmtTime(pos)}</span><span>${dur ? fmtTime(dur) : ''}</span></p>
        </div>
        ${status ? html`<p role="status" class="col-span-2 text-sm text-muted">${status}</p>` : nothing}
      </aside>
      <section
        class="relative flex min-h-[max(56svh,480px)] flex-col gap-4 lg:min-h-[max(64svh,560px)]"
        @click=${(e: Event) => started && !finished && !paused && !(e.target as HTMLElement).closest('[data-overlay]') && focus()}
      >
        ${hud()} ${stage()}
        <p class="hidden flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted pointer-fine:flex">
          ${icon(Keyboard)}<span class="inline-flex items-center gap-1.5"><kbd class="kbd">Esc</kbd> pause</span
          ><span class="inline-flex items-center gap-1.5"><kbd class="kbd">Tab</kbd> skip</span>${lyrics.timed
            ? html`<span class="inline-flex items-center gap-1"><kbd class="kbd">[</kbd><kbd class="kbd">]</kbd> sync</span>`
            : nothing}<span class="inline-flex items-center gap-1"><kbd class="kbd">Ctrl</kbd><kbd class="kbd">Enter</kbd> restart</span>
        </p>
        <p class="text-sm text-muted pointer-fine:hidden">${started && !finished ? 'Tap the lyrics to bring up the keyboard.' : ''}</p>
        <div
          data-overlay
          ${ref((el) => (overlayEl = el as HTMLElement))}
          ?hidden=${!panel}
          class="absolute -inset-2 z-10 flex flex-col items-center justify-[safe_center] gap-3 overflow-y-auto rounded-2xl bg-scrim p-5 text-center backdrop-blur-md sm:p-6"
        >
          ${panelView()}
        </div>
      </section>
      <input
        ${ref((el) => (sinkEl = el as HTMLInputElement))}
        class="pointer-events-none fixed bottom-0 left-0 size-px border-0 p-0 opacity-0"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        enterkeyhint="next"
        aria-label="Type the current line"
        @input=${(e: InputEvent) => !e.isComposing && handleInput()}
        @compositionend=${handleInput}
      />
    </main>`

  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('ts-select')) return
    const onSink = t === sinkEl
    const k = e.key
    if (k === 'Enter' && (e.ctrlKey || e.metaKey)) return e.preventDefault(), started && restart()
    if (k === 'Escape') return started && !finished && (e.preventDefault(), togglePause())
    if (k === '[' || k === ']') return lyrics.timed && clock && (e.preventDefault(), nudge(k === ']' ? 50 : -50))
    if (k === 'Enter' && !onSink && t.closest('button, a, input:not([type=radio])')) return
    if (k === 'Enter') {
      e.preventDefault()
      if (!started) begin()
      else if (finished) restart()
      else if (paused) togglePause(false)
      return
    }
    if (k === 'Tab' && started && !finished && !paused) return e.preventDefault(), skip()
    if (started && !finished && !paused && !onSink && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) focus()
  }
  const onVisibility = () => document.hidden && started && !finished && !paused && togglePause(true)

  reset()
  mount(view, () => {
    cancelAnimationFrame(raf)
    clearTimeout(finishTimer)
    mountToken++
    window.removeEventListener('keydown', onKey)
    document.removeEventListener('visibilitychange', onVisibility)
    clock?.destroy()
  })
  window.addEventListener('keydown', onKey)
  document.addEventListener('visibilitychange', onVisibility)
  mountVideo(song.videoId)
  raf = requestAnimationFrame(loop)
}
