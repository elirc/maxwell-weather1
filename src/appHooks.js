import { useState, useEffect, useRef, useCallback } from 'react'
import { get, save, themes, resolveTheme, valid, point } from './data'

// Theme: CSS follows prefers-color-scheme on its own before this runs; here the resolved theme
// is written to <html data-theme> so component styles can rely on it, and kept in sync with the
// operating system while the setting is System.
export const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const themeColors = { light: '#087a63', dark: '#151f1e' }
export const themeSetting = (v) => (themes.includes(v) ? v : 'System')
export function applyTheme(setting) {
  const theme = resolveTheme(setting, darkQuery.matches)
  document.documentElement.dataset.theme = theme
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const own = /dark/.test(meta.media) ? 'dark' : 'light'
    meta.content = themeColors[setting === 'System' ? own : theme]
  }
}

// Persisted setting. clean() repairs or rejects stored values; the setter accepts a value or an
// updater function that receives the latest value.
export function useSetting(id, initial, clean = (v) => v) {
  const [value, set] = useState(() => clean(get(id, initial)) ?? initial)
  const latest = useRef(value)
  latest.current = value
  const update = useCallback(
    (v) => {
      const next = typeof v === 'function' ? v(latest.current) : v
      latest.current = next
      save(id, next)
      set(next)
    },
    [id],
  )
  return [value, update]
}

// Why the browser could not give a position, in words that say what to do next.
export function locateError(e) {
  if (window.isSecureContext === false)
    return 'Location needs a secure (https) connection. Search for a place instead.'
  if (e?.code === 1)
    return 'Location access is blocked. Allow it in your browser settings or search for a place.'
  if (e?.code === 3) return 'Finding your location took too long. Try again or search for a place.'
  return 'Your device could not find its location. Check location services or search for a place.'
}

// One device position request at a time, shared by the search box and the welcome strip.
// locate(found, fail) calls found with a 'My location' point or fail with a message.
export function useLocate() {
  const [locating, setLocating] = useState(false)
  const locate = useCallback((found, fail) => {
    const stop = (text) => {
      setLocating(false)
      fail?.(text)
    }
    if (!navigator.geolocation) return stop('Location is not supported here. Search for a place.')
    setLocating(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords: c }) => {
        if (!valid(c.latitude, c.longitude))
          return stop('Your location is outside the Nigeria region. Search for a place instead.')
        setLocating(false)
        found(point(c.latitude, c.longitude, 'My location'))
      },
      (e) => stop(locateError(e)),
      { timeout: 10000, maximumAge: 120000 },
    )
  }, [])
  return { locating, locate }
}

// The install offer can arrive before React renders, so it is kept from the start.
let offer = null
const listeners = new Set()
const tell = () => listeners.forEach((f) => f(offer))
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  offer = e
  tell()
})
window.addEventListener('appinstalled', () => {
  offer = null
  tell()
})
// Returns an install() function while the browser offers to install the app, otherwise null.
export function useInstallPrompt() {
  const [event, setEvent] = useState(offer)
  useEffect(() => {
    listeners.add(setEvent)
    return () => listeners.delete(setEvent)
  }, [])
  if (!event) return null
  return async () => {
    try {
      event.prompt()
      await event.userChoice
    } catch {}
    // An offer can be used once; the browser sends a new one if the app is still installable.
    offer = null
    tell()
  }
}
