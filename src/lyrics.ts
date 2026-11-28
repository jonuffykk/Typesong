import type { Song } from '../api/search'
export type { Song }

const LRCLIB = 'https://lrclib.net/api'
const HEADERS = { 'Lrclib-Client': 'typesong/1.1' }

export interface Word {
  t: number
  text: string
}

export interface Line {
  start: number
  end: number
  text: string
  words: Word[] | null
}

export interface Lyrics {
  id: number
  timed: boolean
  lines: Line[]
}

export interface LyricsChoice {
  id: number
  label: string
  hint: string
  timed: boolean
  record: LrclibRecord
}

export interface LrclibRecord {
  id: number
  trackName: string
  artistName: string
  albumName: string
  duration: number
  instrumental: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
}

async function api(q: string, kind: 'songs' | 'videos', signal?: AbortSignal): Promise<Song[]> {
  const res = await fetch(`/api/search?kind=${kind}&q=${encodeURIComponent(q)}`, { signal })
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) throw new Error('Search is unavailable right now. Try again in a moment.')
  return res.json()
}

export const searchSongs = (q: string, signal?: AbortSignal) => api(q, 'songs', signal)

export async function findVideos(song: Song): Promise<Song[]> {
  try {
    const list = await api(`${firstArtist(song.artist)} ${cleanTitle(song.title)}`, 'videos')
    return list.sort((a, b) => Math.abs(a.duration - song.duration) - Math.abs(b.duration - song.duration))
  } catch {
    return []
  }
}

async function lrclib<T>(path: string): Promise<T | null> {
  const res = await fetch(LRCLIB + path, { headers: HEADERS })
  if (res.status === 429) throw new Error(`Too many lyric lookups. Try again in ${res.headers.get('Retry-After') ?? 'a few'} seconds.`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`LRCLIB returned ${res.status}.`)
  return res.json()
}

export const cleanTitle = (t: string) =>
  t
    .replace(/\s*[([](feat|ft|with|prod|official|lyric|audio|video|visuali[sz]er|remaster|live|explicit)[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo).*$/i, '')
    .trim()
const firstArtist = (a: string) => a.split(/\s*(?:,|&| x | feat\.? | ft\.? )\s*/i)[0]
const closeTo = (song: Song) => (r: LrclibRecord) => !song.duration || Math.abs(r.duration - song.duration) <= 6
const query = (song: Song) => new URLSearchParams({ track_name: cleanTitle(song.title), artist_name: firstArtist(song.artist) })

async function searchRecords(song: Song): Promise<LrclibRecord[]> {
  const list = (await lrclib<LrclibRecord[]>(`/search?${query(song)}`)) ?? []
  return list.sort((a, b) => Math.abs(a.duration - song.duration) - Math.abs(b.duration - song.duration))
}

export async function findLyrics(song: Song): Promise<Lyrics | null> {
  const close = closeTo(song)
  const p = query(song)
  if (song.album) p.set('album_name', song.album)
  if (song.duration) p.set('duration', String(Math.round(song.duration)))
  let pick = await lrclib<LrclibRecord>(`/get?${p}`)
  if (!pick?.syncedLyrics || !close(pick)) {
    const list = (await searchRecords(song)).filter((r) => !r.instrumental)
    pick = list.find((r) => r.syncedLyrics && close(r)) ?? (pick?.syncedLyrics || pick?.plainLyrics ? pick : null) ?? list.find((r) => r.plainLyrics) ?? null
  }
  return pick ? toLyrics(pick, song.duration, close(pick)) : null
}

const STAMP = /\[(\d+):(\d+)(?:[.:](\d+))?\]/g
const WORD = /<\d+:\d+(?:[.:]\d+)?>/g
const TAG = /^\[[a-z]+:.*\]$/i
const bodyOf = (r: LrclibRecord) => (r.syncedLyrics ?? r.plainLyrics ?? '').replace(STAMP, '').replace(WORD, '')

export async function lyricsChoices(song: Song, current: number): Promise<LyricsChoice[]> {
  const close = closeTo(song)
  const list = (await searchRecords(song)).filter((r) => !r.instrumental && (r.syncedLyrics || r.plainLyrics))
  if (!list.some((r) => r.id === current)) {
    const rec = await lrclib<LrclibRecord>(`/get/${current}`)
    if (rec) list.unshift(rec)
  }
  const rank = (r: LrclibRecord) => (r.id === current ? -1 : r.syncedLyrics ? (close(r) ? 0 : 1) : 2)
  const seen = new Set<string>()
  return list
    .sort((a, b) => rank(a) - rank(b))
    .filter((r) => {
      const key = `${!!r.syncedLyrics}|${Math.round(r.duration / 4)}|${bodyOf(r).replace(/\s+/g, ' ').trim().toLowerCase()}`
      return !seen.has(key) && !!seen.add(key)
    })
    .slice(0, 10)
    .map((r) => {
      const count = bodyOf(r).split('\n').filter((l) => l.trim() && !TAG.test(l.trim())).length
      const album = r.albumName && !/^(null|<unknown>)$/i.test(r.albumName) ? r.albumName : r.artistName
      return {
        id: r.id,
        record: r,
        timed: !!r.syncedLyrics && close(r),
        label: album,
        hint: `${fmtTime(r.duration)} · ${r.syncedLyrics && close(r) ? 'synced' : 'untimed'} · ${count} lines`,
      }
    })
}

export function toLyrics(r: LrclibRecord, duration: number, useTiming = true): Lyrics | null {
  if (r.syncedLyrics && useTiming) {
    const lines = parseLrc(r.syncedLyrics, duration || r.duration)
    if (lines.some((l) => l.text)) return { id: r.id, timed: true, lines }
  }
  const lines = bodyOf(r)
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t && !TAG.test(t))
    .map((text) => ({ start: NaN, end: NaN, text, words: null }))
  return lines.length ? { id: r.id, timed: false, lines } : null
}

const span = (text: string) => Math.max(8, text.length * 0.35 + 3)

const WORD_AT = /<(\d+):(\d+)(?:[.:](\d+))?>/g
const secs = (m: string, s: string, f?: string) => +m * 60 + +s + (f ? +f / 10 ** f.length : 0)

function words(body: string, start: number, shift: number): Word[] | null {
  if (!WORD_AT.test(body)) return null
  WORD_AT.lastIndex = 0
  const out: Word[] = []
  let t = start
  let last = 0
  for (const m of body.matchAll(WORD_AT)) {
    const text = body.slice(last, m.index).replace(/\s+/g, ' ')
    if (text.trim()) out.push({ t, text })
    t = Math.max(0, secs(m[1], m[2], m[3]) - shift)
    last = m.index + m[0].length
  }
  const tail = body.slice(last).replace(/\s+/g, ' ')
  if (tail.trim()) out.push({ t, text: tail })
  return out.length > 1 ? out : null
}

export function parseLrc(lrc: string, duration: number): Line[] {
  const shift = (+(lrc.match(/^\[offset:\s*([+-]?\d+)\s*\]/im)?.[1] ?? 0) || 0) / 1000
  const rows: Omit<Line, 'end'>[] = []
  for (const raw of lrc.split(/\r?\n/)) {
    const body = raw.replace(STAMP, '')
    const text = body.replace(WORD, '').replace(/\s+/g, ' ').trim()
    for (const m of raw.matchAll(STAMP)) {
      const start = Math.max(0, secs(m[1], m[2], m[3]) - shift)
      rows.push({ start, text, words: text ? words(body, start, shift) : null })
    }
  }
  rows.sort((a, b) => a.start - b.start)
  return rows.map((r, i) => {
    const next = rows[i + 1]?.start ?? Math.max(duration, r.start + span(r.text))
    return { ...r, end: r.text ? Math.min(next, r.start + span(r.text)) : next }
  })
}

export type TextMode = 'casual' | 'exact'

export function target(text: string, mode: TextMode): string {
  if (mode === 'exact') return text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/[‘’`´]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...').replace(/\s+/g, ' ').trim()
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['‘’`´]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
