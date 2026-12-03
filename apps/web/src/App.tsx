import { useCallback, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider, useTheme } from './theme/ThemeProvider'
import { CreditsProvider } from './credits'
import { Snowfall } from './theme/Snowfall'
import { Aurora } from './theme/Aurora'
import { TopBar } from './components/TopBar'
import { Home } from './pages/Home'
import { Scan } from './pages/Scan'
import { Success } from './pages/Success'
import { Live } from './pages/Live'
import { PricingModal } from './components/PricingModal'
import { ListPage } from './watch/pages/ListPage'
import { Changes } from './watch/pages/Changes'
import { CompanyPage } from './watch/pages/CompanyPage'
import { ReceiptPage } from './watch/pages/ReceiptPage'
import { AddCompany } from './watch/pages/AddCompany'
import { DemoShop } from './watch/pages/DemoShop'
import { Christmas } from './pages/Christmas'

function Shell() {
  const { skin, theme, festive } = useTheme()
  const [pricing, setPricing] = useState<{ open: boolean; reason?: string }>({ open: false })
  const closePricing = useCallback(() => setPricing({ open: false }), [])

  return (
    <>
      {skin === 'xmas' && theme === 'dark' && !festive && <Aurora />}
      {skin === 'xmas' && (festive ? <Snowfall key="festive" density={200} scale={1.6} /> : <Snowfall key={theme} />)}
      <TopBar />
      <Routes>
        <Route path="/" element={<ListPage />} />
        <Route path="/changes" element={<Changes />} />
        <Route path="/company/:id" element={<CompanyPage />} />
        <Route path="/receipt/:id" element={<ReceiptPage />} />
        <Route path="/add" element={<AddCompany />} />
        <Route path="/shop" element={<DemoShop />} />
        <Route path="/christmas" element={<Christmas />} />
        {/* Earlier deck-diligence product, kept reachable */}
        <Route path="/deck" element={<Home onNeedCredits={() => setPricing({ open: true, reason: 'You’re out of reports. Pick a pack to run this one.' })} />} />
        <Route path="/scan/:id" element={<Scan />} />
        <Route path="/success" element={<Success />} />
        <Route
          path="/live"
          element={<Live onNeedCredits={() => setPricing({ open: true, reason: 'Live mode needs a live meeting pass.' })} />}
        />
      </Routes>
      <PricingModal open={pricing.open} reason={pricing.reason} onClose={closePricing} />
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
