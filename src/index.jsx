// Global styles load first so that component stylesheets imported below can override them.
import 'leaflet/dist/leaflet.css'
import '@fontsource-variable/plus-jakarta-sans'
import './style.css'
import './layout.css'
import './shell.css'
import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  Map as MapIcon,
  Bookmark,
  FileText,
  Settings,
  Search,
  LocateFixed,
  MapPin,
  Check,
  X,
  ArrowRight,
  CloudOff,
  Share2,
  OctagonAlert,
  ChevronDown,
} from 'lucide-react'
import {
  get,
  save,
  towns,
  keyOf,
  urlFor,
  wat,
  fmt,
  clock,
  isPlace,
  shift,
  routes,
  parseLink,
  linkFor,
  ago,
  cleanName,
  nearest,
  nearText,
  unnamed,
  clearResponses,
} from './data'
import { Modal, Status, useResource, Boundary, Tabs } from './shared'
import {
  applyTheme,
  darkQuery,
  themeSetting,
  useSetting,
  useLocate,
  useInstallPrompt,
} from './appHooks'
import SearchBox from './SearchBox'
import SavedPlaces from './SavedPlaces'
import SettingsDialog from './SettingsDialog'
import WeatherMap from './WeatherMap'
import Reports from './Reports'
import { Current, Details, Hourly, Daily } from './Dashboard'
import { Advisories, AirQuality } from './Insights'
import { advisories } from './insightLogic'

applyTheme(themeSetting(get('theme', 'System')))

const links = [
  ['Overview', LayoutDashboard],
  ['Weather map', MapIcon],
  ['Reports', FileText],
  ['Saved', Bookmark],
]
const titles = ['Weather', 'Weather map', 'Reports', 'Saved locations']
const places = (v) => (Array.isArray(v) ? v.filter(isPlace) : [])
// A shared link replaces the stored place before the first render, so the previous place's
// weather is not requested first. A saved copy (with its nickname) wins over the link's name.
const startLink = parseLink(location.hash)
// First run: no place chosen before, the welcome not dismissed, and no place in the link.
const firstRun = get('place', null) === null && !get('welcomed', false) && !startLink.place
if (startLink.place)
  save(
    'place',
    places(get('saved', [])).find((p) => keyOf(p) === keyOf(startLink.place)) || startLink.place,
  )
const typing = (el) =>
  el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName)

function Skeleton() {
  return (
    <>
      <p className="srOnly" role="status">
        Loading weather…
      </p>
      <div className="grid skeleton" aria-hidden="true">
        <div className="sk skHero" />
        <div className="sk skMap" />
        <div className="col">
          <div className="sk skHourly" />
          <div className="sk skDetails" />
        </div>
        <div className="col">
          <div className="sk skDaily" />
          <div className="sk skShortcuts" />
        </div>
      </div>
    </>
  )
}

// A first-run strip that points to the two fastest ways to one's own place. It never blocks the
// weather below it.
function Welcome({ place, geo, choose, search, dismiss }) {
  const [problem, setProblem] = useState('')
  return (
    <section className="welcome" aria-label="Welcome">
      <MapPin className="welcomeIcon" aria-hidden="true" />
      <div className="welcomeText">
        <p>
          <b>Welcome to NaijaSky.</b> You are seeing {place.name}. Get the weather where you are.
        </p>
        {problem && (
          <p className="welcomeProblem" role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="welcomeActions">
        <button
          className="primary"
          aria-disabled={geo.locating || undefined}
          onClick={() => {
            if (geo.locating) return
            setProblem('')
            geo.locate(choose, setProblem)
          }}
        >
          <LocateFixed className={geo.locating ? 'spin' : ''} size={18} aria-hidden="true" />
          Detect my location
        </button>
        <button className="secondary" onClick={search}>
          <Search size={18} aria-hidden="true" />
          Search for a place
        </button>
      </div>
      <button
        className="icon welcomeClose"
        aria-label="Dismiss welcome"
        title="Dismiss"
        onClick={dismiss}
      >
        <X />
      </button>
    </section>
  )
}

// Warning-level advisories, safely: malformed data is the advisory card's own problem.
function warningsIn(weather, unit) {
  try {
    return advisories(weather, unit).filter((a) => a.severity === 'warning')
  } catch {
    return []
  }
}
// On phones the advisories start below the fold; this one line says warnings are active and
// jumps to them.
function WarningChip({ list }) {
  const jump = () => {
    const card = document.querySelector('.advisories')
    if (!card) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    card.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    card.querySelector('.advToggle')?.focus({ preventScroll: true })
  }
  return (
    <button className="warnChip" onClick={jump}>
      <OctagonAlert aria-hidden="true" />
      <span>
        <b>{list.length === 1 ? '1 warning' : list.length + ' warnings'}</b> · {list[0].title}
      </span>
      <ChevronDown aria-hidden="true" />
    </button>
  )
}

// One-tap switching between saved places. It uses no weather requests of its own.
function QuickPlaces({ saved, place, choose }) {
  const strip = useRef(null)
  const here = keyOf(place)
  // Keep the current place's button in view when it changes.
  useEffect(() => {
    const box = strip.current
    const on = box?.querySelector('[aria-pressed="true"]')
    if (!on) return
    const [b, r] = [box, on].map((el) => el.getBoundingClientRect())
    if (r.left < b.left || r.right > b.right) box.scrollLeft += r.left - b.left - 8
  }, [here])
  return (
    <div className="quickPlaces" role="group" aria-label="Saved places" ref={strip}>
      {saved.map((p) => (
        <button key={keyOf(p)} aria-pressed={keyOf(p) === here} onClick={() => choose(p)}>
          <Bookmark aria-hidden="true" fill={keyOf(p) === here ? 'currentColor' : 'none'} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  )
}

function App() {
  const [page, setPage] = useState(startLink.page),
    [settings, prefs] = useState(false),
    [revision, refresh] = useState(0),
    [monthly, setMonthly] = useState(false)
  const [unit, setUnit] = useSetting('unit', '°C', (v) => (['°C', '°F'].includes(v) ? v : '°C')),
    [saved, store] = useSetting('saved', [], places),
    [recent, setRecent] = useSetting('searches', [], places),
    [place, setPlace] = useSetting('place', towns[0], (v) => (isPlace(v) ? v : towns[0])),
    [layer, setLayer] = useSetting('layer', 'Temperature'),
    [auto, setAuto] = useSetting('auto', true, (v) => v !== false),
    [theme, setTheme] = useSetting('theme', 'System', themeSetting)
  const [time, setTime] = useState(wat),
    [editing, edit] = useState(null),
    [notice, setNotice] = useState(null),
    [online, setOnline] = useState(navigator.onLine),
    [welcome, setWelcome] = useState(firstRun)
  const searchRef = useRef(null)
  const geo = useLocate()
  const install = useInstallPrompt()
  const update = useCallback(() => refresh((n) => n + 1), [])
  const result = useResource(urlFor('weather', place), revision)
  const { data: weather, stale, loading } = result
  const isSaved = saved.some((p) => keyOf(p) === keyOf(place))
  const fresh = useRef({})
  fresh.current = { auto, at: result.at, place, saved }
  const [hold, setHold] = useState(false)
  const notify = (text, undo) => {
    setHold(false)
    setNotice({ text, undo, id: Date.now() })
  }
  const known = (p, list = saved) => list.find((item) => keyOf(item) === keyOf(p)) || p
  // Applies #route?lat=..&lon=..&name=.. links, then tidies the address bar. Reads the latest
  // state through a ref because it also runs from the hashchange listener.
  function follow(link) {
    const { place, saved } = fresh.current
    if (link.place) endWelcome()
    if (link.place && keyOf(link.place) !== keyOf(place)) setPlace(known(link.place, saved))
    if (location.hash.includes('?')) history.replaceState(null, '', '#' + link.route)
  }
  useEffect(() => {
    follow(startLink)
    const timer = setInterval(() => setTime(wat()), 15000)
    const reroute = () => {
      const link = parseLink(location.hash)
      setPage(link.page)
      follow(link)
      window.scrollTo(0, 0)
    }
    const connection = () => {
      setOnline(navigator.onLine)
      if (navigator.onLine) update()
    }
    const wake = () => {
      const { auto, at } = fresh.current
      if (document.visibilityState === 'visible' && auto && Date.now() - (at || 0) > 600000)
        update()
    }
    const shortcut = (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return
      if (document.querySelector('dialog[open]')) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('hashchange', reroute)
    window.addEventListener('online', connection)
    window.addEventListener('offline', connection)
    document.addEventListener('visibilitychange', wake)
    document.addEventListener('keydown', shortcut)
    return () => {
      clearInterval(timer)
      window.removeEventListener('hashchange', reroute)
      window.removeEventListener('online', connection)
      window.removeEventListener('offline', connection)
      document.removeEventListener('visibilitychange', wake)
      document.removeEventListener('keydown', shortcut)
    }
  }, [])
  useEffect(() => {
    if (!auto) return
    const id = setInterval(update, 900000)
    return () => clearInterval(id)
  }, [auto])
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'System') return
    // Focus is a fallback for browsers or emulators that change the scheme without an event.
    const follow = () => applyTheme('System')
    darkQuery.addEventListener('change', follow)
    window.addEventListener('focus', follow)
    return () => {
      darkQuery.removeEventListener('change', follow)
      window.removeEventListener('focus', follow)
    }
  }, [theme])
  useEffect(() => {
    // Paused while the pointer or focus is on the toast, so Undo stays reachable.
    if (!notice || hold) return
    const id = setTimeout(() => setNotice(null), notice.undo ? 6000 : 2800)
    return () => clearTimeout(id)
  }, [notice, hold])
  useEffect(() => {
    document.title =
      (page === 3 ? titles[3] : place.name + ' · ' + titles[page]) + ' · NaijaSky'
  }, [page, place.name])
  function go(i, outlook = false) {
    setMonthly(outlook)
    location.hash = routes[i]
    setPage(i)
    window.scrollTo(0, 0)
  }
  // The welcome strip leaves for good once a place is chosen or it is dismissed.
  function endWelcome() {
    save('welcomed', true)
    setWelcome(false)
  }
  function choose(p) {
    endWelcome()
    setPlace(known(p))
    if (page === 3) go(0)
  }
  const remove = (p, fromCard) => {
    const at = saved.findIndex((item) => keyOf(item) === keyOf(p))
    const card = '[data-key="' + keyOf(p) + '"] [title="Remove from saved"]'
    store((list) => list.filter((item) => keyOf(item) !== keyOf(p)))
    notify('Removed ' + p.name, () => {
      const focused = document.activeElement?.closest('.toast')
      store((list) =>
        list.some((item) => keyOf(item) === keyOf(p))
          ? list
          : [...list.slice(0, Math.max(0, at)), p, ...list.slice(Math.max(0, at))],
      )
      notify('Restored ' + p.name)
      // Undo leaves with its toast; continue from the restored card.
      if (focused) requestAnimationFrame(() => document.querySelector(card)?.focus())
    })
    // For keyboard users the focused Remove button leaves with its card; Undo is the natural
    // next stop. (Focus on the toast holds it open, so pointer users keep the timeout.)
    if (fromCard && document.activeElement?.matches(':focus-visible'))
      requestAnimationFrame(() => document.querySelector('.toast button')?.focus())
  }
  function bookmark() {
    if (isSaved) remove(place)
    else {
      endWelcome()
      // A device position is saved under its nearest town, e.g. "Near Ilorin", not "My location".
      const named =
        place.name === 'My location' ? { ...place, name: nearText(nearest(place)) } : place
      store((list) => [named, ...list])
      if (named !== place) setPlace(named)
      notify('Location saved')
    }
  }
  function move(p, delta) {
    store((list) => shift(list, list.findIndex((item) => keyOf(item) === keyOf(p)), delta))
    // Keep keyboard focus on the moved card's control, or its sibling once at an end.
    requestAnimationFrame(() => {
      const [same, other] = delta < 0 ? ['up', 'down'] : ['down', 'up']
      const find = (dir) => document.querySelector('[data-move="' + keyOf(p) + dir + '"]')
      const target = find(same)
      ;(target && !target.disabled ? target : find(other))?.focus()
    })
  }
  async function share() {
    const url = location.origin + location.pathname + linkFor(routes[page % 3], place)
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title: place.name + ' weather · NaijaSky', url })
        return
      } catch (e) {
        if (e.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      notify('Link copied')
    } catch {
      window.prompt('Copy this link', url)
    }
  }
  function rename(e) {
    e.preventDefault()
    const name = cleanName(e.target.elements.nickname.value, 45)
    if (!name) return
    const change = { ...editing, name }
    store((list) => list.map((p) => (keyOf(p) === keyOf(editing) ? change : p)))
    setRecent((list) => list.map((p) => (keyOf(p) === keyOf(editing) ? change : p)))
    if (keyOf(place) === keyOf(editing)) setPlace(change)
    edit(null)
    notify('Renamed to ' + name)
  }
  const near = unnamed(place) ? nearest(place) : null
  const warnings = page === 0 && weather ? warningsIn(weather, unit) : []
  const mapProps = { place, current: weather?.current, unit, choose, layer, setLayer, revision }
  const common = { weather, unit, cached: stale, monthly: () => go(2, 'outlook') }
  const reset = keyOf(place) + unit
  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main').focus()
        }}
      >
        Skip to content
      </a>
      <header>
        <div className="wrap top">
          <button className="brand" onClick={() => go(0)}>
            <img src="/logo.svg" alt="" width="45" height="41" />
            Naija<span>Sky</span>
          </button>
          <nav aria-label="Main">
            {links.map(([name, Icon], i) => (
              <button
                aria-current={i === page ? 'page' : undefined}
                key={name}
                onClick={() => go(i)}
              >
                <Icon aria-hidden="true" />
                {name}
              </button>
            ))}
          </nav>
          <div className="tools">
            <Tabs value={unit} onChange={setUnit} options={['°C', '°F']} label="Temperature unit" />
            <button
              className="icon"
              aria-label="Settings"
              title="Settings"
              onClick={() => prefs(true)}
            >
              <Settings />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap" id="main" tabIndex={-1}>
        <div className="location between">
          {page === 3 ? (
            <div>
              <h1>Saved locations</h1>
              <p>
                {saved.length
                  ? saved.length + (saved.length === 1 ? ' place' : ' places') + ' on this device'
                  : 'Stored on this device'}
              </p>
            </div>
          ) : (
            <div>
              <div className="title">
                <MapPin aria-hidden="true" />
                <h1>
                  {place.name}
                  {!place.name.includes('°N') && ', Nigeria'}
                </h1>
                <button
                  aria-label={isSaved ? 'Remove from saved' : 'Save location'}
                  aria-pressed={isSaved}
                  title={isSaved ? 'Remove from saved' : 'Save location'}
                  onClick={bookmark}
                >
                  <Bookmark fill={isSaved ? 'currentColor' : 'none'} />
                </button>
                <button aria-label="Share location" title="Share link" onClick={share}>
                  <Share2 />
                </button>
              </div>
              <p>
                {near && (
                  <>
                    <span className="near" title={'About ' + near.km + ' km from ' + near.name}>
                      {nearText(near)}
                    </span>
                    <i />
                  </>
                )}
                {fmt(time, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                <i />
                {clock(time)} WAT
              </p>
            </div>
          )}
          <SearchBox {...{ choose, saved, searchRef, recent, setRecent, geo }} />
        </div>
        {warnings.length > 0 && <WarningChip list={warnings} />}
        {page !== 3 && saved.length > 0 && <QuickPlaces {...{ saved, place, choose }} />}
        {welcome && page === 0 && (
          <Welcome
            {...{ place, geo, choose }}
            search={() => searchRef.current?.focus()}
            dismiss={endWelcome}
          />
        )}
        {result.error && weather && page !== 3 && (
          <div className="offline" role="status">
            <CloudOff size={17} />
            <span>
              {online ? 'Could not update. ' : 'You are offline. '}
              Showing weather from {fmt(weather.current?.time)}, {clock(weather.current?.time)}{' '}
              WAT{result.at ? ' (saved ' + ago(result.at) + ')' : ''}.
            </span>
            {/* Offline, the page refreshes by itself when the connection returns. */}
            {online && <button onClick={update}>Retry</button>}
          </div>
        )}
        {page === 0 &&
          (weather ? (
            <div className="grid" key={keyOf(place)}>
              <Boundary label="Current weather" className="current" resetKey={reset}>
                <Current {...common} refresh={update} loading={loading} />
              </Boundary>
              <Boundary label="Weather map" className="map" resetKey={reset}>
                <WeatherMap {...mapProps} expand={() => go(1)} />
              </Boundary>
              <div className="col">
                <div className="slot advisorySlot">
                  <Boundary label="Advisories" resetKey={reset}>
                    <Advisories weather={weather} unit={unit} />
                  </Boundary>
                </div>
                <Boundary label="Hourly forecast" className="hourly" resetKey={reset}>
                  <Hourly {...common} />
                </Boundary>
                <Boundary label="Weather details" className="details" resetKey={reset}>
                  <Details {...common} />
                </Boundary>
              </div>
              <div className="col">
                <Boundary label="7-day forecast" className="daily" resetKey={reset}>
                  <Daily {...common} />
                </Boundary>
                <div className="slot airSlot">
                  <Boundary label="Air quality" resetKey={reset}>
                    <AirQuality place={place} revision={revision} />
                  </Boundary>
                </div>
                <section className="card shortcuts">
                  <h2>
                    <FileText />
                    Weather reports
                  </h2>
                  <button onClick={() => go(2)}>
                    Weekly report <ArrowRight />
                  </button>
                  <button onClick={() => go(2, 'month')}>
                    Monthly report <ArrowRight />
                  </button>
                </section>
              </div>
            </div>
          ) : result.error ? (
            <div className="card">
              <Status error retry={update} message={result.message} />
            </div>
          ) : (
            <Skeleton />
          ))}
        {page === 1 && (
          <>
            <Boundary label="Weather map" className="map expanded" resetKey={reset}>
              <WeatherMap {...mapProps} full expand={() => go(0)} />
            </Boundary>
            <p className="mapTip">
              Select a marker or click anywhere in Nigeria to view weather at that point.
            </p>
          </>
        )}
        {page === 2 && (
          <Boundary label="This report" className="reports" resetKey={reset + monthly}>
            <Reports
              key={String(monthly) + keyOf(place)}
              initial={monthly}
              {...{ weather, place, unit, revision, stale }}
              weatherError={result.error}
              retry={update}
            />
          </Boundary>
        )}
        {page === 3 && (
          <SavedPlaces
            {...{ saved, place, unit, revision }}
            actions={{ choose, move, remove, edit, bookmark, go }}
          />
        )}
        <footer>
          Weather data by <a href="https://open-meteo.com/">Open-Meteo</a> · Model estimates · All
          times WAT
        </footer>
      </main>
      {settings && (
        <SettingsDialog
          close={() => prefs(false)}
          {...{ theme, setTheme, unit, setUnit, auto, setAuto, install }}
          clearWeather={clearResponses}
        />
      )}
      {editing && (
        <Modal title="Rename saved location" close={() => edit(null)}>
          <form onSubmit={rename}>
            <input
              data-autofocus
              name="nickname"
              aria-label="Location name"
              maxLength={45}
              defaultValue={editing.name}
              required
              pattern=".*\S.*"
            />
            <button className="primary wide">Save changes</button>
          </form>
        </Modal>
      )}
      <div className="toastRegion" aria-live="polite">
        {notice && (
          <div
            className="toast"
            key={notice.id}
            onMouseEnter={() => setHold(true)}
            onMouseLeave={(e) => setHold(e.currentTarget.contains(document.activeElement))}
            onFocus={() => setHold(true)}
            onBlur={(e) => setHold(e.currentTarget.matches(':hover'))}
          >
            <Check size={18} />
            <span>{notice.text}</span>
            {notice.undo && <button onClick={notice.undo}>Undo</button>}
          </div>
        )}
      </div>
    </>
  )
}
createRoot(document.getElementById('root')).render(<App />)
if (import.meta.env.PROD && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('/sw.js').catch(() => {})
