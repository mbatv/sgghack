import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type Skin = 'xmas' | 'plain'
export type Theme = 'light' | 'dark'

interface ThemeState {
  skin: Skin
  theme: Theme
  toggleSkin: () => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeState | null>(null)

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // storage blocked: the choice just won't persist
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // index.html already applied the saved values before paint; start from those.
  const root = document.documentElement
  const [skin, setSkin] = useState<Skin>(root.dataset.skin === 'plain' ? 'plain' : 'xmas')
  const [theme, setTheme] = useState<Theme>(root.dataset.theme === 'light' ? 'light' : 'dark')

  useEffect(() => {
    root.dataset.skin = skin
    root.dataset.theme = theme
  }, [root, skin, theme])

  const toggleSkin = useCallback(() => {
    setSkin((s) => {
      const next = s === 'xmas' ? 'plain' : 'xmas'
      save('nn.skin', next)
      return next
    })
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme((t) => {
      const next = t === 'dark' ? 'light' : 'dark'
      save('nn.theme', next)
      return next
    })
  }, [])

  return <ThemeContext.Provider value={{ skin, theme, toggleSkin, toggleTheme }}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme outside ThemeProvider')
  return ctx
}

// Copy that changes with the skin: festive in xmas, straight in plain.
export function useCopy() {
  const { skin } = useTheme()
  return skin === 'xmas' ? XMAS : PLAIN
}

const XMAS = {
  tagline: 'Checked twice.',
  nice: 'Nice',
  naughty: 'Naughty',
  check: 'Check twice',
  pending: 'Checking',
  scanning: 'Checking the list…',
}

const PLAIN = {
  tagline: 'Every claim, verified.',
  nice: 'Verified',
  naughty: 'Contradicted',
  check: 'Unverified',
  pending: 'Checking',
  scanning: 'Verifying claims…',
}
