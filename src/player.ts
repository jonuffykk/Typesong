export interface Clock {
  time(): number
  playing(): boolean
  play(): void
  pause(): void
  seek(t: number): void
  destroy(): void
}

type YTPlayer = {
  playVideo(): void
  pauseVideo(): void
  seekTo(s: number, allow: boolean): void
  getCurrentTime(): number
  getPlayerState(): number
  getPlaybackRate(): number
  getDuration(): number
  destroy(): void
}

declare global {
  interface Window {
    YT: { Player: new (el: HTMLElement, opts: object) => YTPlayer }
    onYouTubeIframeAPIReady?: () => void
  }
}

let api: Promise<void> | null = null
const loadApi = () =>
  (api ??= new Promise<void>((resolve, reject) => {
    if (window.YT?.Player) return resolve()
    window.onYouTubeIframeAPIReady = () => resolve()
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => ((api = null), reject(new Error('The YouTube player could not load. Check your connection.')))
    document.head.append(s)
  }))

const EMBED_ERRORS: Record<number, string> = {
  2: 'That video ID is invalid.',
  5: 'This video cannot play in the browser player.',
  100: 'This video was removed or is private.',
  101: 'The owner blocked this video from playing on other sites.',
  150: 'The owner blocked this video from playing on other sites.',
  153: 'YouTube needs the page served over http(s). Run it with npm run dev.',
}
export const RECOVERABLE = new Set([5, 100, 101, 150])

export interface PlayerEvents {
  onEnded(): void
  onError(message: string, code: number): void
}

export async function youtubeClock(el: HTMLElement, videoId: string, ev: PlayerEvents): Promise<Clock & { duration(): number }> {
  await loadApi()
  const player = await new Promise<YTPlayer>((resolve) => {
    const p: YTPlayer = new window.YT.Player(el, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, controls: 0, disablekb: 1, iv_load_policy: 3, cc_load_policy: 0, fs: 0 },
      events: {
        onReady: () => resolve(p),
        onStateChange: (e: { data: number }) => e.data === 0 && ev.onEnded(),
        onError: (e: { data: number }) => ev.onError(EMBED_ERRORS[e.data] ?? `YouTube error ${e.data}.`, e.data),
      },
    })
  })

  let skew = 0
  let rate = 1
  let locked = false
  let raw = -1
  let out = 0
  let target: number | null = null
  let targetAt = 0
  const reset = (t: number) => ((locked = false), (raw = t), (out = t))

  return {
    time() {
      const now = performance.now() / 1000
      const t = player.getCurrentTime() || 0
      if (target !== null) {
        if (Math.abs(t - target) < 0.75 || now - targetAt > 3) target = null
        else return target
      }
      if (player.getPlayerState() !== 1) {
        reset(t)
        return t
      }
      const r = player.getPlaybackRate() || 1
      if (r !== rate) (rate = r), (locked = false)
      if (t !== raw) {
        raw = t
        const s = t - now * rate
        if (!locked || Math.abs(s - skew) > 0.25) (skew = s), (locked = true), (out = t)
        else skew = s > skew ? s : skew + (s - skew) * 0.04
      }
      if (!locked) return t
      out = Math.max(out, now * rate + skew)
      return out
    },
    playing: () => player.getPlayerState() === 1,
    play: () => player.playVideo(),
    pause: () => player.pauseVideo(),
    seek(t) {
      target = Math.max(0, t)
      targetAt = performance.now() / 1000
      player.seekTo(target, true)
      reset(target)
    },
    duration: () => player.getDuration() || 0,
    destroy: () => player.destroy(),
  }
}
