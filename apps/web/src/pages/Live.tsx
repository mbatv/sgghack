import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { ArrowRight, Mic, MicOff, Send } from 'lucide-react'
import QRCode from 'qrcode'
import { api, engineBase, isMock } from '../api/client'
import { useLive } from '../api/useLive'
import { useSpeech } from '../api/useSpeech'
import { useCopy } from '../copy'
import { useTheme } from '../theme/ThemeProvider'
import { ClaimRow } from '../components/ClaimRow'
import '../pages/Scan.css'
import './Live.css'

const EASE = [0.23, 1, 0.32, 1] as const
const GLASSES_URL = ((import.meta.env.VITE_GLASSES_URL as string | undefined) ?? 'https://elfred-glasses.vercel.app').replace(/\/$/, '')

// Founder lines that hit the demo company's checked claims: one contradicted, one verified, one unverified.
const SCRIPT = [
  'We have 40 enterprise customers across Europe.',
  'We raised a two million euro seed round led by Polar Ventures.',
  'And we just signed a pilot with DHL.',
]

// Mic level from a parallel getUserMedia stream, written straight to a CSS variable (no re-render per frame).
function useMicLevel(on: boolean, target: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!on) return
    let raf = 0
    let stream: MediaStream | null = null
    let ctx: AudioContext | null = null
    let stopped = false
    navigator.mediaDevices
      ?.getUserMedia({ audio: true })
      .then((s) => {
        if (stopped) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        stream = s
        ctx = new AudioContext()
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 512
        ctx.createMediaStreamSource(s).connect(analyser)
        const buf = new Uint8Array(analyser.fftSize)
        const tick = () => {
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += ((v - 128) / 128) ** 2
          const level = Math.min(1, Math.sqrt(sum / buf.length) * 4)
          target.current?.style.setProperty('--level', level.toFixed(3))
          raf = requestAnimationFrame(tick)
        }
        tick()
      })
      .catch(() => {
        // no level meter without permission; the pulse still shows state
      })
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      ctx?.close()
      target.current?.style.setProperty('--level', '0')
    }
  }, [on, target])
}

export function Live({ onNeedCredits }: { onNeedCredits: () => void }) {
  const copy = useCopy()
  const { skin } = useTheme()
  const [room, setRoom] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [line, setLine] = useState('')
  const [speak, setSpeak] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const live = useLive(room)
  const roomRef = useRef<string | null>(null)
  roomRef.current = room
  const meter = useRef<HTMLDivElement>(null)

  const ensureRoom = useCallback(async (): Promise<string | null> => {
    if (roomRef.current) return roomRef.current
    setStarting(true)
    try {
      const res = await api.startLive()
      if ('error' in res) {
        onNeedCredits()
        return null
      }
      setRoom(res.room)
      roomRef.current = res.room
      return res.room
    } catch {
      setSendError('Couldn’t start a live session. Try again.')
      return null
    } finally {
      setStarting(false)
    }
  }, [onNeedCredits])

  const send = useCallback(
    async (text: string) => {
      const t = text.trim()
      if (!t) return
      const r = await ensureRoom()
      if (!r) return
      try {
        setSendError(null)
        await api.sendTranscript(r, t)
      } catch {
        setSendError('A line didn’t reach Elfred. Check the connection.')
      }
    },
    [ensureRoom],
  )

  const speech = useSpeech(send)
  const listening = speech.state === 'listening'
  useMicLevel(listening, meter)

  const toggleMic = async () => {
    if (listening) {
      speech.stop()
      return
    }
    if (await ensureRoom()) speech.start()
  }

  const glassesParams = new URLSearchParams({ room: room ?? 'demo', skin })
  if (isMock) glassesParams.set('mock', '1')
  if (engineBase && !isMock) glassesParams.set('api', engineBase)
  const glassesUrl = `${GLASSES_URL}/?${glassesParams}`

  useEffect(() => {
    QRCode.toDataURL(glassesUrl, { margin: 1, width: 320, color: { dark: '#000000', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null))
  }, [glassesUrl])

  // Read each verdict aloud once; on a phone paired with Ray-Ban Meta this plays in the wearer's ear.
  const spoken = useRef(new Set<string>())
  useEffect(() => {
    if (!speak || !('speechSynthesis' in window)) return
    for (const { claim } of live.claims) {
      const key = `${claim.id}:${claim.status}` // a changed verdict is read again
      if (claim.status === 'pending' || spoken.current.has(key)) continue
      spoken.current.add(key)
      const u = new SpeechSynthesisUtterance(`${copy.status[claim.status]}. ${claim.reasoning ?? claim.text}`)
      u.rate = 1.05
      speechSynthesis.speak(u)
    }
  }, [live.claims, speak, copy])

  useEffect(() => {
    if (!speak) {
      // don't read out the backlog when it's switched on
      live.claims.forEach((c) => c.claim.status !== 'pending' && spoken.current.add(`${c.claim.id}:${c.claim.status}`))
      if ('speechSynthesis' in window) speechSynthesis.cancel()
    }
  }, [speak, live.claims])

  const submitLine = (e: FormEvent) => {
    e.preventDefault()
    send(line)
    setLine('')
  }

  const micNote = {
    idle: room ? 'Microphone off.' : 'Starts a live session and turns on the microphone.',
    listening: 'Listening to the room.',
    unsupported: 'Speech recognition needs Chrome on a laptop or Android. The lines below still work.',
    blocked: 'Microphone blocked. Allow it in the address bar, or use the lines below.',
  }[speech.state]

  return (
    <main className="live wrap">
      <header className="live-head">
        <h1 className="display">Live mode</h1>
        <p className="live-sub">
          Put a laptop on the table. Elfred listens to the pitch, checks each claim as it is made, and sends the
          verdict to your glasses.
        </p>
      </header>

      <div className="live-grid">
        <section className="live-controls" aria-label="Session">
          <div className={`mic-panel${listening ? ' is-on' : ''}`} ref={meter}>
            <button
              className="btn mic-btn"
              onClick={toggleMic}
              disabled={starting || speech.state === 'unsupported'}
              aria-pressed={listening}
            >
              <span className="mic-icon" aria-hidden="true">
                {listening ? <MicOff size={22} /> : <Mic size={22} />}
              </span>
              {listening ? 'Stop listening' : starting ? 'Starting…' : 'Start listening'}
            </button>
            <div className="mic-meter" aria-hidden="true">
              <span />
            </div>
            <p className={`mic-note${speech.state === 'blocked' || speech.state === 'unsupported' ? ' is-warn' : ''}`}>
              {micNote}
            </p>
          </div>

          <div className="glasses-panel">
            <div className="glasses-text">
              <h2 className="panel-title">On the glasses</h2>
              <p>
                Session <strong className="num">{room ?? 'not started'}</strong>
              </p>
              <p className="glasses-help">
                Scan with the Meta AI app (developer mode on) to add the lens view to Ray-Ban Display.
              </p>
              <a className="glasses-link" href={glassesUrl} target="_blank" rel="noreferrer">
                Open lens view <ArrowRight size={14} aria-hidden="true" />
              </a>
            </div>
            {qr && <img className="glasses-qr" src={qr} width={132} height={132} alt="QR code for the glasses lens view" />}
          </div>

          <label className="speak-toggle">
            <input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} />
            <span className="speak-switch" aria-hidden="true" />
            <span>
              Speak verdicts
              <small>Plays through paired Ray-Ban Meta, for glasses without a display.</small>
            </span>
          </label>

          <div className="script-panel">
            <h2 className="panel-title">Founder lines</h2>
            <p className="script-help">Send a prepared line as if it was just said in the room.</p>
            <div className="script-lines">
              {SCRIPT.map((s) => (
                <button key={s} className="script-line" onClick={() => send(s)}>
                  <span>“{s}”</span>
                  <Send size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
            <form className="type-line" onSubmit={submitLine}>
              <label className="visually-hidden" htmlFor="live-line">
                Type a line
              </label>
              <input
                id="live-line"
                type="text"
                placeholder="Type what the founder said"
                value={line}
                onChange={(e) => setLine(e.target.value)}
                autoComplete="off"
              />
              <button className="btn btn-quiet" type="submit" disabled={!line.trim()}>
                Send
              </button>
            </form>
            {sendError && <p className="field-hint is-error">{sendError}</p>}
          </div>
        </section>

        <section className="live-feed" aria-label="What Elfred heard and checked">
          <div className="transcript">
            <h2 className="panel-title">Transcript</h2>
            <ol className="transcript-lines" aria-live="polite">
              {live.transcript.map((t) => (
                <motion.li
                  key={t.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: EASE }}
                >
                  {t.text}
                </motion.li>
              ))}
              {speech.interim && <li className="transcript-interim">{speech.interim}</li>}
              {live.transcript.length === 0 && !speech.interim && (
                <li className="transcript-empty">Nothing heard yet.</li>
              )}
            </ol>
            {live.error && <p className="field-hint is-error">{live.error}</p>}
          </div>

          <div className="live-claims">
            <div className="live-claims-head">
              <h2 className="panel-title">Claims checked</h2>
              <span className="num live-count">
                {live.claims.filter((c) => c.claim.status !== 'pending').length} of {live.claims.length}
              </span>
            </div>
            {live.claims.length === 0 ? (
              <p className="rows-empty">Claims appear here as the founder makes them.</p>
            ) : (
              <ul className="rows">
                {live.claims.map(({ claim }) => (
                  <ClaimRow
                    key={claim.id}
                    claim={claim}
                    open={openId === claim.id}
                    onToggle={() => setOpenId((o) => (o === claim.id ? null : claim.id))}
                  />
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </main>
  )
}
