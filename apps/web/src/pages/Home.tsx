import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import { motion } from 'motion/react'
import { api } from '../api/client'
import { useCredits } from '../credits'
import { useCopy } from '../theme/ThemeProvider'
import { Dropzone } from '../components/Dropzone'
import './Home.css'

const rise = {
  hidden: { opacity: 0, y: 24 },
  show: (i: number) => ({ opacity: 1, y: 0, transition: { delay: 0.08 * i, duration: 0.6, ease: [0.22, 1, 0.36, 1] as const } }),
}

function normaliseUrl(v: string): string | null {
  const s = v.trim()
  if (!s) return null
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    return u.hostname.includes('.') ? u.toString() : null
  } catch {
    return null
  }
}

export function Home({ onNeedCredits }: { onNeedCredits: () => void }) {
  const navigate = useNavigate()
  const copy = useCopy()
  const { refresh } = useCredits()
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const site = normaliseUrl(url)
  const ready = !!file && !!site && !busy

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!file || !site) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.startScan(file, site)
      if ('error' in res) {
        onNeedCredits()
        return
      }
      refresh()
      navigate(`/scan/${res.scanId}`)
    } catch {
      setError('Couldn’t start the scan. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="home">
      <section className="hero wrap">
        <motion.h1 className="hero-title display" variants={rise} initial="hidden" animate="show" custom={0}>
          Is this deck naughty or nice?
        </motion.h1>
        <motion.p className="hero-sub" variants={rise} initial="hidden" animate="show" custom={1}>
          Drop a pitch deck. We check every claim against the web and the company’s own site history.
        </motion.p>

        <motion.form className="scan-form" onSubmit={submit} variants={rise} initial="hidden" animate="show" custom={2}>
          <Dropzone file={file} onFile={setFile} />
          <div className="url-field">
            <label className="visually-hidden" htmlFor="company-url">
              Company website
            </label>
            <input
              id="company-url"
              type="text"
              inputMode="url"
              autoComplete="url"
              placeholder="company.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-describedby="url-hint"
            />
            <p id="url-hint" className={`field-hint${url && !site ? ' is-error' : ''}`}>
              {url && !site ? 'That doesn’t look like a website.' : 'Their website, for the history check'}
            </p>
          </div>
          <div className="submit-col">
            <button className="btn scan-btn" type="submit" disabled={!ready}>
              {busy ? copy.scanning : 'Scan deck'} <ArrowRight size={18} aria-hidden="true" />
            </button>
            <p className="field-hint">{error ?? 'Uses 1 scan'}</p>
          </div>
        </motion.form>
      </section>
    </main>
  )
}
