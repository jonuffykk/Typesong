import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import { html, nothing, render } from 'lit-html'
import { ChevronDown, createElement, type IconNode } from 'lucide'
import { animate } from 'motion/mini'

export const icon = (node: IconNode, cls = 'size-[1.125rem]') =>
  createElement(node, { class: `lucide shrink-0 ${cls}`, 'stroke-width': 1.75, 'aria-hidden': 'true' })

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ')

export const reduced = matchMedia('(prefers-reduced-motion: reduce)')
export const ease = [0.23, 1, 0.32, 1] as const
export const enter = (el: Element | null | undefined, y = 10, duration = 0.26) =>
  el && !reduced.matches && animate(el, { opacity: [0, 1], transform: [`translateY(${y}px)`, 'translateY(0)'] }, { duration, ease })

export const store = <T,>(key: string, fallback: T) => ({
  get(): T {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (v === null || typeof v !== typeof fallback) return fallback
      return Array.isArray(fallback) ? v : { ...fallback, ...v }
    } catch {
      return fallback
    }
  },
  set(v: T) {
    try {
      localStorage.setItem(key, JSON.stringify(v))
    } catch {}
  },
})

export const btn = {
  base: 'tap inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-[18px] font-semibold whitespace-nowrap disabled:cursor-progress disabled:opacity-60',
  primary: 'border-accent bg-accent text-accent-ink hover:brightness-110',
  ghost: 'border-line bg-surface hover:border-line-strong hover:bg-raise',
  icon: 'tap grid size-11 cursor-pointer place-items-center rounded-xl text-muted hover:bg-raise hover:text-fg',
}

export interface Option<T extends string | number> {
  value: T
  label: string
  hint?: string
}

export const segmented = <T extends string>(name: string, label: string, options: Option<T>[], value: T, onPick: (v: T) => void) => html`
  <div role="radiogroup" aria-label=${label} class="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-raise p-1">
    ${options.map(
      (o) => html`<label class="group relative cursor-pointer">
        <input
          type="radio"
          name=${name}
          .value=${o.value}
          .checked=${o.value === value}
          @change=${() => onPick(o.value)}
          class="peer absolute inset-0 m-0 cursor-pointer opacity-0"
        />
        <span
          class="grid h-9 place-items-center rounded-lg text-sm font-semibold text-muted transition-colors duration-150 group-hover:text-fg peer-checked:bg-surface peer-checked:text-fg peer-checked:shadow-card peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-accent"
          >${o.label}</span
        >
      </label>`,
    )}
  </div>
`

let uid = 0
export class Select<T extends string | number = string | number> extends HTMLElement {
  #options: Option<T>[] = []
  #value: T | undefined
  #label = ''
  #id = `sel${++uid}`
  #act = 0
  #stop: (() => void) | null = null

  set options(v: Option<T>[]) {
    this.#options = v
    this.draw()
  }
  set value(v: T) {
    this.#value = v
    this.draw()
  }
  set label(v: string) {
    this.#label = v
    this.draw()
  }

  get #sel() {
    return Math.max(0, this.#options.findIndex((o) => o.value === this.#value))
  }
  get #list() {
    return this.querySelector<HTMLUListElement>('[role=listbox]')!
  }
  get #btn() {
    return this.querySelector<HTMLButtonElement>('button')!
  }

  connectedCallback() {
    this.classList.add('flex', 'flex-col', 'gap-1.5')
    this.draw()
  }
  disconnectedCallback() {
    this.#stop?.()
    this.#stop = null
  }

  #text = (o: Option<T> | undefined) =>
    o
      ? html`<span class="flex min-w-0 flex-1 flex-col text-left leading-tight">
          <span class="truncate text-[0.9375rem] font-semibold">${o.label}</span>
          ${o.hint ? html`<small class="truncate text-[0.8125rem] text-muted">${o.hint}</small>` : nothing}
        </span>`
      : nothing

  draw() {
    if (!this.isConnected) return
    const id = this.#id
    render(
      html`<span id="${id}-l" class="text-[0.8125rem] font-semibold text-muted">${this.#label}</span>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded="false"
          aria-labelledby="${id}-l ${id}-b"
          id="${id}-b"
          popovertarget="${id}-x"
          @keydown=${this.#btnKey}
          class="tap flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-surface px-3 py-1.5 hover:border-line-strong aria-expanded:border-accent [&[aria-expanded=true]>svg]:rotate-180"
        >
          ${this.#text(this.#options[this.#sel])}${icon(ChevronDown, 'size-[1.125rem] text-muted transition-transform duration-250 ease-out')}
        </button>
        <ul
          id="${id}-x"
          popover
          role="listbox"
          tabindex="-1"
          aria-labelledby="${id}-l"
          @toggle=${this.#toggle}
          @keydown=${this.#listKey}
          @pointermove=${this.#hover}
          @click=${this.#click}
          class="fixed m-0 overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-1 text-fg shadow-pop outline-none"
        >
          ${this.#options.map(
            (o, i) =>
              html`<li
                role="option"
                id="${id}-${i}"
                data-i=${i}
                aria-selected=${i === this.#sel}
                class="relative flex min-h-11 cursor-pointer items-center rounded-xl py-2 pr-2.5 pl-8 data-active:bg-raise aria-selected:before:absolute aria-selected:before:top-1/2 aria-selected:before:left-3 aria-selected:before:size-2 aria-selected:before:-translate-y-1/2 aria-selected:before:rounded-full aria-selected:before:bg-accent"
              >
                ${this.#text(o)}
              </li>`,
          )}
        </ul>`,
      this,
    )
  }

  #focus(i: number) {
    const items = [...this.#list.children] as HTMLElement[]
    if (!items.length) return
    items[this.#act]?.removeAttribute('data-active')
    this.#act = (i + items.length) % items.length
    const li = items[this.#act]
    li.setAttribute('data-active', '')
    this.#list.setAttribute('aria-activedescendant', li.id)
    li.scrollIntoView({ block: 'nearest' })
  }

  #toggle = (e: Event) => {
    const open = (e as ToggleEvent).newState === 'open'
    this.#btn.setAttribute('aria-expanded', String(open))
    this.#stop?.()
    this.#stop = null
    if (!open) return
    const list = this.#list
    this.#stop = autoUpdate(this.#btn, list, () =>
      computePosition(this.#btn, list, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [
          offset(6),
          flip({ padding: 12 }),
          shift({ padding: 12 }),
          size({
            padding: 12,
            apply: ({ availableHeight, rects }) =>
              void Object.assign(list.style, { width: `${rects.reference.width}px`, maxHeight: `${Math.max(140, Math.min(300, availableHeight))}px` }),
          }),
        ],
      }).then(({ x, y, placement }) => {
        Object.assign(list.style, { left: `${x}px`, top: `${y}px` })
        list.dataset.side = placement.split('-')[0]
      }),
    )
    this.#focus(this.#sel)
    list.focus({ preventScroll: true })
    if (!reduced.matches) animate(list, { opacity: [0, 1], transform: ['scale(0.97)', 'scale(1)'] }, { duration: 0.16, ease })
  }

  #pick(i: number) {
    const o = this.#options[i]
    this.#list.hidePopover()
    this.#btn.focus({ preventScroll: true })
    if (!o || o.value === this.#value) return
    this.#value = o.value
    this.draw()
    this.dispatchEvent(new CustomEvent('pick', { detail: o.value, bubbles: true }))
  }

  #btnKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    this.#list.showPopover()
  }
  #listKey = (e: KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => this.#focus(this.#act + 1),
      ArrowUp: () => this.#focus(this.#act - 1),
      Home: () => this.#focus(0),
      End: () => this.#focus(this.#options.length - 1),
      Enter: () => this.#pick(this.#act),
      ' ': () => this.#pick(this.#act),
      Tab: () => this.#list.hidePopover(),
    }
    const run = keys[e.key]
    if (!run) return
    if (e.key !== 'Tab') e.preventDefault()
    e.stopPropagation()
    run()
  }
  #hover = (e: PointerEvent) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
    if (li && +li.dataset.i! !== this.#act) this.#focus(+li.dataset.i!)
  }
  #click = (e: MouseEvent) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
    if (li) this.#pick(+li.dataset.i!)
  }
}
customElements.define('ts-select', Select)

declare global {
  interface HTMLElementTagNameMap {
    'ts-select': Select
  }
}
