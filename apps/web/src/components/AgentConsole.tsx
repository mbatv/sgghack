import { useEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import type { ClaimStatus } from '@sgg/shared'
import { StatusStamp } from './StatusStamp'
import { RUNS, SOURCES, runLength, type Finding } from './agentDemo'
import './AgentConsole.css'

// Geometry of the graph, in SVG units. The graph box has the same ratio (480:372), so HTML nodes placed in % line up.
const W = 480
const H = 372
const HUB = { x: 66, y: 186, r: 30 }
const NODE_X = 0.4 * W // left edge of the source cards (left: 40%)
const nodeY = (i: number) => 31 + i * 62
const pathFor = (i: number) => {
  const y = nodeY(i)
  return `M${HUB.x + HUB.r} ${HUB.y} C ${HUB.x + 90} ${HUB.y}, ${NODE_X - 60} ${y}, ${NODE_X} ${y}`
}

const TICK = 50
const HOLD = 3200 // after the verdict, before the next claim

type NodeState = 'idle' | 'active' | 'done'

interface LogLine {
  t: number
  src: string | null
  kind: 'call' | 'result' | 'verdict'
  finding?: Finding | ClaimStatus
  text: string
}

export function AgentConsole() {
  const reduce = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const [idx, setIdx] = useState(0)
  const [t, setT] = useState(0)
  const [paused, setPaused] = useState(false)
  const [onScreen, setOnScreen] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const [done, setDone] = useState<Record<number, ClaimStatus>>({})

  const run = RUNS[idx]
  const length = runLength(run)
  const finished = t >= length

  useEffect(() => {
    const el = root.current
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting), { threshold: 0.2 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // One clock drives the whole run; every state below is derived from it.
  useEffect(() => {
    if (reduce) {
      setT(length)
      return
    }
    if (paused || !onScreen) return
    const id = window.setInterval(() => {
      if (document.hidden) return
      setT((prev) => prev + TICK)
    }, TICK)
    return () => clearInterval(id)
  }, [paused, onScreen, reduce, length])

  useEffect(() => {
    if (!finished) return
    setDone((d) => (d[idx] === run.verdict ? d : { ...d, [idx]: run.verdict }))
    if (reduce || paused) return
    if (t >= length + HOLD) {
      setIdx((i) => (i + 1) % RUNS.length)
      setT(0)
    }
  }, [finished, t, length, idx, run.verdict, reduce, paused])

  const select = (i: number) => {
    setIdx(i)
    setT(0)
    setPaused(false)
  }

  const nodeState = (id: string): NodeState => {
    const r = run.runs[id]
    if (t < r.start) return 'idle'
    if (t < r.start + r.ms) return 'active'
    return 'done'
  }

  const log = useMemo(() => {
    const lines: LogLine[] = []
    for (const s of SOURCES) {
      const r = run.runs[s.id]
      if (t >= r.start) lines.push({ t: r.start, src: s.id, kind: 'call', text: `→ ${r.call}` })
      if (t >= r.start + r.ms)
        lines.push({ t: r.start + r.ms, src: s.id, kind: 'result', finding: r.finding, text: `← ${r.result} · ${r.ms} ms` })
    }
    if (finished)
      lines.push({
        t: length,
        src: null,
        kind: 'verdict',
        finding: run.verdict,
        text: `= ${run.verdict.toUpperCase()} · confidence ${run.confidence.toFixed(2)} · ${run.conclusion}`,
      })
    return lines.sort((a, b) => a.t - b.t).slice(-4)
  }, [run, t, finished, length])

  const started = SOURCES.filter((s) => t >= run.runs[s.id].start).length
  const pages = SOURCES.reduce((n, s) => n + (nodeState(s.id) === 'done' ? run.runs[s.id].pages : 0), 0)
  const contradicting = SOURCES.filter((s) => run.runs[s.id].finding === 'contradicts').length
  const supporting = SOURCES.filter((s) => run.runs[s.id].finding === 'supports').length

  return (
    <div className="console" ref={root} data-ui>
      <div className="console-bar">
        <span className="console-run">
          <span className={`console-dot${finished ? '' : ' is-live'}`} aria-hidden="true" />
          elfred · run 4821 · sledway.example
        </span>
        <span className="console-stats num" aria-hidden="true">
          <span>
            <b>{started}</b>/6 sources
          </span>
          <span>
            <b>{pages}</b> pages read
          </span>
          <span>
            <b>{(Math.min(t, length) / 1000).toFixed(1)}</b>s
          </span>
        </span>
        <span className="console-controls">
          <button className="console-btn" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Play' : 'Pause'}>
            {paused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button className="console-btn" onClick={() => select(idx)} aria-label="Replay this claim">
            <RotateCcw size={15} />
          </button>
        </span>
      </div>

      <div className="console-body">
        <ol className="console-queue" aria-label="Claims from the deck">
          {RUNS.map((r, i) => {
            const status: ClaimStatus = i === idx ? (finished ? r.verdict : 'pending') : (done[i] ?? 'pending')
            const queued = i !== idx && !done[i]
            return (
              <li key={r.claim}>
                <button
                  className={`queue-item${i === idx ? ' is-current' : ''}${queued ? ' is-queued' : ''}`}
                  onClick={() => select(i)}
                  aria-current={i === idx ? 'true' : undefined}
                >
                  <span className="queue-meta num">p.{r.page}</span>
                  <span className="queue-text">{r.claim}</span>
                  {queued ? <span className="queue-wait">Queued</span> : <StatusStamp status={status} animate />}
                </button>
              </li>
            )
          })}
        </ol>

        <div className="console-graph">
          <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
            {SOURCES.map((s, i) => {
              const st = nodeState(s.id)
              const f = st === 'done' ? run.runs[s.id].finding : 'none'
              const d = pathFor(i)
              return (
                <g key={s.id} className={`edge is-${st} finding-${f}${hover === s.id ? ' is-hover' : ''}`}>
                  <path d={d} />
                  {st === 'active' && !reduce && (
                    <circle r="4" className="packet">
                      <animateMotion dur="0.7s" repeatCount="indefinite" path={d} />
                    </circle>
                  )}
                  {st === 'done' && !reduce && t - (run.runs[s.id].start + run.runs[s.id].ms) < 700 && (
                    <circle r="5" className="packet packet-back">
                      <animateMotion dur="0.6s" fill="freeze" keyPoints="1;0" keyTimes="0;1" calcMode="linear" path={d} />
                    </circle>
                  )}
                </g>
              )
            })}
            <circle cx={HUB.x} cy={HUB.y} r={HUB.r + 10} className={`hub-ring${finished ? '' : ' is-busy'}`} />
            <circle cx={HUB.x} cy={HUB.y} r={HUB.r} className="hub" />
            <path
              d={`M${HUB.x - 13} ${HUB.y + 1} l6 6 11 -14 M${HUB.x - 3} ${HUB.y + 7} l11 -14`}
              className="hub-mark"
            />
          </svg>

          <div className="hub-label" style={{ left: `${(HUB.x / W) * 100}%`, top: `${((HUB.y + HUB.r + 18) / H) * 100}%` }}>
            <b>Elfred</b>
            <span>{finished ? 'decided' : 'reasoning…'}</span>
          </div>

          {SOURCES.map((s, i) => {
            const st = nodeState(s.id)
            const r = run.runs[s.id]
            return (
              <div
                key={s.id}
                className={`node is-${st} finding-${st === 'done' ? r.finding : 'none'}${hover === s.id ? ' is-hover' : ''}`}
                style={{ top: `${(nodeY(i) / H) * 100}%` }}
                onMouseEnter={() => setHover(s.id)}
                onMouseLeave={() => setHover(null)}
              >
                <span className="node-head">
                  <b>{s.label}</b>
                  <span className="node-result" key={st}>
                    {st === 'done' ? r.result : st === 'active' ? 'running' : 'waiting'}
                  </span>
                </span>
                <span className="node-foot">
                  <code className="node-call">{r.call}</code>
                  <span className="node-ms num">{st === 'done' ? `${r.ms} ms` : ''}</span>
                </span>
              </div>
            )
          })}

          <div className={`verdict-strip${finished ? ' is-shown' : ''}`} aria-live="polite">
            {finished && (
              <>
                <StatusStamp status={run.verdict} animate />
                <span className="num">
                  {[supporting && `${supporting} support`, contradicting && `${contradicting} contradict`]
                    .filter(Boolean)
                    .join(' · ') || 'no evidence either way'}
                  {` · ${Math.round(run.confidence * 100)}% confidence`}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      <pre className="console-log" aria-label="Agent trace">
        <code>
          {log.map((l) => (
            <span
              key={`${idx}-${l.kind}-${l.src ?? 'v'}`}
              className={`log-line log-${l.kind} log-${l.finding ?? 'none'}${hover && l.src === hover ? ' is-hover' : ''}`}
            >
              {l.text}
              {'\n'}
            </span>
          ))}
          {!finished && <span className="log-cursor">▍</span>}
        </code>
      </pre>
    </div>
  )
}
