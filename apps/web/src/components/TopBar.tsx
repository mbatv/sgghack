import { Link, NavLink } from 'react-router-dom'
import { Moon, Square, Sun, TreePine } from 'lucide-react'
import { useTheme } from '../theme/ThemeProvider'
import { useCredits } from '../credits'
import { useCopy } from '../copy'
import './TopBar.css'

export function TopBar({ onBuy }: { onBuy: () => void }) {
  const { skin, theme, toggleSkin, toggleTheme } = useTheme()
  const { credits } = useCredits()
  const copy = useCopy()

  return (
    <header className="topbar wrap">
      <Link to="/" className="wordmark display" aria-label={`${copy.brand}, home`}>
        {copy.brand}
      </Link>
      <div className="topbar-right">
        <NavLink to="/watch" className="topbar-link">
          Watchlist
        </NavLink>
        <NavLink to="/live" className="topbar-link">
          Live mode
        </NavLink>
        <span className="credits num" aria-live="polite">
          {credits === null ? '…' : credits} {credits === 1 ? 'report' : 'reports'} left
        </span>
        <button className="btn btn-small" onClick={onBuy}>
          Buy reports
        </button>
        <div className="toggles">
          <button
            className="toggle"
            onClick={toggleSkin}
            aria-label={skin === 'xmas' ? 'Switch to plain skin' : 'Switch to Christmas skin'}
            title={skin === 'xmas' ? 'Plain skin' : 'Christmas skin'}
          >
            {skin === 'xmas' ? <Square size={18} /> : <TreePine size={18} />}
          </button>
          <button
            className="toggle"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Light' : 'Dark'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </div>
    </header>
  )
}
