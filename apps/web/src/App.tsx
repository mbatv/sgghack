import { useEffect, useState } from 'react'

function App() {
  const [health, setHealth] = useState('checking…')

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setHealth(d.ok ? 'api ok' : 'api error'))
      .catch(() => setHealth('api unreachable'))
  }, [])

  return (
    <main style={{ fontFamily: 'system-ui', padding: 32 }}>
      <h1>sgghack</h1>
      <p>{health}</p>
    </main>
  )
}

export default App
