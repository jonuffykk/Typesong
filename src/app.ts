import { html, render, type TemplateResult } from 'lit-html'
import { ArrowLeft, Monitor, Moon, Music, Sun } from 'lucide'
import type { Song, TextMode } from './lyrics'
import { btn, icon, store } from './ui'

export type Theme = 'light' | 'dark' | 'system'
export type Mode = 'flow' | 'practice' | 'survival'
export interface Best {
  score: number
  wpm: number
  acc: number
  grade: string
}

const settingsStore = store('typesong:settings', { theme: 'system' as Theme, mode: 'flow' as Mode, text: 'casual' as TextMode })
export const bestsStore = store<Record<string, Record<string, Best>>>('typesong:bests:v2', {})
export const recentStore = store<Song[]>('typesong:recent', [])
export const offsetsStore = store<Record<string, number>>('typesong:offsets', {})
const raw = settingsStore.get()
export const settings = {
  theme: (['light', 'dark', 'system'] as const).includes(raw.theme) ? raw.theme : 'system',
  mode: (['flow', 'practice', 'survival'] as const).includes(raw.mode) ? raw.mode : 'flow',
  text: (['casual', 'exact'] as const).includes(raw.text) ? raw.text : 'casual',
}
export const saveSettings = () => settingsStore.set(settings)
export const songKey = (s: Song) => s.videoId

export function topBest(s: Song): Best | null {
  const all = Object.values(bestsStore.get()[songKey(s)] ?? {})
  return all.length ? all.reduce((a, b) => (b.score > a.score ? b : a)) : null
}

const media = matchMedia('(prefers-color-scheme: dark)')
const isDark = () => settings.theme === 'dark' || (settings.theme === 'system' && media.matches)
function applyTheme() {
  const dark = isDark()
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0e0f0c' : '#f6f5f0')
}
media.addEventListener('change', applyTheme)
applyTheme()

export const app = document.querySelector<HTMLElement>('#app')!

const coverError = (e: Event) => {
  const img = e.currentTarget as HTMLImageElement
  const next = img.dataset.fallback
  img.dataset.fallback = ''
  if (next) img.src = next
  else img.replaceWith(Object.assign(document.createElement('span'), { className: `${img.className} grid place-items-center text-dim` }))
}
export const cover = (s: Song, cls = 'size-12 rounded-md') =>
  s.thumb
    ? html`<img
        class="${cls} shrink-0 bg-raise object-cover"
        src=${s.thumb}
        data-fallback="https://i.ytimg.com/vi/${s.videoId}/mqdefault.jpg"
        alt=""
        referrerpolicy="no-referrer"
        decoding="async"
        @error=${coverError}
      />`
    : html`<span class="${cls} grid shrink-0 place-items-center bg-raise text-dim">${icon(Music)}</span>`

const THEMES = {
  light: { next: 'dark', label: 'Light', icon: Sun },
  dark: { next: 'system', label: 'Dark', icon: Moon },
  system: { next: 'light', label: 'System', icon: Monitor },
} as const

export const routes = { home: () => {} }

export const header = (back = false) => {
  const t = THEMES[settings.theme]
  return html`<header class="flex items-center gap-1 px-[clamp(16px,5vw,64px)] py-3.5">
    ${back ? html`<button class="${btn.icon} -ml-3" aria-label="Back to search" @click=${() => routes.home()}>${icon(ArrowLeft)}</button>` : ''}
    <a
      class="mr-auto py-1.5 text-lg font-semibold tracking-tight no-underline"
      href="#"
      @click=${(e: Event) => (e.preventDefault(), routes.home())}
      >type<span class="text-accent">song</span></a
    >
    <button
      class="${btn.icon} -mr-3"
      aria-label="Theme: ${t.label}. Switch to ${THEMES[t.next].label}"
      title="Theme: ${t.label}"
      @click=${() => {
        settings.theme = t.next
        saveSettings()
        applyTheme()
        draw()
      }}
    >
      ${icon(t.icon)}
    </button>
  </header>`
}

let current: () => TemplateResult = () => html``
let cleanup: (() => void) | null = null
export const draw = () => render(current(), app)
export function mount(tpl: () => TemplateResult, leave: (() => void) | null = null) {
  cleanup?.()
  cleanup = leave
  current = tpl
  draw()
  window.scrollTo(0, 0)
}
export const onLeave = (fn: () => void) => (cleanup = fn)
