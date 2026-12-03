import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type Skin = 'xmas' | 'plain'
export type Theme = 'light' | 'dark'

interface ThemeState {
  skin: Skin
  theme: Theme
  festive: boolean
  toggleSkin: () => void
  toggleTheme: () => void
  setFestive: (on: boolean) => void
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
  // The /christmas page: Christmas night at full volume while it's open, without touching the saved choice.
  const [festive, setFestive] = useState(false)

  useEffect(() => {
    root.dataset.skin = festive ? 'xmas' : skin
    root.dataset.theme = festive ? 'dark' : theme
    if (festive) root.dataset.festive = ''
    else delete root.dataset.festive
  }, [root, skin, theme, festive])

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

  return (
    <ThemeContext.Provider
      value={{
        skin: festive ? 'xmas' : skin,
        theme: festive ? 'dark' : theme,
        festive,
        toggleSkin,
        toggleTheme,
        setFestive,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeState {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme outside ThemeProvider')
  return ctx
}
