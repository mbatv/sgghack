import { useCallback, useEffect, useRef, useState } from 'react'

// Minimal typing for the Web Speech API (Chrome ships it as webkitSpeechRecognition).
interface SpeechResult {
  isFinal: boolean
  0: { transcript: string }
}
interface SpeechEvent {
  resultIndex: number
  results: ArrayLike<SpeechResult>
}
interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((e: SpeechEvent) => void) | null
  onend: (() => void) | null
  onerror: ((e: { error: string }) => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionCtor = new () => Recognition

function getCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export type SpeechState = 'idle' | 'listening' | 'unsupported' | 'blocked'

// Continuous transcription. Each final sentence goes to onFinal; the current partial is exposed as `interim`.
// Chrome stops recognition after silence, so it restarts itself while `active`.
export function useSpeech(onFinal: (text: string) => void) {
  const [state, setState] = useState<SpeechState>(() => (getCtor() ? 'idle' : 'unsupported'))
  const [interim, setInterim] = useState('')
  const rec = useRef<Recognition | null>(null)
  const active = useRef(false)
  const final = useRef(onFinal)
  final.current = onFinal

  const stop = useCallback(() => {
    active.current = false
    rec.current?.abort()
    rec.current = null
    setInterim('')
    setState((s) => (s === 'listening' ? 'idle' : s))
  }, [])

  const start = useCallback(() => {
    const Ctor = getCtor()
    if (!Ctor) {
      setState('unsupported')
      return
    }
    active.current = true
    const r = new Ctor()
    r.continuous = true
    r.interimResults = true
    r.lang = 'en-US'
    r.onresult = (e) => {
      let partial = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]
        const text = res[0].transcript.trim()
        if (res.isFinal) {
          if (text) final.current(text)
        } else {
          partial += `${text} `
        }
      }
      setInterim(partial.trim())
    }
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        active.current = false
        setState('blocked')
      }
    }
    r.onend = () => {
      if (!active.current) return
      try {
        r.start()
      } catch {
        // already started; ignore
      }
    }
    try {
      r.start()
      rec.current = r
      setState('listening')
    } catch {
      setState('blocked')
    }
  }, [])

  useEffect(() => () => stop(), [stop])

  return { state, interim, start, stop }
}
