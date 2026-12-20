// Pure report and map-legend helpers. No JSX or CSS so plain node can test them.
import { fmt, previousPeriod, wat } from './data.js'

export const RAIN_DAY = 1 // mm; WMO convention for a rain day
const fields = ['temperature_2m_mean', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum']
const ok = Number.isFinite

export const today = () => wat().slice(0, 10)
export const convert = (v, unit) => (ok(v) ? (unit === '°F' ? v * 1.8 + 32 : v) : null)
// Differences scale without the 32° offset
export const convertDelta = (v, unit) => (ok(v) ? (unit === '°F' ? v * 1.8 : v) : null)
export const fixed = (v, digits = 1) => (ok(v) ? v.toFixed(digits) : '—')
export const dateLabel = (d) => fmt(d, { day: 'numeric', month: 'short', year: 'numeric' })
export const shortDate = (d) => fmt(d)
export const range = (a, b) => {
  if (a === b) return dateLabel(a)
  return (a.slice(0, 4) === b.slice(0, 4) ? fmt(a) : dateLabel(a)) + ' – ' + dateLabel(b)
}
// Compact span for outlook rows so five columns fit a phone: "18–24 Dec", "29 Dec – 4 Jan"
export function shortRange(a, b) {
  if (a === b) return fmt(a)
  return (a.slice(0, 7) === b.slice(0, 7) ? +a.slice(8) + '–' : fmt(a) + ' – ') + fmt(b)
}
export function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

// Statistics over the days that have values. Missing values are counted, never invented.
export function stats(days) {
  const has = (k) => days.filter((d) => ok(d[k]))
  const means = has('temperature_2m_mean'),
    highs = has('temperature_2m_max'),
    lows = has('temperature_2m_min'),
    rains = has('precipitation_sum')
  const pick = (list, k, better) =>
    list.reduce((best, d) => (!best || better(d[k], best[k]) ? d : best), null)
  const hot = pick(highs, 'temperature_2m_max', (a, b) => a > b),
    cool = pick(lows, 'temperature_2m_min', (a, b) => a < b),
    wet = pick(rains, 'precipitation_sum', (a, b) => a > b)
  const missing = days.filter((d) => fields.some((k) => !ok(d[k]))).length
  return {
    days: days.length,
    missing,
    mean: means.length ? means.reduce((s, d) => s + d.temperature_2m_mean, 0) / means.length : null,
    high: hot?.temperature_2m_max ?? null,
    highDay: hot?.time ?? null,
    low: cool?.temperature_2m_min ?? null,
    lowDay: cool?.time ?? null,
    rain: rains.length ? rains.reduce((s, d) => s + d.precipitation_sum, 0) : null,
    rainDays: rains.filter((d) => d.precipitation_sum >= RAIN_DAY).length,
    wettest: wet && wet.precipitation_sum > 0 ? { time: wet.time, rain: wet.precipitation_sum } : null,
  }
}

// Choose the days for a report. History uses completed days only (before today, WAT);
// forecasts start today so stale cached data does not show past days as forecast.
export function selectPeriod(all, { forecast, monthly, end = '', calendar = false, day }) {
  const now = day || today()
  const available = all.filter((d) => (forecast ? d.time >= now : d.time < now))
  const length = monthly ? 30 : 7
  if (!available.length) return { available, days: [], count: length, error: 'empty' }
  if (forecast) {
    const days = available.slice(0, length)
    return { available, days, count: length, missing: length - days.length }
  }
  const first = available[0].time,
    last = available.at(-1).time
  const cal = calendar ? previousPeriod(last, monthly) : null
  const count = cal?.count ?? length
  const endDate = cal?.end || end || last
  const min = available[Math.min(count, available.length) - 1].time
  const index = available.findIndex((d) => d.time === endDate)
  if (index < 0 || endDate < min) return { available, days: [], count, error: 'range', min, max: last }
  const start = addDays(endDate, 1 - count)
  const days = available.slice(Math.max(0, index - count + 1), index + 1)
  return {
    available,
    days,
    count,
    first,
    last,
    min,
    start,
    end: endDate,
    calendar: cal,
    missing: count - days.length,
    previous: preceding(available, start, count, cal ? monthly : null),
  }
}

// The period immediately before [start]: the previous calendar month/week when the report
// covers one, otherwise the same number of days. Only returned when complete.
export function preceding(available, start, count, calendarMonthly = null) {
  const before = addDays(start, -1)
  const p = calendarMonthly == null ? { end: before, count } : previousPeriod(before, calendarMonthly)
  const index = available.findIndex((d) => d.time === p.end)
  if (index < 0 || index - p.count + 1 < 0) return null
  const days = available.slice(index - p.count + 1, index + 1)
  if (days[0].time !== addDays(p.end, 1 - p.count)) return null
  const s = stats(days)
  return s.missing ? null : { days, stats: s, start: days[0].time, end: p.end }
}

export function compare(current, previous) {
  if (!current || !previous) return null
  const diff = (k) => (ok(current[k]) && ok(previous[k]) ? current[k] - previous[k] : null)
  return { mean: diff('mean'), rain: diff('rain'), rainDays: diff('rainDays') }
}

// Move a history period's end date by [days], kept between the first and last end dates the
// data allows. earlier/later say whether another step is possible from [end].
export function stepPeriod(end, days, { min, max }) {
  const next = addDays(end, days)
  return next < min ? min : next > max ? max : next
}
export const periodLimits = (end, { min, max }) => ({
  earlier: !!end && !!min && end > min,
  later: !!end && !!max && end < max,
})

// Short change lines for the stat tiles, e.g. "1.2° warmer than the previous week".
// [name] is the previous period as text ("October", "the previous 7 days").
// Short deltas for the summary tiles ("↑ 1.2° warmer", "↓ 5.1 mm"); the sentence below the tiles
// names the period they are compared with.
export function tileChange(change, unit) {
  const out = { mean: '', rain: '' }
  if (!change) return out
  const t = convertDelta(change.mean, unit)
  if (t != null)
    out.mean =
      Math.abs(t) < 0.05
        ? 'No change'
        : (t > 0 ? '↑ ' : '↓ ') + fixed(Math.abs(t)) + '° ' + (t > 0 ? 'warmer' : 'cooler')
  if (change.rain != null && Math.abs(change.rain) >= 0.05)
    out.rain = (change.rain > 0 ? '↑ ' : '↓ ') + fixed(Math.abs(change.rain)) + ' mm'
  return out
}

const feel = (mean) => (mean >= 29 ? 'hot' : mean >= 25 ? 'warm' : mean >= 20 ? 'mild' : 'cool')
function wetness(rain, days) {
  if (rain < 0.05) return 'dry'
  const perDay = rain / Math.max(1, days)
  return perDay < 1 ? 'mostly dry' : perDay < 4 ? 'showery' : 'wet'
}
const mm = (v) => (v >= 10 ? Math.round(v) : fixed(v)) + ' mm'

// One plain sentence for the top of a report: "A hot, dry week: highs to 35°C and no rain."
// options: unit, noun ("week", "month", "30 days"), ahead (forecasts), estimate (ensemble means).
export function headline(summary, change, options = {}) {
  const { unit = '°C', noun = 'period', ahead = false, estimate = false } = options
  if (!summary) return ''
  const words = []
  if (ok(summary.mean)) words.push(feel(summary.mean))
  if (ok(summary.rain)) words.push(wetness(summary.rain, summary.days))
  const t = convertDelta(change?.mean, unit)
  // "the one before" reads badly after a count: "30 days, cooler than the 30 days before"
  const before = ' than the ' + (/\d/.test(noun) ? noun : 'one') + ' before'
  const trend = t != null && Math.abs(t) >= 1 ? ', ' + (t > 0 ? 'warmer' : 'cooler') + before : ''
  const facts = []
  if (ok(summary.high)) facts.push('highs to ' + Math.round(convert(summary.high, unit)) + unit)
  if (ok(summary.rain))
    facts.push(
      summary.rain < 0.05
        ? 'no rain' + (ahead ? ' expected' : '')
        : (estimate ? 'about ' : '') + mm(summary.rain) + ' of rain',
    )
  if (!words.length && !facts.length) return ''
  const head = (words.length ? 'A ' + words.join(', ') + ' ' : 'The ') + noun
  return head + (ahead ? ' ahead' : '') + trend + (facts.length ? ': ' + facts.join(' and ') : '') + '.'
}

// The day with the highest value of [key] among [rows]; ties keep the first. null if none > floor.
export function peak(list, key, floor = -Infinity) {
  let best = null
  for (const r of list) if (ok(r[key]) && r[key] > floor && (!best || r[key] > best[key])) best = r
  return best
}

export function describeChange(change, unit) {
  if (!change) return ''
  const parts = []
  const t = convertDelta(change.mean, unit)
  if (t != null)
    parts.push(
      Math.abs(t) < 0.05
        ? 'same average temperature'
        : fixed(Math.abs(t)) + unit + (t > 0 ? ' warmer' : ' cooler') + ' on average',
    )
  if (change.rain != null)
    parts.push(
      Math.abs(change.rain) < 0.05
        ? 'same rainfall'
        : fixed(Math.abs(change.rain)) + ' mm ' + (change.rain > 0 ? 'more' : 'less') + ' rain',
    )
  if (change.rainDays)
    parts.push(
      Math.abs(change.rainDays) +
        (change.rainDays > 0 ? ' more' : ' fewer') +
        ' rain day' +
        (Math.abs(change.rainDays) === 1 ? '' : 's'),
    )
  return parts.join(', ')
}

// The 30-day outlook in 7-day blocks; the remainder forms a shorter final block.
export const chunk = (days, size = 7) =>
  Array.from({ length: Math.ceil(days.length / size) }, (_, i) =>
    days.slice(i * size, i * size + size),
  )

export function tableRows(sections, unit) {
  return sections
    .filter((g) => g.length)
    .map((group) => {
      const s = stats(group)
      return {
        start: group[0].time,
        end: group.at(-1).time,
        days: group.length,
        missing: s.missing,
        mean: convert(s.mean, unit),
        low: convert(s.low, unit),
        high: convert(s.high, unit),
        rain: s.rain,
      }
    })
}

// CSV cells are always quoted. Text starting with a formula trigger is prefixed with an
// apostrophe so spreadsheets show it as text (OWASP CSV injection). Plain numbers stay numbers.
export function csvCell(value) {
  if (value == null) return ''
  let text = String(value)
  if (!/^-?\d+(\.\d+)?$/.test(text) && /^\s*[=+\-@\t\r]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}
export const toCSV = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')

export function slug(text) {
  const s = String(text || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return s || 'location'
}
export const fileName = (place, kind, start, end) =>
  ['NaijaSky', slug(place.name), slug(kind), start, 'to', end].join('-') + '.csv'

const temperature = (v, unit) => (ok(v) ? fixed(v) + unit : '—')

export function csvRows(options) {
  const { place, title, kind, source, cached, unit, days, summary, rows, change, changeLabel } =
    options
  const headers = ['Start (WAT)', 'End (WAT)', 'Days', 'Mean ' + unit, 'Low ' + unit]
  headers.push('High ' + unit, 'Rain (mm)', 'Note')
  // Missing values stay empty so spreadsheets keep the columns numeric
  const n = (v) => (ok(v) ? fixed(v) : '')
  const line = (r) => [
    r.start,
    r.end,
    r.days,
    n(r.mean),
    n(r.low),
    n(r.high),
    n(r.rain),
    r.missing ? r.missing + ' day(s) missing' : '',
  ]
  const total = {
    ...summary,
    start: days[0].time,
    end: days.at(-1).time,
    days: days.length,
    mean: convert(summary.mean, unit),
    low: convert(summary.low, unit),
    high: convert(summary.high, unit),
  }
  return [
    ['NaijaSky', title],
    ['Location', place.name],
    ['Latitude', place.lat],
    ['Longitude', place.lon],
    ['Period', kind, days[0].time, days.at(-1).time],
    ['Source', source, 'https://open-meteo.com/'],
    ['Generated', wat().replace('T', ' ') + ' WAT', cached ? 'From cached data' : ''],
    ['Unit', unit],
    ...(summary.highDay ? [['Highest on', summary.highDay, temperature(total.high, unit)]] : []),
    ...(summary.lowDay ? [['Lowest on', summary.lowDay, temperature(total.low, unit)]] : []),
    ...(summary.wettest ? [['Wettest day', summary.wettest.time, fixed(summary.wettest.rain)]] : []),
    // Ensemble means rarely reach zero, so rain-day counts are meaningless for the outlook
    ...(kind.startsWith('Outlook') ? [] : [['Rain days (>= ' + RAIN_DAY + ' mm)', summary.rainDays]]),
    ...(summary.missing || days.length < (options.count || days.length)
      ? [['Incomplete', (options.count || days.length) - days.length + summary.missing, 'day(s)']]
      : []),
    ...(change ? [['Compared with ' + (changeLabel || 'previous period'), change]] : []),
    [],
    ['Summary'],
    headers,
    line(total),
    [],
    ['Breakdown'],
    headers,
    ...rows.map(line),
  ]
}

// A short plain-text summary for WhatsApp or SMS. Coordinates are left out on purpose.
export function summaryText(options) {
  const { place, heading, days, summary, unit, change, changeLabel, seasonal, count } = options
  const s = summary
  const lines = ['NaijaSky: ' + place.name, heading + ', ' + range(days[0].time, days.at(-1).time)]
  const t = [s.mean != null && 'Average ' + temperature(convert(s.mean, unit), unit)]
  if (s.highDay)
    t.push('high ' + temperature(convert(s.high, unit), unit) + ' (' + shortDate(s.highDay) + ')')
  if (s.lowDay)
    t.push('low ' + temperature(convert(s.low, unit), unit) + ' (' + shortDate(s.lowDay) + ')')
  lines.push(t.filter(Boolean).join(', '))
  if (s.rain != null) {
    let r = 'Rain ' + fixed(s.rain) + ' mm in total'
    if (!seasonal) r += ', ' + s.rainDays + ' rain day' + (s.rainDays === 1 ? '' : 's')
    if (s.wettest)
      r += ', wettest ' + shortDate(s.wettest.time) + ' (' + fixed(s.wettest.rain) + ' mm)'
    lines.push(r)
  }
  if (change) lines.push('Vs ' + (changeLabel || 'previous period') + ': ' + change)
  const missing = (count || days.length) - days.length + s.missing
  if (missing) lines.push('Incomplete: ' + missing + ' day(s) without data')
  lines.push(
    seasonal
      ? 'Regional outlook (ECMWF via Open-Meteo); local weather can differ.'
      : 'Model estimates from Open-Meteo; local weather can differ.',
  )
  return lines.join('\n')
}

// Axis ticks with a "nice" step so labels are round numbers.
export function ticks(min, max, target = 4) {
  if (!ok(min) || !ok(max)) return []
  if (max - min < 1e-9) {
    min -= 1
    max += 1
  }
  const raw = (max - min) / target
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)
  const lo = Math.floor(min / step) * step,
    hi = Math.ceil(max / step) * step
  const out = []
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(6))
  return out
}

// Map layer colour scales. Mid-tone colours stay legible over light tiles on either theme.
export const layerScales = {
  Temperature: {
    key: 'temperature_2m',
    domain: [12, 42],
    colours: ['#3d7fd1', '#2fb3a3', '#e8c13a', '#ef8a2f', '#d2433b'],
  },
  'Rain chance': {
    key: 'precipitation_probability',
    domain: [0, 100],
    colours: ['#a9c9e4', '#4f95d6', '#2a5fb8', '#5b3aa8'],
  },
  'Wind speed': {
    key: 'wind_speed_10m',
    domain: [0, 40],
    colours: ['#8fcf9c', '#e2c23c', '#e5772f', '#a8407c'],
  },
  Humidity: {
    key: 'relative_humidity_2m',
    domain: [0, 100],
    colours: ['#d6a85a', '#9cc58a', '#3ea7a0', '#2a6fa8'],
  },
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export function colourFor(layer, value) {
  const scale = layerScales[layer]
  if (!scale || !ok(value)) return null
  const [a, b] = scale.domain
  const t = Math.min(1, Math.max(0, (value - a) / (b - a))) * (scale.colours.length - 1)
  const i = Math.min(Math.floor(t), scale.colours.length - 2)
  const [c1, c2] = [rgb(scale.colours[i]), rgb(scale.colours[i + 1])]
  const mix = c1.map((c, k) => Math.round(c + (c2[k] - c) * (t - i)))
  return '#' + mix.map((c) => c.toString(16).padStart(2, '0')).join('')
}
