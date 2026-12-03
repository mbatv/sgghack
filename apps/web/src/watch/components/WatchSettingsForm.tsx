import type { WatchSettings } from '@sgg/shared'
import { FREQUENCY_OPTIONS, GRANULARITY_OPTIONS, RANGE_OPTIONS } from '@sgg/shared'

type Group<K extends keyof WatchSettings> = {
  key: K
  label: string
  options: { value: WatchSettings[K]; label: string; note?: string }[]
}

const GROUPS = [
  { key: 'frequency', label: 'Snapshot every', options: FREQUENCY_OPTIONS },
  { key: 'range', label: 'Look back', options: RANGE_OPTIONS },
  { key: 'granularity', label: 'Report', options: GRANULARITY_OPTIONS },
] as const satisfies readonly Group<keyof WatchSettings>[]

// How often to snapshot, how far back to read, and how much to report. Segmented radio groups.
export function WatchSettingsForm({
  value,
  onChange,
  idPrefix,
  disabled = false,
}: {
  value: WatchSettings
  onChange: (next: WatchSettings) => void
  idPrefix: string
  disabled?: boolean
}) {
  return (
    <div className="wsettings">
      {GROUPS.map((g) => {
        const current = g.options.find((o) => o.value === value[g.key])
        return (
          <fieldset key={g.key} className="wsettings-group" disabled={disabled}>
            <legend>{g.label}</legend>
            <div className="seg" role="radiogroup">
              {g.options.map((o) => {
                const id = `${idPrefix}-${g.key}-${o.value}`
                return (
                  <label key={String(o.value)} htmlFor={id} className={`seg-opt${value[g.key] === o.value ? ' is-on' : ''}`}>
                    <input
                      id={id}
                      type="radio"
                      name={`${idPrefix}-${g.key}`}
                      checked={value[g.key] === o.value}
                      onChange={() => onChange({ ...value, [g.key]: o.value })}
                    />
                    {o.label}
                  </label>
                )
              })}
            </div>
            {current && 'note' in current && current.note && <p className="wsettings-note">{current.note}</p>}
          </fieldset>
        )
      })}
    </div>
  )
}
