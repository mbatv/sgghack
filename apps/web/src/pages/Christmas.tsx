import { useEffect } from 'react'
import { useTheme } from '../theme/ThemeProvider'
import { CandyCanes, Forest, StringLights } from '../theme/Festive'
import { ListPage } from '../watch/pages/ListPage'

// /christmas: the same List, at full Christmas volume. Leaves the saved skin and theme alone.
export function Christmas() {
  const { setFestive } = useTheme()

  useEffect(() => {
    setFestive(true)
    window.scrollTo(0, 0)
    return () => setFestive(false)
  }, [setFestive])

  return (
    <div className="festive-page">
      <StringLights />
      <div className="festive-canes wrap">
        <CandyCanes />
      </div>
      <ListPage />
      <Forest />
      <footer className="festive-footer">
        <div className="festive-footer-body wrap">
          <p className="festive-footer-title">Merry checking.</p>
          <p className="festive-footer-meta">
            Snapshots by Keenable Time Machine. Receipts paid with CREEM. Made at Arctic Express, December 2026.
          </p>
        </div>
      </footer>
    </div>
  )
}
