import React, { useEffect, useState, useRef, useId } from 'react'
import { X, CloudOff, LoaderCircle, RotateCcw } from 'lucide-react'
import { get, readFresh, condition, cacheResponse, errorText } from './data'

// Returns { data, at, loading, stale, error, message } for a JSON url. Cached responses are
// shown at once (stale) while a fresh copy loads. A refresh of the same url keeps the data on
// screen, and a failed refresh keeps the last data but flags it as stale with error set and a
// message saying what went wrong. When the server could only send an expired copy
// (X-Data-Stale), that copy counts as a failed refresh dated when the server fetched it, unless
// this browser holds a newer one.
export function useResource(url, revision = 0, cache = true) {
  const [state, set] = useState({})
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    const stored = () => (cache ? get(url, null) : null)
    const usable = (v) => (v && typeof v === 'object' && 'data' in v ? v : null)
    // The newest of what is on screen and what this browser stored.
    const latest = (s) => {
      const shown = s.url === url && s.data !== undefined ? s : null
      const kept = usable(stored())
      return shown && !(kept?.at > shown.at) ? shown : kept
    }
    set((s) => {
      if (s.url === url && s.data !== undefined)
        return { ...s, loading: true, error: false, message: undefined }
      const old = usable(stored())
      return { url, loading: true, ...old, stale: !!old }
    })
    readFresh(url, controller.signal)
      .then(({ data, age }) => {
        if (controller.signal.aborted) return
        const entry = { data, at: Date.now() - (age ?? 0) * 1000 }
        if (age === null) {
          if (cache) cacheResponse(url, entry)
          return set({ url, ...entry })
        }
        const message = 'The weather service is unavailable right now. Showing an older copy.'
        const kept = usable(stored())
        if (cache && !(kept?.at >= entry.at)) cacheResponse(url, entry)
        set((s) => {
          const old = latest(s)
          const shown = old && old.at >= entry.at ? old : entry
          return { url, data: shown.data, at: shown.at, stale: true, error: true, message }
        })
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        const message = errorText(e, navigator.onLine)
        set((s) => {
          const old = latest(s)
          return { url, data: old?.data, at: old?.at, error: true, stale: !!old, message }
        })
      })
    return () => controller.abort()
  }, [url, revision, cache])
  return state.url === url ? state : { loading: true }
}

// Keeps one failing card from blanking the page. resetKey clears the error when it changes.
export class Boundary extends React.Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error) {
    console.error(error)
  }
  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className={'card failed ' + (this.props.className || '')} role="alert">
        <CloudOff />
        <p>{this.props.label || 'This section'} could not be shown.</p>
        <button className="secondary" onClick={() => this.setState({ error: null })}>
          <RotateCcw size={16} />
          Retry
        </button>
      </section>
    )
  }
}

export function Status({ error, retry, message }) {
  return (
    <div className="status" role="status">
      {error ? (
        <>
          <CloudOff />
          {message || 'Data unavailable. Check your connection.'}
          <button className="secondary" onClick={retry}>
            Try again
          </button>
        </>
      ) : (
        <>
          <LoaderCircle className="spin" />
          Loading weather…
        </>
      )}
    </div>
  )
}
export function Modal({ title, close, children }) {
  const dialog = useRef(null)
  const id = useId()
  useEffect(() => {
    const el = dialog.current
    const opener = document.activeElement
    el.showModal()
    // showModal() focuses the first control (Close). React's autoFocus runs while the dialog is
    // still hidden, so a field that should start focused is marked with data-autofocus instead.
    el.querySelector('[data-autofocus]')?.focus()
    // The dialog is removed rather than closed, so focus would fall to <body>. Return it to the
    // opener unless the closing action moved it elsewhere or removed the opener.
    return () => {
      el.close()
      const now = document.activeElement
      if (opener?.isConnected && (!now || now === document.body || el.contains(now)))
        opener.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-labelledby={id}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="modalBody">
        <div className="between">
          <h2 id={id}>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Tabs({ value, options, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="tabs">
      {options.map((o) => (
        <button key={o} onClick={() => onChange(o)} aria-pressed={o === value}>
          {o}
        </button>
      ))}
    </div>
  )
}

export function WeatherIcon({ code, day = 1, size = 36 }) {
  const id = useId()
  const known = Number.isFinite(code)
  const rain = code >= 50,
    storm = code >= 95,
    cloud = !known || code >= 2
  return (
    <svg
      role="img"
      aria-label={condition(code, day)}
      className="weatherIcon"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
    >
      <defs>
        <linearGradient id={id + 's'} x2=".5" y2="1">
          <stop stopColor="#ffe36a" />
          <stop offset="1" stopColor="#ff9c04" />
        </linearGradient>
        <linearGradient id={id + 'c'} x2=".3" y2="1">
          <stop stopColor={rain ? '#b6cede' : '#fff'} />
          <stop offset="1" stopColor={rain ? '#738fae' : '#b6cde1'} />
        </linearGradient>
      </defs>
      {known && (code < 3 || code === 80) && (
        <g transform={cloud ? 'translate(0 0) scale(.71)' : undefined}>
          {day ? (
            <>
              {Array.from({ length: 8 }, (_, i) => (
                <path
                  key={i}
                  d="M32 4v5"
                  stroke="#ffb01a"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  transform={'rotate(' + 45 * i + ' 32 32)'}
                />
              ))}
              <circle cx="32" cy="32" r="18.5" fill={'url(#' + id + 's)'} />
            </>
          ) : (
            <>
              <path d="M39 6A26 26 0 1 0 58 44C35 48 24 24 39 6" fill={'url(#' + id + 's)'} />
              <path d="m49 9 2.5 7.5L59 19l-7.5 2.5L49 29l-2.5-7.5L39 19l7.5-2.5Z" fill="#ffd868" />
            </>
          )}
        </g>
      )}
      {cloud && (
        <path
          transform={rain ? 'translate(-2 -10)' : code > 2 ? 'translate(-2 -5)' : undefined}
          d="M19 53a11 11 0 0 1-1-22 16 16 0 0 1 31-1A11.5 11.5 0 1 1 50 53Z"
          fill={'url(#' + id + 'c)'}
          stroke="#a3b9cb"
          strokeWidth=".7"
        />
      )}
      {rain && (
        <path
          d={storm ? 'M18 48l-3 7m33-7-3 7' : 'M21 48l-3 8m16-8-4 11m17-11-3 8'}
          stroke="#3ba3ed"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
      )}
      {storm && <path d="M34 32 23 49h8l-3 13 15-20h-9l6-10Z" fill="#ffb510" />}
      {(code === 45 || code === 48) && (
        <path d="M8 45h43M17 54h39" stroke="#94a8b7" strokeWidth="4" strokeLinecap="round" />
      )}
    </svg>
  )
}
