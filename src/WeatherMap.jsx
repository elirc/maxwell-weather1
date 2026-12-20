import React, { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  Crosshair,
  Maximize2,
  ChevronDown,
  Plus,
  Minus,
  Check,
  Thermometer,
  Wind,
  Droplets,
  CloudRain,
  MapPin,
  MapPinOff,
  X,
} from 'lucide-react'
import { createPortal } from 'react-dom'
import { WeatherIcon } from './shared'
import { towns, keyOf, point, valid, degree, round, urlFor, readJSON, temp, bearing } from './data'
import { layerScales, colourFor } from './reportData.js'
import './map.css'

const layers = {
  Temperature: [Thermometer, (c, unit) => degree(c.temperature_2m, unit)],
  'Rain chance': [CloudRain, (c) => round(c.precipitation_probability, '%')],
  'Wind speed': [Wind, (c) => round(c.wind_speed_10m, ' km/h')],
  Humidity: [Droplets, (c) => round(c.relative_humidity_2m, '%')],
}
const units = { Temperature: null, 'Rain chance': '%', 'Wind speed': ' km/h', Humidity: '%' }
const scaled = (layer, v, unit) => (layer === 'Temperature' ? temp(v, unit) : v)
const FRESH = 15 * 60000
// Nearby readings outlive one map: the overview and full maps share them.
const memory = {}
// Marker box around its anchor (see iconSize and iconAnchor below).
const BOX = { left: 45, right: 45, top: 22, bottom: 32 }

// Great-circle distance in km and the compass direction from a to b.
function distance(a, b) {
  const r = Math.PI / 180,
    [p1, p2] = [a.lat * r, b.lat * r],
    dl = (b.lon - a.lon) * r
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  const angle = Math.atan2(
    Math.sin(dl) * Math.cos(p2),
    Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl),
  )
  return { km: 12742 * Math.asin(Math.sqrt(h)), to: bearing(angle / r) }
}
// "About 12 km NW of Suleja" for a picked point, from the nearest town in the list.
function nearTown(p) {
  let best = null
  for (const town of towns) {
    const d = distance(town, p)
    if (!best || d.km < best.km) best = { ...d, town }
  }
  if (!best) return ''
  if (best.km < 2) return 'In ' + best.town.name
  const km = best.km < 20 ? Math.round(best.km) : Math.round(best.km / 5) * 5
  return 'About ' + km + ' km ' + best.to + ' of ' + best.town.name
}

// On the small overview map the markers stay out of the Tab order (the full map has them), so
// keyboard users reach the cards below without a dozen stops.
function Marker({ map, p, current, active, layer, unit, choose, quiet }) {
  const [el] = useState(() => document.createElement('div'))
  const marker = useRef()
  useEffect(() => {
    marker.current = L.marker([p.lat, p.lon], {
      icon: L.divIcon({
        className: 'weatherMarker',
        html: el,
        iconSize: [BOX.left + BOX.right, BOX.top + BOX.bottom],
        iconAnchor: [BOX.left, BOX.top],
      }),
      keyboard: false,
    }).addTo(map)
    L.DomEvent.disableClickPropagation(el)
    L.DomEvent.disableScrollPropagation(el)
    return () => {
      marker.current.remove()
      L.DomEvent.off(el)
    }
  }, [map, el, p])
  // Selecting raises the marker instead of rebuilding it
  useEffect(() => {
    marker.current?.setZIndexOffset(active ? 500 : 0)
  }, [map, el, p, active])
  const [Icon, display] = layers[layer]
  const value = display(current, unit)
  const colour = colourFor(layer, current[layerScales[layer].key])
  return createPortal(
    <button
      type="button"
      className={'marker ' + (active ? 'active' : '')}
      title={p.name}
      aria-label={p.name + ', ' + layer.toLowerCase() + ' ' + value + (active ? ', selected' : '')}
      aria-current={active ? 'location' : undefined}
      tabIndex={quiet ? -1 : undefined}
      onClick={() => choose(p)}
      style={colour ? { '--ring': colour } : undefined}
    >
      <span>
        {layer === 'Temperature' ? (
          <WeatherIcon size={21} code={current.weather_code} day={current.is_day} />
        ) : (
          <Icon size={15} />
        )}
        {value}
      </span>
      <b>{p.name}</b>
    </button>,
    el,
  )
}

// Compact so it fits a phone-width map: "Temperature 14–23°C" on one line over the colour bar
function Legend({ layer, unit, values }) {
  const scale = layerScales[layer]
  const [a, b] = scale.domain
  const shown = values.filter(Number.isFinite)
  const lo = Math.min(...shown),
    hi = Math.max(...shown)
  const end = (v) => Math.round(scaled(layer, v, unit))
  const suffix = layer === 'Temperature' ? unit : units[layer]
  const low = end(a) + (layer === 'Temperature' ? '°' : ''),
    high = end(b) + suffix
  return (
    <div className="legend" role="group" aria-label={layer + ' colour scale'}>
      <div className="between">
        <b>{layer}</b>
        {shown.length > 0 && (
          <span>
            <span className="srOnly">On the map: </span>
            {end(lo) === end(hi) ? end(lo) : end(lo) + '–' + end(hi)}
            {suffix}
          </span>
        )}
      </div>
      <i
        aria-hidden="true"
        style={{ background: 'linear-gradient(90deg, ' + scale.colours.join(', ') + ')' }}
      >
        {shown.length > 0 &&
          [lo, hi].map((v, k) => (
            <u
              key={k}
              style={{ left: Math.min(100, Math.max(0, ((v - a) / (b - a)) * 100)) + '%' }}
            />
          ))}
      </i>
      <div className="between ends" aria-hidden="true">
        <span>{low}</span>
        <span>{high}</span>
      </div>
      <span className="srOnly">
        Scale from {low} to {high}
      </span>
    </div>
  )
}

export default function WeatherMap({
  place,
  current,
  unit,
  choose,
  expand,
  full,
  layer,
  setLayer,
  revision,
}) {
  const ref = useRef(),
    [map, setMap] = useState(null),
    [visible, setVisible] = useState([]),
    [picked, pick] = useState(null),
    [open, toggle] = useState(false),
    [tileError, setTileError] = useState(false),
    [nearby, setNearby] = useState(() => ({ ...memory })),
    [preview, setPreview] = useState(null),
    [nearbyError, setNearbyError] = useState(false),
    [hint, setHint] = useState(false)
  const store = useRef(nearby),
    bar = useRef(),
    keyed = useRef(false)
  store.current = nearby
  if (!layers[layer]) layer = 'Temperature'
  useEffect(() => {
    const instance = L.map(ref.current, {
      zoomControl: false,
      zoomSnap: 0.25,
      scrollWheelZoom: !!full,
      // One-finger drags scroll the page on the overview map; the full map pans.
      dragging: !!full || !L.Browser.mobile,
      minZoom: 6,
      maxZoom: 17,
      maxBounds: [
        [2, 0],
        [17, 17],
      ],
      attributionControl: false,
    })
    instance.setView([place.lat, place.lon], full ? 7 : 6.75)
    const tiles = L.tileLayer(
      import.meta.env.VITE_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { maxZoom: 19 },
    ).addTo(instance)
    // Report failure only when a whole load cycle failed, not for one flaky tile.
    let loaded = 0
    tiles.on('loading', () => {
      loaded = 0
    })
    tiles.on('tileload', () => {
      loaded++
      setTileError(false)
    })
    tiles.on('tileerror', () => {
      if (!loaded) setTileError(true)
    })
    const online = () => tiles.redraw()
    window.addEventListener('online', online)
    instance.on('click', (e) => {
      toggle(false)
      pick(point(e.latlng.lat, e.latlng.lng))
    })
    const box = instance.getContainer()
    box.setAttribute('role', 'application')
    box.setAttribute(
      'aria-label',
      'Map. Arrow keys pan, plus and minus zoom, Enter selects the point at the centre.',
    )
    const key = (e) => {
      if (e.key !== 'Enter' || e.target !== box) return
      const c = instance.getCenter()
      // No keypress follows, so the Enter cannot also activate the button focused below
      e.preventDefault()
      keyed.current = true
      pick(point(c.lat, c.lng))
    }
    box.addEventListener('keydown', key)
    // One-finger drags scroll the page here, so say how to move the map instead
    let start = null,
      timer
    const touch = (e) => {
      const t = e.touches[0]
      if (e.type === 'touchstart') start = e.touches.length === 1 ? [t.clientX, t.clientY] : null
      else if (start && Math.hypot(t.clientX - start[0], t.clientY - start[1]) > 12) {
        start = null
        setHint(true)
        clearTimeout(timer)
        timer = setTimeout(() => setHint(false), 2000)
      }
    }
    // Capture: markers stop touchstart from bubbling
    const listen = { passive: true, capture: true }
    if (!instance.dragging.enabled()) {
      box.addEventListener('touchstart', touch, listen)
      box.addEventListener('touchmove', touch, listen)
    }
    const resize = new ResizeObserver(() => instance.invalidateSize())
    resize.observe(ref.current)
    setMap(instance)
    return () => {
      resize.disconnect()
      clearTimeout(timer)
      window.removeEventListener('online', online)
      box.removeEventListener('keydown', key)
      box.removeEventListener('touchstart', touch, listen)
      box.removeEventListener('touchmove', touch, listen)
      instance.remove()
    }
  }, [full])
  useEffect(() => {
    if (!map) return
    pick(null)
    map.panTo([place.lat, place.lon], { animate: false })
    // Town markers that fit inside the map, clear of each other and of the controls on top
    // (measured, since the layer row, legend and buttons change size with the screen).
    function update() {
      const project = (p) => map.latLngToContainerPoint([p.lat, p.lon])
      const { x: w, y: h } = map.getSize()
      const box = map.getContainer().getBoundingClientRect()
      const controls = [
        ...map
          .getContainer()
          .parentNode.querySelectorAll('.layers, .layerRow, .expand, .zoom, .legend'),
      ]
        .map((el) => el.getBoundingClientRect())
        .filter((c) => c.width && c.height)
        .map((c) => ({
          left: c.left - box.left - 6,
          right: c.right - box.left + 6,
          top: c.top - box.top - 6,
          bottom: c.bottom - box.top + 6,
        }))
      const used = [project(place)],
        result = []
      for (const town of towns) {
        const pt = project(town)
        const [l, r, t, b] = [pt.x - BOX.left, pt.x + BOX.right, pt.y - BOX.top, pt.y + BOX.bottom]
        if (
          l < -9 ||
          r > w + 9 ||
          t < 2 ||
          b > h - 6 ||
          controls.some((c) => l < c.right && r > c.left && t < c.bottom && b > c.top)
        )
          continue
        if (used.some((q) => Math.abs(q.x - pt.x) < 95 && Math.abs(q.y - pt.y) < 70)) continue
        used.push(pt)
        result.push(town)
        if (result.length >= (full ? 16 : 7)) break
      }
      setVisible((old) =>
        old.length === result.length && old.every((t, i) => t === result[i]) ? old : result,
      )
    }
    update()
    map.on('moveend resize', update)
    return () => {
      map.off('moveend resize', update)
    }
  }, [map, place, full])
  // Keep nearby readings per town so markers stay visible while the map moves;
  // fetch only towns that are new, older than 15 minutes, or from before a refresh.
  useEffect(() => {
    const now = Date.now()
    const missing = visible.filter((t) => {
      const e = store.current[keyOf(t)]
      return !e || e.revision !== revision || now - e.at > FRESH
    })
    if (!missing.length) return
    const controller = new AbortController()
    // Wait for panning or arrow-key moves to settle; the first load goes straight away
    const timer = setTimeout(load, Object.keys(store.current).length ? 300 : 0)
    function load() {
      readJSON(urlFor('nearby', missing), controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return
          const list = [data].flat()
          const at = Date.now()
          missing.forEach((t, i) => {
            if (list[i]?.current) memory[keyOf(t)] = { current: list[i].current, at, revision }
          })
          setNearby({ ...memory })
          setNearbyError(false)
        })
        .catch(() => {
          if (!controller.signal.aborted) setNearbyError(true)
        })
    }
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [visible, revision])
  // A pin shows where a click or Enter picked a point until it is confirmed or cancelled
  useEffect(() => {
    if (!map || !picked) return
    const pin = L.circleMarker([picked.lat, picked.lon], {
      radius: 8,
      weight: 3,
      color: '#ffffff',
      fillColor: valid(picked.lat, picked.lon) ? '#008369' : '#b3261e',
      fillOpacity: 1,
      interactive: false,
    }).addTo(map)
    return () => pin.remove()
  }, [map, picked])
  // Conditions at a picked point: one request, dropped on cancel, silent when it fails
  useEffect(() => {
    if (!picked || !valid(picked.lat, picked.lon)) return
    const controller = new AbortController()
    readJSON(urlFor('nearby', picked), controller.signal)
      .then((data) => {
        const c = [data].flat()[0]?.current
        if (!controller.signal.aborted && c) setPreview({ key: keyOf(picked), current: c })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [picked])
  // A point picked with Enter moves focus to its confirm button; leaving the bar returns it
  useEffect(() => {
    if (picked && keyed.current) bar.current?.querySelector('button')?.focus()
    keyed.current = false
  }, [picked])
  const unpick = () => {
    if (bar.current?.contains(document.activeElement)) map?.getContainer().focus()
    pick(null)
  }

  const LayerIcon = layers[layer][0]
  const ok = picked && valid(picked.lat, picked.lon)
  const now = picked && preview?.key === keyOf(picked) ? preview.current : null
  const attrs = {
    map,
    quiet: !full,
    layer,
    unit,
    choose: (p) => {
      unpick()
      choose(p)
    },
  }
  const shown = visible.filter((t) => nearby[keyOf(t)])
  const key = layerScales[layer].key
  const values = [current?.[key], ...shown.map((t) => nearby[keyOf(t)].current[key])]
  const centre = () => {
    pick(null)
    map?.setView([place.lat, place.lon], Math.max(map.getZoom(), full ? 7 : 6.75))
  }
  return (
    <section
      className={'map card ' + (full ? 'expanded' : '')}
      aria-label="Weather map"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          unpick()
          if (open && e.target.closest('.menu'))
            e.currentTarget.querySelector('.layers button').focus()
          toggle(false)
        }
      }}
    >
      <div className="leaf" ref={ref} />
      {map && current && <Marker {...attrs} p={place} current={current} active />}
      {map &&
        shown.map((t) => (
          <Marker key={keyOf(t)} {...attrs} p={t} current={nearby[keyOf(t)].current} />
        ))}
      <div
        className="layers"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) toggle(false)
        }}
      >
        <button
          className="mapButton"
          aria-expanded={open}
          aria-controls="map-layers"
          aria-label={'Map layer: ' + layer}
          onClick={() => toggle(!open)}
        >
          <LayerIcon size={17} />
          {layer}
          <ChevronDown size={15} />
        </button>
        {open && (
          <div className="menu" id="map-layers" role="group" aria-label="Map layers">
            {Object.keys(layers).map((k) => {
              const Icon = layers[k][0]
              return (
                <button
                  key={k}
                  aria-pressed={k === layer}
                  onClick={() => {
                    setLayer(k)
                    toggle(false)
                  }}
                >
                  <span>
                    <Icon size={15} aria-hidden="true" />
                    {k}
                  </span>
                  {k === layer && <Check size={15} />}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {full && (
        <div className="layerRow" role="group" aria-label="Map layers">
          {Object.keys(layers).map((k) => {
            const Icon = layers[k][0]
            return (
              <button key={k} aria-pressed={k === layer} onClick={() => setLayer(k)}>
                <Icon size={15} aria-hidden="true" />
                {k}
              </button>
            )
          })}
        </div>
      )}
      <button
        className="mapButton expand"
        onClick={expand}
        aria-label={full ? 'Back to overview' : 'Expand weather map'}
        title={full ? undefined : 'Expand weather map'}
      >
        {full ? 'Back to overview' : <Maximize2 size={17} />}
      </button>
      <div className="zoom">
        <button
          className="mapButton"
          aria-label={'Recentre on ' + place.name}
          title="Recentre on selected place"
          onClick={centre}
        >
          <Crosshair size={18} />
        </button>
        <button className="mapButton" aria-label="Zoom in" onClick={() => map?.zoomIn()}>
          <Plus size={18} />
        </button>
        <button className="mapButton" aria-label="Zoom out" onClick={() => map?.zoomOut()}>
          <Minus size={18} />
        </button>
      </div>
      {picked ? (
        <div className={'pick' + (ok ? '' : ' invalid')} role="status" ref={bar}>
          {ok ? (
            <div className="pickMain">
              <button onClick={() => attrs.choose(picked)}>
                <MapPin size={16} aria-hidden="true" />
                View {picked.name}
              </button>
              <p className="pickInfo">
                <span>{nearTown(picked)}</span>
                {now && (
                  <span className="pickNow">
                    <WeatherIcon size={18} code={now.weather_code} day={now.is_day} />
                    {degree(now.temperature_2m, unit)}
                    {Number.isFinite(now.precipitation_probability) &&
                      ' · ' + Math.round(now.precipitation_probability) + '% rain'}
                  </span>
                )}
              </p>
            </div>
          ) : (
            <p className="pickBad">
              <MapPinOff size={16} aria-hidden="true" />
              Select a point in Nigeria
            </p>
          )}
          <button aria-label="Cancel selection" onClick={unpick}>
            <X size={16} />
          </button>
        </div>
      ) : (
        <Legend layer={layer} unit={unit} values={values} />
      )}
      {hint && (
        <p className="mapHint" aria-hidden="true">
          Use two fingers to move the map
        </p>
      )}
      {(tileError || nearbyError) && (
        <span className="mapError" role="status">
          {navigator.onLine === false && 'Offline: '}
          {tileError ? 'Map tiles' : 'Nearby weather'}
          {tileError && nearbyError && ' and nearby weather'} unavailable
        </span>
      )}
      <small className="attribution">
        <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
      </small>
    </section>
  )
}
