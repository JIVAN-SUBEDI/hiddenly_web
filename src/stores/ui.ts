import { create } from 'zustand'

export type ThemeMode = 'light' | 'dark' | 'system'

interface Confirm {
  title: string
  text: string
  action: string
  resolve: (ok: boolean) => void
}

interface UiState {
  theme: ThemeMode
  toast: { text: string; id: number } | null
  confirm: Confirm | null
  viewer: { url: string; title: string; kind: 'image' | 'video'; caption?: string } | null
  setTheme(m: ThemeMode): void
  showToast(text: string): void
  ask(title: string, text: string, action: string): Promise<boolean>
  answer(ok: boolean): void
  view(v: UiState['viewer']): void
}

const media = window.matchMedia('(prefers-color-scheme: dark)')

function apply(m: ThemeMode) {
  const dark = m === 'dark' || (m === 'system' && media.matches)
  if (dark) document.documentElement.dataset.theme = 'dark'
  else delete document.documentElement.dataset.theme
}

function saved(): ThemeMode {
  try {
    const m = localStorage.getItem('hiddenly_theme')
    if (m === 'dark' || m === 'system') return m
  } catch {
    /* default */
  }
  return 'light'
}

let toastTimer = 0

export const useUi = create<UiState>((set, get) => ({
  theme: saved(),
  toast: null,
  confirm: null,
  viewer: null,
  setTheme(theme) {
    try {
      localStorage.setItem('hiddenly_theme', theme)
    } catch {
      /* lasts for this visit only */
    }
    apply(theme)
    set({ theme })
  },
  showToast(text) {
    window.clearTimeout(toastTimer)
    set({ toast: { text, id: Date.now() } })
    toastTimer = window.setTimeout(() => set({ toast: null }), 2800)
  },
  ask: (title, text, action) =>
    new Promise((resolve) => {
      get().confirm?.resolve(false)
      set({ confirm: { title, text, action, resolve } })
    }),
  answer(ok) {
    get().confirm?.resolve(ok)
    set({ confirm: null })
  },
  view: (viewer) => set({ viewer }),
}))

media.addEventListener('change', () => apply(useUi.getState().theme))

export const toast = (text: string) => useUi.getState().showToast(text)
export const ask = (title: string, text: string, action: string) => useUi.getState().ask(title, text, action)
