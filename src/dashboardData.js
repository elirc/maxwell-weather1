// Pure derivations for the overview cards. Times are provider strings in WAT
// ('YYYY-MM-DDTHH:MM'); compare them as text and never through the viewer's timezone.
import { temp, clock, uvLabel, fmt, degree, condition } from './data.js'

const num = Number.isFinite
const text = (t) => (typeof t === 'string' ? t : '')
const isDate = (t) => /^\d{4}-\d\d-\d\d/.test(text(t))
export const hourKey = (t) => text(t).slice(0, 13)
export const dateOf = (t) => text(t).slice(0, 10)
const maxBy = (list, f) =>
  list.reduce((best, r) => (num(f(r)) && (!best || f(r) > f(best)) ? r : best), null)
const minBy = (list, f) => maxBy(list, (r) => (num(f(r)) ? -f(r) : null))

// Column arrays to rows, tolerating missing, null or short columns in a partial payload.
// Rows without a provider date ('YYYY-MM-DD…') are dropped, so later code can format times.
export function table(source) {
  const time = Array.isArray(source?.time) ? source.time : []
  const cols = Object.entries(source || {}).filter(([, v]) => Array.isArray(v))
  return time
    .map((_, i) => Object.fromEntries(cols.map(([k, v]) => [k, v[i]])))
    .filter((r) => isDate(r.time))
}

// Pages of `size` hours start at 0, size, 2·size, … and the last one ends on the final hour.
export function paging(offset, total, size = 8) {
  const last = Math.max(0, total - size)
  const at = Math.min(Math.max(0, Math.round(offset) || 0), last)
  return { at, last, page: Math.ceil(at / size) + 1, count: Math.ceil(last / size) + 1 }
}
// Offset of the next (dir 1) or previous (dir -1) page.
export function turn(offset, dir, total, size = 8) {
  const { at, last } = paging(offset, total, size)
  if (dir < 0) return Math.max(0, (Math.ceil(at / size) - 1) * size)
  return Math.min(last, (Math.floor(at / size) + 1) * size)
}
// Arrow key on hour `i` of the page at `offset`: the page and index that take focus next, or
// null before the first or after the last hour.
export function hourStep(offset, i, dir, total, size = 8) {
  const { at } = paging(offset, total, size)
  const target = at + i + dir
  if (target < 0 || target >= total) return null
  const next = target < at || target >= at + size ? turn(at, dir, total, size) : at
  return { at: next, index: target - next }
}
// A sideways swipe of at least `min` px that is clearly more horizontal than vertical: 1 shows
// later hours (the finger moved left), -1 earlier ones and 0 means it was not a swipe.
export function swipe(dx, dy, min = 40) {
  if (!num(dx) || !num(dy) || Math.abs(dx) < min || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0
  return dx < 0 ? 1 : -1
}

// Hourly rows from the current WAT hour onward. The first row takes the observed
// current conditions when they belong to that hour (keeping the row's own time, since
// observations are stamped every 15 minutes). Stale data keeps every row.
export function upcoming(weather, now) {
  const all = table(weather?.hourly)
  const key = hourKey(now)
  const start = all.findIndex((r) => hourKey(r.time) >= key)
  const list = start < 0 ? all : all.slice(start)
  const c = weather?.current
  if (list.length && c?.time && hourKey(c.time) === hourKey(list[0].time))
    list[0] = { ...list[0], ...c, time: list[0].time }
  return { list, live: !!list.length && hourKey(list[0].time) === key }
}

export const metrics = {
  Temperature: (r, unit) => (num(r.temperature_2m) ? temp(r.temperature_2m, unit) : null),
  Rain: (r) => (num(r.precipitation_probability) ? r.precipitation_probability : null),
  Wind: (r) => (num(r.wind_speed_10m) ? r.wind_speed_10m : null),
}

// Vertical scale for the hourly chart. Flat temperatures sit mid-chart.
export function chartScale(values, mode) {
  const nums = values.filter(num)
  if (!nums.length) return null
  if (mode === 'Rain') return { min: 0, max: 100 }
  const lo = Math.min(...nums),
    hi = Math.max(...nums)
  if (mode !== 'Temperature') return { min: 0, max: Math.max(hi, 3) }
  if (hi - lo >= 3) return { min: lo, max: hi }
  return { min: (lo + hi) / 2 - 1.5, max: (lo + hi) / 2 + 1.5 }
}
export const plotY = (v, s) => (num(v) && s ? 108 - ((v - s.min) / (s.max - s.min)) * 72 : null)

// Smooth line and area paths over column centres, broken where values are missing.
export function linePaths(ys, step = 100, floor = 150) {
  const segments = []
  let run = []
  ys.forEach((y, i) => {
    if (num(y)) run.push([step * i + step / 2, y])
    else if (run.length) {
      segments.push(run)
      run = []
    }
  })
  if (run.length) segments.push(run)
  return segments.map((pts) => {
    const line = pts
      .map(([x, y], i) =>
        i ? `C${x - step / 2} ${pts[i - 1][1]} ${x - step / 2} ${y} ${x} ${y}` : `M${x} ${y}`,
      )
      .join(' ')
    return { line, area: `${line} V${floor} H${pts[0][0]} Z`, single: pts.length === 1 }
  })
}

const valueText = (v, mode, unit) =>
  Math.round(v) + (mode === 'Temperature' ? unit : mode === 'Rain' ? '%' : ' km/h')

// Text alternative for the chart on one page of hours.
export function describe(list, values, mode, unit) {
  if (!list.length) return ''
  const pts = list.map((r, i) => ({ r, v: values[i] })).filter((p) => num(p.v))
  const span = clock(list[0].time, true) + ' to ' + clock(list.at(-1).time, true)
  const name = { Temperature: 'Temperature', Rain: 'Rain chance', Wind: 'Wind speed' }[mode]
  if (!pts.length) return `${name} unavailable from ${span}.`
  const hi = maxBy(pts, (p) => p.v),
    lo = minBy(pts, (p) => p.v)
  const at = (p) => valueText(p.v, mode, unit) + ' at ' + clock(p.r.time, true)
  if (mode === 'Rain')
    return hi.v < 0.5 ? `${name} ${span}: 0% throughout.` : `${name} ${span}: highest ${at(hi)}.`
  return `${name} ${span}: lowest ${at(lo)}, highest ${at(hi)}.`
}

// Heading for a page of hours, e.g. 'Friday 18 Dec' or 'Fri 18 – Sat 19 Dec'.
export function pageLabel(first, last) {
  if (!first) return ''
  const a = dateOf(first.time),
    b = dateOf((last || first).time)
  if (a === b) return fmt(a, { weekday: 'long', day: 'numeric', month: 'short' })
  const sameMonth = a.slice(0, 7) === b.slice(0, 7)
  return (
    fmt(a, { weekday: 'short', day: 'numeric', ...(sameMonth ? {} : { month: 'short' }) }) +
    ' – ' +
    fmt(b, { weekday: 'short', day: 'numeric', month: 'short' })
  )
}

export const hourWord = (t) => {
  const h = Number(t.slice(11, 13))
  return h === 12 ? 'noon' : h === 0 ? 'midnight' : clock(t, true)
}
const wet = (code) => (code >= 51 && code <= 67) || code >= 80

// One plain-language line about the rest of today, or about the next 12 hours once fewer
// than four hours of today remain (from 9 PM).
export function glance(weather, unit, now) {
  const { list, live } = upcoming(weather, now)
  if (!live) return ''
  const first = list[0]
  const today = list.filter((r) => dateOf(r.time) === dateOf(first.time))
  const night = today.length < 4,
    win = night ? list.slice(0, 12) : today
  const when = (r) => (r === first ? 'now' : 'around ' + hourWord(r.time))
  const deg = (v) => Math.round(temp(v, unit)) + '°'
  const parts = []
  const chance = (r) => r.precipitation_probability
  const likely = win.find((r) => chance(r) >= 60),
    peakRain = maxBy(win, chance)
  if (wet(first.weather_code)) parts.push('rain now')
  // A high chance this hour under a dry sky is a possibility, not rain falling now.
  else if (likely === first) parts.push('rain possible (' + Math.round(chance(first)) + '%)')
  else if (likely) parts.push('rain likely ' + when(likely))
  else if (peakRain && chance(peakRain) >= 30)
    parts.push(Math.round(chance(peakRain)) + '% chance of rain ' + when(peakRain))
  else if (win.every((r) => num(chance(r))))
    parts.push(night ? 'dry overnight' : 'dry for the rest of today')
  const t = (r) => r.temperature_2m
  const hot = maxBy(win, t),
    cool = minBy(win, t)
  if (!night && hot && hot !== first && num(t(first)) && t(hot) >= t(first) + 1)
    parts.push('hottest ' + when(hot) + ' at ' + deg(t(hot)))
  else if (cool && cool !== first && num(t(first)) && t(cool) <= t(first) - 1)
    parts.push('cooling to ' + deg(t(cool)) + ' ' + when(cool))
  const windy = maxBy(win, (r) => r.wind_speed_10m)
  if (windy && windy.wind_speed_10m >= 30)
    parts.push('windy ' + when(windy) + ' (' + Math.round(windy.wind_speed_10m) + ' km/h)')
  const c = weather?.current || {}
  if (c.visibility < 5000 && !wet(c.weather_code) && c.weather_code !== 45 && c.weather_code !== 48)
    parts.push('hazy, visibility ' + km(c.visibility))
  const sunny = maxBy(
    win.filter((r) => r.is_day !== 0),
    (r) => r.uv_index,
  )
  if (sunny && sunny.uv_index >= 8)
    parts.push(uvLabel(Math.round(sunny.uv_index)).toLowerCase() + ' UV ' + when(sunny))
  const text = parts.slice(0, 3).join(', ')
  return text && text[0].toUpperCase() + text.slice(1) + '.'
}

export function dayIndex(times, now) {
  const i = Array.isArray(times) ? times.indexOf(dateOf(now)) : -1
  return i < 0 ? 0 : i
}
// Weather code for today's row: the most severe code over the hours still to come today, so a
// cloudy night that has passed does not contradict a sunny afternoon. Falls back to the daily code.
export function todayCode(weather, now, fallback) {
  const today = dateOf(now)
  const codes = upcoming(weather, now)
    .list.filter((r) => dateOf(r.time) === today)
    .map((r) => r.weather_code)
  return codes.length && codes.every(num) ? Math.max(...codes) : fallback
}
export const dayLabel = (date, now) =>
  date === dateOf(now) ? 'Today' : fmt(date, { weekday: 'short', day: 'numeric' })

// "Updated" time of the current conditions: the clock today, with the date on other days.
// Empty when the observation time is missing or malformed.
export function updatedText(time, now) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(text(time))) return ''
  return (dateOf(time) === dateOf(now) ? '' : fmt(time) + ', ') + clock(time)
}

// One or two short sentences about the coming days, e.g. "Warmest Wed (34°). Rain most likely
// Mon (70%)." A sentence is left out when its column has gaps; '' when nothing can be said.
export function weekSummary(days, unit, now) {
  const list = (Array.isArray(days) ? days : []).filter((d) => isDate(d?.time))
  if (list.length < 2) return ''
  const name = (d) => (d.time === dateOf(now) ? 'today' : fmt(d.time, { weekday: 'short' }))
  const out = []
  const high = (d) => d.temperature_2m_max
  if (list.every((d) => num(high(d)))) {
    const hot = maxBy(list, high),
      cool = minBy(list, high)
    out.push(
      high(hot) - high(cool) < 1
        ? 'Highs near ' + degree(high(hot), unit) + ' every day.'
        : 'Warmest ' + name(hot) + ' (' + degree(high(hot), unit) + ').',
    )
  }
  const chance = (d) => d.precipitation_probability_max
  if (list.every((d) => num(chance(d)))) {
    const wet = maxBy(list, chance),
      pct = Math.round(chance(wet))
    if (pct >= 50) out.push('Rain most likely ' + name(wet) + ' (' + pct + '%).')
    else if (pct >= 20) out.push('Small chance of rain, highest ' + name(wet) + ' (' + pct + '%).')
    else out.push('Rain unlikely.')
  }
  return out.join(' ')
}

const minutes = (t) => (text(t) ? Date.parse(t.slice(0, 16) + 'Z') / 60000 : NaN)
export function duration(mins) {
  if (!num(mins) || mins < 0) return '—'
  const total = Math.round(mins),
    h = Math.floor(total / 60),
    m = total % 60
  return h ? h + ' h' + (m ? ' ' + m + ' min' : '') : m + ' min'
}
export const daylight = (rise, set) => duration(minutes(set) - minutes(rise))

// Where the sun is between today's sunrise and sunset. Phase is null when the
// times are missing or belong to another day (stale data).
export function sunState(rise, set, now) {
  const r = minutes(rise),
    s = minutes(set),
    n = minutes(now)
  if (!num(r) || !num(s) || s <= r) return null
  const length = s - r
  if (dateOf(rise) !== dateOf(now) || !num(n)) return { length, phase: null, progress: null }
  if (n < r) return { length, phase: 'before', progress: 0, left: r - n }
  if (n >= s) return { length, phase: 'after', progress: 1, left: 0 }
  return { length, phase: 'day', progress: (n - r) / length, left: s - n }
}
// Point on the sun arc (an upper half-ellipse) for progress 0..1.
export function arcPoint(progress, cx = 110, cy = 84, rx = 94, ry = 66) {
  const a = Math.PI * (1 - Math.min(1, Math.max(0, progress)))
  return [+(cx + rx * Math.cos(a)).toFixed(2), +(cy - ry * Math.sin(a)).toFixed(2)]
}

const points = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
]
export function compass(deg) {
  if (!num(deg)) return null
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8
  return { name: points[i], short: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][i] }
}
export const windWord = (kmh) =>
  !num(kmh)
    ? ''
    : kmh < 2
      ? 'Calm'
      : kmh < 12
        ? 'Light'
        : kmh < 29
          ? 'Moderate'
          : kmh < 39
            ? 'Breezy'
            : kmh < 50
              ? 'Strong'
              : 'Gale'
export const dewWord = (c) =>
  !num(c)
    ? ''
    : c < 10
      ? 'Dry'
      : c < 16
        ? 'Comfortable'
        : c < 21
          ? 'Humid'
          : c < 24
            ? 'Very humid'
            : 'Oppressive'
export const cloudWord = (pct) =>
  !num(pct)
    ? ''
    : pct < 20
      ? 'Clear'
      : pct < 50
        ? 'Partly cloudy'
        : pct < 85
          ? 'Mostly cloudy'
          : 'Overcast'
export const pressureWord = (hpa) =>
  !num(hpa) ? '' : hpa < 1009 ? 'Low' : hpa > 1017 ? 'High' : 'Normal'
export function km(m) {
  if (!num(m)) return '—'
  return (m < 9950 ? +(m / 1000).toFixed(1) : Math.round(m / 1000)) + ' km'
}
export const visibilityWord = (m, humidity) =>
  !num(m)
    ? ''
    : m < 1000
      ? 'Very poor'
      : m < 4000
        ? 'Poor'
        : m < 10000
          ? humidity < 50
            ? 'Hazy'
            : 'Moderate'
          : 'Good'
export function mm(v) {
  if (!num(v)) return '—'
  return (v >= 10 ? Math.round(v) : +v.toFixed(1)) + ' mm'
}

// [start, length] runs of true flags, e.g. consecutive night hours.
export function runs(flags) {
  const out = []
  flags.forEach((flag, i) => {
    const last = out.at(-1)
    if (!flag) return
    if (last && last[0] + last[1] === i) last[1]++
    else out.push([i, 1])
  })
  return out
}

// Accessible names for hour and day buttons.
export function hourText(r, unit, isNow, now) {
  const day = dateOf(r.time) === dateOf(now) ? '' : ' ' + fmt(r.time, { weekday: 'long' })
  const bits = [condition(r.weather_code, r.is_day)]
  if (num(r.temperature_2m)) bits.unshift(degree(r.temperature_2m, unit, true))
  if (num(r.precipitation_probability))
    bits.push(Math.round(r.precipitation_probability) + '% chance of rain')
  if (num(r.wind_speed_10m)) bits.push('wind ' + Math.round(r.wind_speed_10m) + ' km/h')
  if (num(r.wind_gusts_10m)) bits.push('gusts ' + Math.round(r.wind_gusts_10m) + ' km/h')
  return (isNow ? 'Now' : clock(r.time, true) + day) + ': ' + bits.join(', ')
}
export function dayText(d, unit, now) {
  const name =
    d.time === dateOf(now)
      ? 'Today'
      : fmt(d.time, { weekday: 'long', day: 'numeric', month: 'long' })
  const bits = [condition(d.weather_code)]
  if (num(d.temperature_2m_max)) bits.push('high ' + degree(d.temperature_2m_max, unit, true))
  if (num(d.temperature_2m_min)) bits.push('low ' + degree(d.temperature_2m_min, unit, true))
  if (num(d.precipitation_probability_max))
    bits.push(Math.round(d.precipitation_probability_max) + '% chance of rain')
  return name + ': ' + bits.join(', ')
}

// Position of a day's low–high bar inside the shared range, in percent.
export function trackSpan(lo, hi, min, max) {
  if (![lo, hi, min, max].every(num)) return null
  const range = max - min || 1
  return { left: (100 * (lo - min)) / range, right: (100 * (max - hi)) / range }
}
export function tempRange(days) {
  const lows = days.map((d) => d.temperature_2m_min).filter(num),
    highs = days.map((d) => d.temperature_2m_max).filter(num)
  return lows.length && highs.length ? { min: Math.min(...lows), max: Math.max(...highs) } : null
}
