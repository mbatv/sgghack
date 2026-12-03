import { useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider, useTheme } from './theme/ThemeProvider'
import { CreditsProvider } from './credits'
import { Snowfall } from './theme/Snowfall'
import { Aurora } from './theme/Aurora'
import { TopBar } from './components/TopBar'
import { Home } from './pages/Home'

function Shell() {
  const { skin, theme } = useTheme()
  const [, setPricingOpen] = useState(false)

  return (
    <>
      {skin === 'xmas' && theme === 'dark' && <Aurora />}
      {skin === 'xmas' && <Snowfall key={theme} />}
      <TopBar onBuy={() => setPricingOpen(true)} />
      <Routes>
        <Route path="/" element={<Home onNeedCredits={() => setPricingOpen(true)} />} />
      </Routes>
    </>
  )
}

export default function App() {
  return (
    <ThemeProvider>
      <CreditsProvider>
        <BrowserRouter>
          <Shell />
        </BrowserRouter>
      </CreditsProvider>
    </ThemeProvider>
  )
}
