import { useEffect, useRef } from 'react'

// Light snowfall on one canvas. Off under reduced motion; paused while the tab is hidden.
export function Snowfall({ density = 70, scale = 1 }: { density?: number; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let w = 0
    let h = 0
    const dpr = Math.min(devicePixelRatio || 1, 2)
    const resize = () => {
      w = canvas.clientWidth
      h = canvas.clientHeight
      canvas.width = w * dpr
      canvas.height = h * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const flakes = Array.from({ length: density }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: (0.8 + Math.random() * 2.2) * scale,
      vy: (0.25 + Math.random() * 0.7) * Math.sqrt(scale),
      drift: Math.random() * Math.PI * 2,
    }))

    let raf = 0
    // White flakes on night skies, pale ice-blue on the light ground so they don't read as dust.
    const color = document.documentElement.dataset.theme === 'light' ? '#a9c3da' : '#ffffff'
    const tick = () => {
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = color
      for (const f of flakes) {
        f.y += f.vy
        f.drift += 0.01
        f.x += Math.sin(f.drift) * 0.3
        if (f.y > h + 4) {
          f.y = -4
          f.x = Math.random() * w
        }
        ctx.globalAlpha = 0.25 + f.r / 6
        ctx.beginPath()
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2)
        ctx.fill()
      }
      raf = requestAnimationFrame(tick)
    }
    const onVisibility = () => {
      cancelAnimationFrame(raf)
      if (!document.hidden) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [density, scale])

  return <canvas ref={ref} className="snowfall" aria-hidden="true" />
}
