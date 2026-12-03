import { useRef, useState, type DragEvent } from 'react'
import { FileText } from 'lucide-react'
import './Dropzone.css'

const MAX_MB = 25

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function Dropzone({ file, onFile }: { file: File | null; onFile: (f: File | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const accept = (f: File | undefined) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      setError('That isn’t a PDF.')
      return
    }
    if (f.size > MAX_MB * 1024 * 1024) {
      setError(`Over ${MAX_MB} MB.`)
      return
    }
    setError(null)
    onFile(f)
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    accept(e.dataTransfer.files[0])
  }

  return (
    <div className="dropzone-wrap">
      <button
        type="button"
        className={`dropzone${over ? ' is-over' : ''}${file ? ' has-file' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        aria-describedby="dropzone-hint"
      >
        <FileText size={22} aria-hidden="true" />
        {file ? (
          <span className="dropzone-text">
            <strong>{file.name}</strong>
            <span className="num">{formatSize(file.size)} · click to change</span>
          </span>
        ) : (
          <span className="dropzone-text">
            <strong>Drop the pitch deck</strong>
            <span>or click to choose a file</span>
          </span>
        )}
      </button>
      <p id="dropzone-hint" className={`field-hint${error ? ' is-error' : ''}`}>
        {error ?? `Optional. PDF, up to ${MAX_MB} MB`}
      </p>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="visually-hidden"
        tabIndex={-1}
        onChange={(e) => accept(e.target.files?.[0])}
      />
    </div>
  )
}
