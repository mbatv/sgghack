import { useCallback, useState } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { ThemeProvider, useTheme } from './theme/ThemeProvider'
import { CreditsProvider } from './credits'
import { Snowfall } from './theme/Snowfall'
import { Aurora } from './theme/Aurora'
import { StringLights } from './theme/ChristmasDecor'
import { TopBar } from './components/TopBar'
import { Home } from './pages/Home'
import { Scan } from './pages/Scan'
import { WebsiteCheck } from './pages/WebsiteCheck'
import { Success } from './pages/Success'
import { Live } from './pages/Live'
import { PricingModal } from './components/PricingModal'
import { WatchPage } from './watch/pages/WatchPage'
import { WatchCompany } from './watch/pages/WatchCompany'
import { ReceiptPage } from './watch/pages/ReceiptPage'
import { DemoShop } from './watch/pages/DemoShop'

function Shell() {
  const { skin, theme } = useTheme()
  const [pricing, setPricing] = useState<{ open: boolean; reason?: string }>({ open: false })
  const closePricing = useCallback(() => setPricing({ open: false }), [])

  return (
    <>
      {skin === 'xmas' && theme === 'dark' && <Aurora />}
      {skin === 'xmas' && <Snowfall key={theme} />}
      <TopBar onBuy={() => setPricing({ open: true })} />
      {skin === 'xmas' && <StringLights />}
      <Routes>
        <Route path="/" element={<Home onNeedCredits={() => setPricing({ open: true, reason: 'You’re out of reports. Pick a pack to run this one.' })} />} />
        <Route path="/scan/:id" element={<Scan />} />
        <Route path="/website-check/:id" element={<WebsiteCheck />} />
        <Route path="/success" element={<Success />} />
        <Route path="/watch" element={<WatchPage />} />
        <Route path="/watch/:id" element={<WatchCompany />} />
        <Route path="/receipt/:id" element={<ReceiptPage />} />
        <Route path="/shop" element={<DemoShop />} />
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
