export const towns = [
  ['Abuja', 9.0579, 7.4951, 'Federal Capital Territory'],
  ['Lagos', 6.5244, 3.3792],
  ['Kano', 12.0022, 8.592],
  ['Port Harcourt', 4.8156, 7.0498, 'Rivers'],
  ['Ibadan', 7.3775, 3.947, 'Oyo'],
  ['Enugu', 6.4584, 7.5464],
  ['Kaduna', 10.51, 7.416],
  ['Jos', 9.8965, 8.8583, 'Plateau'],
  ['Minna', 9.6139, 6.5569, 'Niger'],
  ['Lokoja', 7.8023, 6.7333, 'Kogi'],
  ['Lafia', 8.49, 8.52, 'Nasarawa'],
  ['Ilorin', 8.4799, 4.5418, 'Kwara'],
  ['Makurdi', 7.7337, 8.5214, 'Benue'],
  ['Bauchi', 10.3158, 9.8442],
  ['Sokoto', 13.06, 5.24],
  ['Maiduguri', 11.83, 13.15, 'Borno'],
  ['Yola', 9.2, 12.49, 'Adamawa'],
  ['Jalingo', 8.89, 11.36, 'Taraba'],
  ['Gombe', 10.29, 11.17],
  ['Damaturu', 11.75, 11.96, 'Yobe'],
  ['Dutse', 11.76, 9.34, 'Jigawa'],
  ['Katsina', 12.99, 7.6],
  ['Gusau', 12.16, 6.66, 'Zamfara'],
  ['Birnin Kebbi', 12.45, 4.2, 'Kebbi'],
  ['Osogbo', 7.77, 4.56, 'Osun'],
  ['Abeokuta', 7.16, 3.35, 'Ogun'],
  ['Ado Ekiti', 7.62, 5.22, 'Ekiti'],
  ['Akure', 7.26, 5.2, 'Ondo'],
  ['Benin City', 6.34, 5.6, 'Edo'],
  ['Asaba', 6.21, 6.73, 'Delta'],
  ['Owerri', 5.49, 7.04, 'Imo'],
  ['Uyo', 5.04, 7.93, 'Akwa Ibom'],
  ['Calabar', 4.98, 8.34, 'Cross River'],
  ['Umuahia', 5.53, 7.49, 'Abia'],
  ['Awka', 6.21, 7.07, 'Anambra'],
  ['Abakaliki', 6.32, 8.11, 'Ebonyi'],
  ['Yenagoa', 4.92, 6.26, 'Bayelsa'],
  ['Zaria', 11.08, 7.71, 'Kaduna'],
  ['Kontagora', 10.4, 5.47, 'Niger'],
  ['Bida', 9.08, 6.01, 'Niger'],
  ['Kafanchan', 9.58, 8.29, 'Kaduna'],
  ['Keffi', 8.85, 7.87, 'Nasarawa'],
  ['Suleja', 9.18, 7.18, 'Niger'],
  ['Gwagwalada', 8.94, 7.09, 'Federal Capital Territory'],
  ['Okene', 7.55, 6.23, 'Kogi'],
  ['Biu', 10.61, 12.19, 'Borno'],
  ['Mubi', 10.27, 13.27, 'Adamawa'],
  ['Iseyin', 7.97, 3.6, 'Oyo'],
  ['Warri', 5.52, 5.75, 'Delta'],
].map(([name, lat, lon, state = name]) => ({ name, lat, lon, state }))

export const valid = (lat, lon) => lat >= 4 && lat <= 14.5 && lon >= 2 && lon <= 15
export const point = (lat, lon, name) => ({
  name: name || (+lat).toFixed(4) + '°N, ' + (+lon).toFixed(4) + '°E',
  lat: +(+lat).toFixed(5),
  lon: +(+lon).toFixed(5),
})
export const keyOf = (p) => p.lat + ',' + p.lon
// Accepts "9.2, 7.1", "9.2 7.1", "9.2N 7.1E", "9.2°N, 7.1°E" and the reverse "7.1E 9.2N".
// Southern or western values become negative and therefore fail the Nigeria check.
const num = String.raw`([-+]?\d+(?:\.\d+)?)\s*([NSEW]?)`
const pointPattern = new RegExp('^' + num + String.raw`(?:\s*[,;]\s*|\s+|(?<=[NSEW]))` + num + '$', 'i')
export const looksLikePoint = (q) => /^[-+]?\d[\d.,;\s°NSEWnsew+-]*$/.test(q.trim())
export function parsePoint(q) {
  const m = String(q).trim().replaceAll('°', ' ').match(pointPattern)
  if (!m) return
  const sign = (v, h) => (/[SW]/i.test(h) ? -v : +v)
  const axis = (h) => (!h ? '' : /[NS]/i.test(h) ? 'lat' : 'lon')
  const [a1, a2] = [axis(m[2]), axis(m[4])]
  if (a1 && a1 === a2) return
  let [lat, lon] = [sign(m[1], m[2]), sign(m[3], m[4])]
  if (a1 === 'lon' || a2 === 'lat') [lat, lon] = [lon, lat]
  if (valid(lat, lon)) return point(lat, lon)
}
export function get(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem('sky:' + key)) ?? fallback
  } catch {
    return fallback
  }
}
// Returns false when storage is unavailable or full so callers can evict and retry.
export function save(key, value) {
  try {
    localStorage.setItem('sky:' + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
const drop = (key) => {
  try {
    localStorage.removeItem('sky:' + key)
  } catch {}
}
// Keeps the most recent responses, evicting the oldest ones when the list is long or the
// browser storage quota is reached.
export function cacheResponse(url, entry, max = 30) {
  const list = get('recent', [])
  const keys = [url, ...(Array.isArray(list) ? list : []).filter((k) => k !== url)]
  while (keys.length > max) drop(keys.pop())
  while (!save(url, entry) && keys.length > 1) drop(keys.pop())
  save('recent', get(url, null) ? keys : keys.slice(1))
}
// Forgets every stored weather response (keys under sky:/) but keeps places and settings.
// Returns how many responses were removed.
export function clearResponses() {
  const keys = new Set([get('recent', [])].flat().filter((k) => typeof k === 'string'))
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k?.startsWith('sky:/')) keys.add(k.slice(4))
    }
  } catch {}
  for (const k of keys) drop(k)
  drop('recent')
  return keys.size
}
export const isPlace = (p) =>
  !!p &&
  typeof p.name === 'string' &&
  !!p.name.trim() &&
  [p.lat, p.lon].every(Number.isFinite) &&
  valid(p.lat, p.lon)
// Moves an item by delta places, returning a new array (unchanged at the ends).
export function shift(list, index, delta) {
  const to = index + delta
  if (index < 0 || to < 0 || to >= list.length) return list
  const next = [...list]
  next.splice(to, 0, ...next.splice(index, 1))
  return next
}
// Most recent first, without duplicates of the same coordinates.
export const remember = (list, p, max = 5) =>
  [p, ...list.filter((item) => keyOf(item) !== keyOf(p))].slice(0, max)
export const routes = ['overview', 'map', 'reports', 'saved']
// Shareable links look like #overview?lat=9.25&lon=7.12&name=Farm. Unknown routes fall back to
// the overview; coordinates outside the Nigeria region are ignored.
export function parseLink(hash) {
  const [route, ...query] = String(hash).replace(/^#\/?/, '').split('?')
  const page = Math.max(0, routes.indexOf(route))
  const params = new URLSearchParams(query.join('?'))
  const [lat, lon] = ['lat', 'lon'].map((k) => params.get(k)?.trim() || '')
  const ok = [lat, lon].every((v) => /^\d{1,2}(\.\d+)?$/.test(v)) && valid(+lat, +lon)
  const place = ok ? point(lat, lon, cleanName(params.get('name'))) : null
  return { page, route: routes[page], place }
}
// Names from shared links lose control, bidi and other invisible format characters and are cut
// to max characters without splitting a surrogate pair.
export function cleanName(text, max = 60) {
  const name = String(text ?? '').replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim()
  return [...name].slice(0, max).join('').trim()
}
export function linkFor(route, p) {
  const params = new URLSearchParams({ lat: p.lat, lon: p.lon })
  // A device's own position or the default coordinate label adds nothing for the recipient.
  if (!unnamed(p)) params.set('name', p.name)
  return '#' + route + '?' + params
}
export const themes = ['System', 'Light', 'Dark']
export const resolveTheme = (setting, prefersDark) =>
  setting === 'Dark' || (setting !== 'Light' && prefersDark) ? 'dark' : 'light'
// Short relative age such as "just now", "5 min ago", "3 h ago" or "2 days ago".
export function ago(at, now = Date.now()) {
  if (!Number.isFinite(at)) return ''
  const min = Math.max(0, Math.round((now - at) / 60000))
  if (min < 1) return 'just now'
  if (min < 60) return min + ' min ago'
  const h = Math.round(min / 60)
  if (h < 48) return h + ' h ago'
  return Math.round(h / 24) + ' days ago'
}
export function urlFor(type, places) {
  const ps = [places].flat()
  return (
    '/api/' +
    type +
    '?lat=' +
    ps.map((p) => p.lat).join(',') +
    '&lon=' +
    ps.map((p) => p.lon).join(',')
  )
}
// A failed response becomes an Error with the HTTP status and the server's own error text.
async function failure(res) {
  let text = ''
  try {
    text = (await res.json())?.error
  } catch {}
  const err = Error(typeof text === 'string' && text ? text : 'Data unavailable')
  err.status = res.status
  return err
}
export async function readJSON(url, signal) {
  const res = await fetch(url, { signal })
  if (!res.ok) throw await failure(res)
  return res.json()
}
// Like readJSON, but also returns how old the server says the data is: age is the number of
// seconds in the X-Data-Stale header (sent when the server could only give an expired copy),
// or null for fresh data.
export async function readFresh(url, signal) {
  const res = await fetch(url, { signal })
  if (!res.ok) throw await failure(res)
  const header = res.headers.get('X-Data-Stale')
  const age = header === null || header.trim() === '' ? NaN : Number(header)
  return { data: await res.json(), age: Number.isFinite(age) && age >= 0 ? age : null }
}
// What went wrong with a request, for people: offline, too many requests, a rejected place or
// the weather service. Aborted requests have no message.
export function errorText(err, online = true) {
  if (err?.name === 'AbortError') return ''
  if (!online) return 'You are offline. Check your connection and try again.'
  const status = err?.status
  if (status === 429) return 'Too many requests. Wait a minute and try again.'
  if (status === 400 && err.message && err.message !== 'Data unavailable') return err.message
  if (!status) return 'Could not reach NaijaSky. Check your connection and try again.'
  // The server explains a slow or busy weather service; keep those specific messages.
  if ((status === 502 || status === 504) && /took too long|busy/.test(err.message)) return err.message
  return 'The weather service is unavailable right now. Try again in a few minutes.'
}
// The closest town in the built-in list, with its distance in whole kilometres.
export function nearest(p) {
  if (!p || ![p.lat, p.lon].every(Number.isFinite)) return null
  const rad = Math.PI / 180
  const km = (t) => {
    const a =
      Math.sin(((t.lat - p.lat) * rad) / 2) ** 2 +
      Math.cos(p.lat * rad) * Math.cos(t.lat * rad) * Math.sin(((t.lon - p.lon) * rad) / 2) ** 2
    return 12742 * Math.asin(Math.min(1, Math.sqrt(a)))
  }
  let best = null
  for (const t of towns) {
    const d = km(t)
    if (!best || d < best.km) best = { ...t, km: d }
  }
  return { ...best, km: Math.round(best.km) }
}
// Words for a nearest() result: "Near Suleja" within 30 km, otherwise "85 km from Kano", so a
// distant town is not passed off as near.
export const nearText = (n) => (n.km <= 30 ? 'Near ' : n.km + ' km from ') + n.name
// A place shown by its coordinates or as the device position, rather than by a name.
export const unnamed = (p) => p.name === 'My location' || p.name === point(p.lat, p.lon).name
export function rows(source) {
  return source.time.map((time, i) =>
    Object.fromEntries(Object.keys(source).map((prop) => [prop, source[prop]?.[i]])),
  )
}
export const fmt = (date, options = { day: 'numeric', month: 'short' }) =>
  !date
    ? '—'
    : new Date(String(date).slice(0, 10) + 'T12:00Z').toLocaleDateString('en-GB', {
        timeZone: 'UTC',
        ...options,
      })
export const wat = () => new Date(Date.now() + 3600000).toISOString().slice(0, 16)
// Dates from the provider already use West Africa Time. Do calendar arithmetic
// on the date portion alone to avoid the viewer's timezone shifting the period.
export function previousPeriod(last, monthly) {
  const date = new Date(last + 'T00:00:00Z')
  date.setUTCDate(date.getUTCDate() + 1)
  if (monthly) date.setUTCDate(1)
  else date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  date.setUTCDate(date.getUTCDate() - 1)
  return { end: date.toISOString().slice(0, 10), count: monthly ? date.getUTCDate() : 7 }
}
export const clock = (t, short = false) => {
  if (typeof t !== 'string' || !t) return '—'
  const hr = Number(t.slice(11, 13))
  return (hr % 12 || 12) + (short ? '' : t.slice(13, 16)) + (hr < 12 ? ' AM' : ' PM')
}
export const temp = (v, unit) => (unit === '°F' ? v * 1.8 + 32 : v)
export const round = (v, suffix = '') => (Number.isFinite(v) ? Math.round(v) + suffix : '—')
export const degree = (v, unit, full = false) =>
  Number.isFinite(v) ? round(temp(v, unit), full ? unit : '°') : '—'
export const bearing = (angle) =>
  Number.isFinite(angle)
    ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(((Math.round(angle / 45) % 8) + 8) % 8)]
    : '—'
export const uvLabel = (value) =>
  value < 3
    ? 'Low'
    : value < 6
      ? 'Moderate'
      : value < 8
        ? 'High'
        : value < 11
          ? 'Very high'
          : 'Extreme'
// WMO weather interpretation codes as used by Open-Meteo.
export const condition = (code, day = 1) => {
  if (!Number.isFinite(code) || code < 0) return 'Unavailable'
  if (code === 0) return day ? 'Sunny' : 'Clear sky'
  if (code === 1) return day ? 'Mostly sunny' : 'Mostly clear'
  if (code === 2) return 'Partly cloudy'
  if (code === 3) return 'Overcast'
  if (code < 50) return 'Foggy'
  if (code < 56) return 'Drizzle'
  if (code < 60) return 'Freezing drizzle'
  if (code === 61) return 'Light rain'
  if (code === 63) return 'Rain'
  if (code === 66 || code === 67) return 'Freezing rain'
  if (code < 70) return 'Heavy rain'
  if (code < 80) return 'Snow'
  if (code === 80 || code === 81) return 'Rain showers'
  if (code === 82) return 'Heavy showers'
  if (code < 90) return 'Snow showers'
  if (code > 95) return 'Thunderstorms with hail'
  return 'Thunderstorms'
}
export function summarise(days) {
  if (
    !days.length ||
    days.some((d) =>
      ['temperature_2m_mean', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum'].some(
        (k) => !Number.isFinite(d[k]),
      ),
    )
  )
    return null
  const mean = days.reduce((s, d) => s + d.temperature_2m_mean, 0) / days.length
  const high = Math.max(...days.map((d) => d.temperature_2m_max))
  const low = Math.min(...days.map((d) => d.temperature_2m_min))
  const rain = days.reduce((s, d) => s + d.precipitation_sum, 0)
  return { mean, high, low, rain }
}
