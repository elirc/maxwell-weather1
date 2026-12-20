import React, { useState, useEffect, useRef, useId } from 'react'
import { Search, LocateFixed, MapPin, X, History } from 'lucide-react'
import {
  towns,
  keyOf,
  point,
  valid,
  parsePoint,
  looksLikePoint,
  readJSON,
  remember,
  errorText,
} from './data'

export default function SearchBox({ choose, saved, searchRef, recent, setRecent, geo }) {
  const [q, input] = useState(''),
    [open, show] = useState(false),
    [results, list] = useState([]),
    [msg, message] = useState(''),
    [index, highlight] = useState(-1)
  const box = useRef(null)
  const id = useId()
  const text = q.trim()
  useEffect(() => {
    const outside = (e) => {
      if (box.current && !box.current.contains(e.target)) show(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  useEffect(() => {
    highlight(text ? 0 : -1)
    const recentKeys = text ? [] : recent.map(keyOf)
    const matches = [...saved, ...towns]
      .filter(
        (p, i, all) =>
          all.findIndex((item) => keyOf(item) === keyOf(p)) === i &&
          !recentKeys.includes(keyOf(p)) &&
          p.name.toLowerCase().includes(text.toLowerCase()),
      )
      .slice(0, text ? 6 : 6 - Math.min(3, recent.length))
    list(matches)
    if (!text) {
      message('')
      return
    }
    if (looksLikePoint(text)) {
      const p = parsePoint(text)
      list(p ? [p] : [])
      message(p ? '' : 'Enter latitude, longitude in Nigeria, e.g. 9.08, 7.39 or 9.08N 7.39E')
      return
    }
    if (text.length < 2) {
      message('Type at least two letters')
      return
    }
    const controller = new AbortController()
    message('Searching…')
    const timer = setTimeout(() => {
      readJSON('/api/search?q=' + encodeURIComponent(text), controller.signal)
        .then((found) => {
          if (controller.signal.aborted) return
          const seen = new Set(matches.map(keyOf))
          const extra = found
            .filter((p) => valid(p.lat, p.lon))
            .map((p) => ({ ...p, ...point(p.lat, p.lon, p.name) }))
            .filter(
              (p) =>
                !seen.has(keyOf(p)) &&
                seen.add(keyOf(p)) &&
                !matches.some(
                  (m) =>
                    m.name === p.name && Math.abs(m.lat - p.lat) + Math.abs(m.lon - p.lon) < 0.12,
                ),
            )
          list([...matches, ...extra])
          message(
            matches.length + extra.length
              ? ''
              : 'No results. Try coordinates or select a point on the map.',
          )
        })
        .catch((e) => {
          if (controller.signal.aborted) return
          if (e.status === 429) return message(errorText(e))
          message(
            (navigator.onLine ? 'Search is unavailable.' : 'You are offline.') +
              ' Try coordinates or saved locations.',
          )
        })
    }, 320)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, saved, recent])
  const groups = text
    ? [['Results', results]]
    : [
        ['Recent searches', recent.slice(0, 3)],
        ['Suggested locations', results],
      ]
  const options = groups.flatMap(([, items]) => items)
  const optionId = (i) => id + '-o' + i
  const expanded = open && (options.length > 0 || !!msg)
  const close = () => {
    show(false)
    highlight(text ? 0 : -1)
  }
  // A keyboard choice keeps focus in the box; a tap or click blurs it to dismiss the
  // on-screen keyboard.
  const select = (p, keep = false) => {
    if (!p) return
    choose(p)
    if (p.name !== 'My location') setRecent((r) => remember(r, p))
    close()
    input('')
    if (!keep) searchRef.current?.blur()
  }
  // Position errors open the menu so the message is seen next to the search box. The button
  // stays focusable while locating (aria-disabled, not disabled), so focus and the menu survive.
  const locate = () => {
    if (geo.locating) return
    geo.locate(select, (text) => {
      message(text)
      show(true)
    })
  }
  function onKeyDown(e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return show(true)
      const step = e.key === 'ArrowDown' ? 1 : -1
      highlight(Math.max(0, Math.min(options.length - 1, index + step)))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && options[index]) select(options[index], !matchMedia('(pointer: coarse)').matches)
      else show(true)
    } else if (e.key === 'Escape') {
      if (open) close()
      else input('')
    }
  }
  let n = -1
  return (
    <div
      className="searchWrap"
      ref={box}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
    >
      <div className="search">
        <Search size={20} aria-hidden="true" />
        <input
          ref={searchRef}
          role="combobox"
          aria-label="Search locations"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={id + '-list'}
          aria-activedescendant={expanded && options[index] ? optionId(index) : undefined}
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          value={q}
          onChange={(e) => {
            input(e.target.value)
            show(true)
          }}
          placeholder="Town, village or coordinates"
          onFocus={() => show(true)}
          onClick={() => show(true)}
          maxLength={90}
          onKeyDown={onKeyDown}
        />
        {q ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              input('')
              searchRef.current.focus()
            }}
          >
            <X size={16} />
          </button>
        ) : (
          <kbd aria-hidden="true">/</kbd>
        )}
      </div>
      <button
        type="button"
        className="locate"
        title="Use my location"
        aria-label="Use my location"
        aria-disabled={geo.locating || undefined}
        onClick={locate}
      >
        <LocateFixed className={geo.locating ? 'spin' : ''} />
      </button>
      {/* Stays mounted so screen readers announce changes; the visible copy below does not. */}
      <p className="srOnly" role="status">
        {open && (msg || (text && options.length + ' result' + (options.length === 1 ? '' : 's')))}
      </p>
      {expanded && (
        <div className="results menu">
          {msg && <p aria-hidden="true">{msg}</p>}
          <div role="listbox" id={id + '-list'} aria-label="Locations">
            {groups.map(
              ([label, items]) =>
                items.length > 0 && (
                  <div role="group" aria-label={label} key={label}>
                    {(!text || label !== 'Results') && (
                      <p className="menuHead" aria-hidden="true">
                        {label}
                      </p>
                    )}
                    {items.map((p) => {
                      const i = ++n
                      const recentItem = label === 'Recent searches'
                      return (
                        <button
                          type="button"
                          role="option"
                          id={optionId(i)}
                          aria-selected={i === index}
                          tabIndex={-1}
                          className={i === index ? 'highlight' : ''}
                          key={keyOf(p) + p.name}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseMove={() => i !== index && highlight(i)}
                          onClick={() => select(p)}
                        >
                          {recentItem ? <History size={18} /> : <MapPin size={18} />}
                          <span>
                            {p.name}
                            <small>
                              {[p.district, p.state].filter(Boolean).join(', ') || 'Coordinates'} ·{' '}
                              {p.lat.toFixed(4)}°N, {p.lon.toFixed(4)}°E
                            </small>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                ),
            )}
          </div>
          {!text && recent.length > 0 && (
            <button
              type="button"
              className="menuAction"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setRecent([])}
            >
              Clear recent searches
            </button>
          )}
        </div>
      )}
    </div>
  )
}
