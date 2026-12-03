import { Link, NavLink } from 'react-router-dom'
import { Moon, Plus, Square, Sun, TreePine } from 'lucide-react'
import { useTheme } from '../theme/ThemeProvider'
import { useWatchMe } from '../watch/useWatchMe'
import './TopBar.css'

export function TopBar() {
  const { skin, theme, toggleSkin, toggleTheme } = useTheme()
  const { me } = useWatchMe()

  return (
    <header className="topbar wrap">
      <Link to="/" className="wordmark display" aria-label="The Naughty or Nice List, home">
        The Naughty or Nice List
      </Link>
      <nav className="topbar-tabs" aria-label="Main">
        <NavLink to="/" end className="topbar-tab">
          The List
        </NavLink>
        <NavLink to="/changes" className="topbar-tab">
          Changes
        </NavLink>
        <NavLink to="/christmas" className="topbar-tab topbar-tab-xmas">
          <TreePine size={14} aria-hidden="true" /> Christmas
        </NavLink>
      </nav>
      <div className="topbar-right">
        <span className="credits num" aria-live="polite">
          {me === null ? '…' : me.credits} {me?.credits === 1 ? 'receipt credit' : 'receipt credits'}
        </span>
        <Link to="/add" className="btn btn-small">
          <Plus size={16} aria-hidden="true" /> Add a company
        </Link>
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
