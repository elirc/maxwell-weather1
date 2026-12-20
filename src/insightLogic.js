// Pure derivations for the advisory and air quality cards. No JSX or CSS so plain node can test it.
import { degree, wat, fmt, clock, uvLabel } from './data.js'

export const SEVERITY = { warning: 3, watch: 2, info: 1 }
export const severityLabel = { warning: 'Warning', watch: 'Watch', info: 'Info' }
// Advisories look at today and the next three days: hazard timing further out is unreliable.
export const HORIZON = 4

const DAY = 86400000
const addDays = (date, n) =>
  new Date(Date.parse(date + 'T00:00Z') + n * DAY).toISOString().slice(0, 10)
const num = (v) => (Number.isFinite(v) ? v : null)
// Comparisons treat null as missing (plain `null <= 20` is true).
const atMost = (v, max) => num(v) != null && v <= max
const level = (v, steps) => (v == null ? null : (steps.find(([min]) => v >= min)?.[1] ?? null))
const below = (v, steps) => (v == null ? null : (steps.find(([max]) => v <= max)?.[1] ?? null))
const higher = (a, b) => ((SEVERITY[a] || 0) >= (SEVERITY[b] || 0) ? a : b)
const extreme = (list, key, low = false) =>
  list.reduce((best, x) => {
    const v = num(x[key])
    return v != null && (best == null || (low ? v < best : v > best)) ? v : best
  }, null)
const total = (list, key) => {
  const vals = list.map((x) => num(x[key])).filter((v) => v != null)
  return vals.length ? vals.reduce((s, v) => s + v, 0) : null
}
const column = (source, i) =>
  Object.fromEntries(Object.keys(source).map((k) => [k, source[k]?.[i]]))
// Readings stamped within two hours of now; older cached ones must not be described as "now".
const fresh = (t, now) =>
  typeof t === 'string' && Math.abs(Date.parse(now + 'Z') - Date.parse(t + 'Z')) <= 7200000
// "Likely"/"expected" only at a 60 % chance or more (the NWS "likely" band), else "possible".
const sure = (pop) => pop != null && pop >= 60

// One record per date: the remaining hourly samples when the hourly forecast covers the whole
// date, otherwise the daily summary. Past hours and dates are dropped so cached data stays honest.
// Hourly records also carry that date's daily row (`daily`) for totals such as rain.
export function periods(weather, now = wat()) {
  const today = now.slice(0, 10),
    first = now.slice(0, 13) + ':00'
  const hourly = weather?.hourly || {},
    daily = weather?.daily || {}
  const times = Array.isArray(hourly.time) ? hourly.time : []
  const full = new Set(times.filter((t) => t.slice(11, 13) === '23').map((t) => t.slice(0, 10)))
  const out = []
  for (let n = 0; n < HORIZON; n++) {
    const date = addDays(today, n)
    const i = Array.isArray(daily.time) ? daily.time.indexOf(date) : -1
    if (full.has(date)) {
      const hours = times
        .map((time, k) => (time.startsWith(date) && time >= first ? column(hourly, k) : null))
        .filter(Boolean)
      if (hours.length) {
        out.push({ date, n, hours, daily: i >= 0 ? column(daily, i) : {} })
        continue
      }
    }
    if (i >= 0) out.push({ date, n, day: column(daily, i) })
  }
  return out
}

// Thresholds (model values, so deliberately conservative):
// - Heat: feels-like (apparent temperature) >= 38 °C watch, >= 42 °C warning. These sit in the
//   NWS heat index "extreme caution" (32-39 °C) and "danger" (39-51 °C) bands. Beyond the hourly
//   window only the air temperature exists: >= 40 °C watch, >= 43 °C warning, the range NiMet
//   heat-wave outlooks highlight for the north.
// - Rain: >= 30 mm in a day watch (flash flooding in poorly drained towns), >= 60 mm warning
//   (close to the WMO/IMD "heavy rain" class of ~64 mm/day), or any hour >= 20 mm (watch).
//   A day's figure is its daily precipitation_sum; for today it is the rain still to come in
//   the remaining hours, never more than that daily sum.
// - Thunderstorms: WMO codes 95-99 with a rain chance of at least 30 %; 96/99 (hail) warning.
// - Wind: gusts when the forecast has them: >= 60 km/h watch (loose roofing and branches),
//   >= 90 km/h warning (damage to buildings; the gust level of orange wind warnings in Europe).
//   Without gusts, sustained 10 m wind: >= 40 km/h watch (Beaufort 6), >= 62 km/h warning
//   (Beaufort 8, gale).
// - UV (today and tomorrow): WHO index 8-10 "very high" info, >= 11 "extreme" watch.
// - Fog / visibility: visibility < 1 km (the WMO fog limit) watch, <= 400 m warning (dense fog
//   advisory level), or fog codes 45/48 in the hourly forecast (watch).
// - Dry air (hourly window): relative humidity <= 20 % info, <= 10 % watch. Typical of harmattan.
// - Cold nights: temperature <= 12 °C info, <= 7 °C watch (Jos Plateau, the north in harmattan).
const WINDS = [
  [62, 'warning'],
  [40, 'watch'],
]
const GUSTS = [
  [90, 'warning'],
  [60, 'watch'],
]
// Rain still to come on a date with hourly data: the daily sum for a whole day, the remaining
// hours for today (capped by the daily sum), and never less than the wettest single hour.
function rainLeft(p) {
  const left = total(p.hours, 'precipitation'),
    day = num(p.daily?.precipitation_sum),
    burst = extreme(p.hours, 'precipitation')
  const whole = p.hours[0].time.endsWith('T00:00')
  const sum = day == null ? left : whole || left == null ? day : Math.min(left, day)
  return burst != null && (sum == null || burst > sum) ? burst : sum
}
const rules = [
  {
    id: 'storm',
    icon: 'storm',
    test(p) {
      const ok = (code, pop) => code >= 95 && (num(pop) == null || pop >= 30)
      if (p.hours) {
        const at = p.hours.filter((h) => ok(h.weather_code, h.precipitation_probability))
        if (!at.length) return null
        const hail = at.some((h) => h.weather_code > 95)
        return {
          severity: hail ? 'warning' : 'watch',
          value: extreme(at, 'precipitation_probability'),
          hail,
          at: at.map((h) => h.time),
        }
      }
      const d = p.day
      if (!ok(d.weather_code, d.precipitation_probability_max)) return null
      const hail = d.weather_code > 95
      return {
        severity: hail ? 'warning' : 'watch',
        value: num(d.precipitation_probability_max),
        hail,
      }
    },
    title: (x) => (x.hail ? 'Thunderstorms with hail' : 'Thunderstorms'),
    text: (x, when) =>
      'Thunderstorms are ' +
      (sure(x.value) ? 'likely ' : 'possible ') +
      when +
      (x.value != null ? ' (' + Math.round(x.value) + '% chance of rain).' : '.'),
    tip: () => 'Go indoors when you hear thunder and keep away from tall trees and poles.',
  },
  {
    id: 'rain',
    icon: 'rain',
    test(p) {
      const sum = p.hours ? rainLeft(p) : num(p.day.precipitation_sum)
      const burst = p.hours ? extreme(p.hours, 'precipitation') : null
      const severity = higher(
        level(sum, [
          [60, 'warning'],
          [30, 'watch'],
        ]),
        level(burst, [[20, 'watch']]),
      )
      if (!SEVERITY[severity]) return null
      const pop = p.hours
        ? extreme(p.hours, 'precipitation_probability')
        : num(p.day.precipitation_probability_max)
      const at = p.hours?.filter((h) => h.precipitation >= 1).map((h) => h.time)
      return { severity, value: sum, burst: burst >= 20 ? burst : null, pop, at }
    },
    title: (x) => (x.severity === 'warning' ? 'Flood risk' : 'Heavy rain'),
    // A night that crosses midnight is one period, so its rain is both dates added together.
    text: (x, when, unit, c, days, hits) =>
      (days > 1 ? 'Up to ' : 'About ') +
      Math.round(days > 1 ? x.value : hits.reduce((s, h) => s + h.value, 0)) +
      ' mm of rain ' +
      (days > 1 ? 'a day ' : '') +
      (sure(x.pop) ? 'is expected ' : 'is possible ') +
      when +
      (x.burst ? ', with up to ' + Math.round(x.burst) + ' mm in an hour' : '') +
      (x.pop != null ? ' (' + Math.round(x.pop) + '% chance)' : '') +
      '.',
    tip: (x) =>
      x.severity === 'warning'
        ? 'Never walk or drive through floodwater, and move valuables off the floor.'
        : 'Expect flooded roads, and never cross flowing water.',
  },
  {
    id: 'heat',
    icon: 'heat',
    test(p) {
      if (p.hours) {
        const v = extreme(p.hours, 'apparent_temperature')
        const severity = level(v, [
          [42, 'warning'],
          [38, 'watch'],
        ])
        const at = p.hours.filter((h) => h.apparent_temperature >= 38).map((h) => h.time)
        return severity && { severity, value: v, feels: true, at }
      }
      const v = num(p.day.temperature_2m_max)
      const severity = level(v, [
        [43, 'warning'],
        [40, 'watch'],
      ])
      return severity && { severity, value: v }
    },
    title: (x) => (x.severity === 'warning' ? 'Dangerous heat' : 'Heat stress'),
    text: (x, when, unit) =>
      (x.feels ? 'Feels-like temperatures reach ' : 'Highs reach ') +
      degree(x.value, unit, true) +
      ' ' +
      when +
      '.',
    tip: () => 'Drink water often, rest in the shade from noon to 4 PM and check on older people.',
  },
  {
    id: 'wind',
    icon: 'wind',
    test(p) {
      const gust = p.hours
        ? p.hours.some((h) => num(h.wind_gusts_10m) != null)
        : num(p.day.wind_gusts_10m_max) != null
      const steps = gust ? GUSTS : WINDS,
        key = gust ? 'wind_gusts_10m' : 'wind_speed_10m'
      const v = p.hours ? extreme(p.hours, key) : num(p.day[key + '_max'])
      const severity = level(v, steps)
      const at = p.hours?.filter((h) => h[key] >= steps.at(-1)[0]).map((h) => h.time)
      return severity && { severity, value: v, gust, at }
    },
    title: (x) => (x.severity === 'warning' ? 'Damaging winds' : 'Strong wind'),
    text: (x, when) =>
      (x.gust ? 'Gusts' : 'Winds') +
      ' up to ' +
      Math.round(x.value) +
      ' km/h are expected ' +
      when +
      '.',
    tip: () => 'Secure roofing sheets and loose objects, and take care on motorcycles.',
  },
  {
    id: 'uv',
    icon: 'uv',
    test(p) {
      if (p.n > 1) return null
      const raw = p.hours ? extreme(p.hours, 'uv_index') : num(p.day.uv_index_max)
      const v = raw == null ? null : Math.round(raw)
      const severity = level(v, [
        [11, 'watch'],
        [8, 'info'],
      ])
      const at = p.hours?.filter((h) => h.uv_index >= 7.5).map((h) => h.time)
      return severity && { severity, value: v, at }
    },
    title: (x) => (x.severity === 'watch' ? 'Extreme UV' : 'Very high UV'),
    text: (x, when) =>
      'The UV index peaks at ' +
      x.value +
      ' (' +
      uvLabel(x.value).toLowerCase() +
      ') ' +
      when +
      '.',
    tip: () => 'Seek shade around midday and wear a hat and sunscreen.',
  },
  {
    id: 'fog',
    icon: 'fog',
    now(c) {
      const v = num(c?.visibility)
      const severity = below(v, [
        [400, 'warning'],
        [999.99, 'watch'],
      ])
      const fog = c?.weather_code === 45 || c?.weather_code === 48 || c?.relative_humidity_2m >= 90
      // Dry air with poor visibility and no rain points to harmattan dust.
      const haze = !fog && atMost(c?.relative_humidity_2m, 49.9) && !(c?.weather_code >= 50)
      return severity && { severity, value: v, fog, haze, now: true }
    },
    test(p) {
      const at = (p.hours || []).filter((h) => h.weather_code === 45 || h.weather_code === 48)
      if (!p.hours && (p.day.weather_code === 45 || p.day.weather_code === 48))
        return { severity: 'watch', fog: true }
      return at.length ? { severity: 'watch', fog: true, at: at.map((h) => h.time) } : null
    },
    title: (x) => (x.fog ? (x.severity === 'warning' ? 'Dense fog' : 'Fog') : 'Poor visibility'),
    text: (x, when) =>
      x.value != null
        ? 'Visibility is down to ' +
          Math.round(x.value / 10) * 10 +
          ' m' +
          (x.haze ? ' in dust haze ' : ' ') +
          when +
          '.'
        : 'Fog is expected ' + when + '.',
    tip: (x) =>
      'Drive slowly with dipped headlights.' +
      (x.haze ? ' People with asthma should limit time outdoors.' : ''),
  },
  {
    id: 'dry',
    icon: 'dry',
    test(p) {
      if (!p.hours) return null
      const v = extreme(p.hours, 'relative_humidity_2m', true)
      const severity = below(v, [
        [10, 'watch'],
        [20, 'info'],
      ])
      const at = p.hours.filter((h) => atMost(h.relative_humidity_2m, 20)).map((h) => h.time)
      return severity && { severity, value: v, at }
    },
    low: true,
    title: () => 'Very dry air',
    text: (x, when, unit, c) =>
      'Humidity falls to about ' +
      Math.round(x.value) +
      '% ' +
      when +
      (num(c?.dew_point_2m) != null && c.dew_point_2m <= 10
        ? ', and the dew point is ' + degree(c.dew_point_2m, unit, true) + ' now.'
        : '.'),
    tip: () => 'Drink water regularly and keep asthma inhalers handy.',
  },
  {
    id: 'cold',
    icon: 'cold',
    test(p) {
      const v = p.hours ? extreme(p.hours, 'temperature_2m', true) : num(p.day.temperature_2m_min)
      const severity = below(v, [
        [7, 'watch'],
        [12, 'info'],
      ])
      const at = p.hours?.filter((h) => atMost(h.temperature_2m, 12)).map((h) => h.time)
      return severity && { severity, value: v, at }
    },
    low: true,
    title: () => 'Cold night',
    text: (x, when, unit) =>
      'Temperatures drop to ' + degree(x.value, unit, true) + ' ' + when + '.',
    tip: () => 'Wear warm layers, and never burn charcoal indoors.',
  },
]

const weekday = (date, short) => fmt(date, { weekday: short ? 'short' : 'long' })
function dayName(date, today, short) {
  if (date === today) return short ? 'Today' : 'today'
  if (date === addDays(today, 1)) return short ? 'Tomorrow' : 'tomorrow'
  return weekday(date, short)
}
// Describe when hits happen: a phrase for the sentence, a short label for the chip and the
// number of separate days it covers (a night across midnight is one).
export function describeWhen(hits, now = wat()) {
  const today = now.slice(0, 10)
  if (hits.some((h) => h.now)) return { phrase: 'now', label: 'Now', days: 1 }
  const times = hits.every((h) => h.at?.length) ? hits.flatMap((h) => h.at).sort() : []
  if (times.length) {
    // Night runs from 6 PM to 9 AM the next morning.
    const t = times[0],
      night = t.slice(11, 13) < '09' ? addDays(t.slice(0, 10), -1) : t.slice(0, 10)
    const end = addDays(night, 1) + 'T09:00'
    if (times.every((x) => x >= night + 'T18:00' && x < end)) {
      const [phrase, label] =
        night < today
          ? ['this morning', 'This morning']
          : night === today
            ? ['tonight', 'Tonight']
            : night === addDays(today, 1)
              ? ['tomorrow night', 'Tomorrow night']
              : ['on ' + weekday(night) + ' night', weekday(night, true) + ' night']
      return { phrase, label, days: 1 }
    }
  }
  const dates = [...new Set(hits.map((h) => h.date))].sort()
  if (dates.length === 1) {
    const name = dayName(dates[0], today)
    return {
      phrase: dates[0] > addDays(today, 1) ? 'on ' + name : name,
      label: dayName(dates[0], today, true),
      days: 1,
    }
  }
  const run = dates.every((d, i) => !i || d === addDays(dates[i - 1], 1))
  const names = dates.map((d) => dayName(d, today))
  const first = dayName(dates[0], today, true),
    last = dayName(dates.at(-1), today, true)
  if (run)
    return {
      phrase: dates.length > 2 ? 'from ' + names[0] + ' to ' + names.at(-1) : names.join(' and '),
      label: first + '–' + last,
      days: dates.length,
    }
  return {
    phrase: names.slice(0, -1).join(', ') + ' and ' + names.at(-1),
    label: dates.map((d) => dayName(d, today, true)).join(', '),
    days: dates.length,
  }
}

// One advisory per hazard, however many days it affects, sorted by severity then start time.
export function advisories(weather, unit = '°C', now = wat()) {
  if (!weather) return []
  const list = periods(weather, now)
  const current = fresh(weather.current?.time, now) ? weather.current : null
  const order = rules.map((r) => r.id)
  return rules
    .flatMap((rule) => {
      const hits = list
        .map((p) => {
          const hit = rule.test(p)
          return hit && { ...hit, date: p.date, start: hit.at?.[0] || p.date + 'T00:00' }
        })
        .filter(Boolean)
      const live = rule.now?.(current)
      if (live) hits.unshift({ ...live, date: now.slice(0, 10), start: now })
      if (!hits.length) return []
      const worst = hits.reduce((a, b) =>
        SEVERITY[b.severity] > SEVERITY[a.severity] ||
        (b.severity === a.severity &&
          b.value != null &&
          (a.value == null || (rule.low ? b.value < a.value : b.value > a.value)))
          ? b
          : a,
      )
      const when = describeWhen(hits, now)
      return [
        {
          id: rule.id,
          icon: rule.icon,
          severity: worst.severity,
          title: rule.title(worst),
          when: when.label,
          text: rule.text(worst, when.phrase, unit, current, when.days, hits),
          tip: rule.tip(worst),
          start: hits.map((h) => h.start).sort()[0],
        },
      ]
    })
    .sort(
      (a, b) =>
        SEVERITY[b.severity] - SEVERITY[a.severity] ||
        (a.start < b.start ? -1 : a.start > b.start ? 1 : 0) ||
        order.indexOf(a.id) - order.indexOf(b.id),
    )
}

// US EPA AQI categories. Colours are in insights.css (.aq0 to .aq5) so each theme has its own.
const AQI = [
  [50, 'Good', 'Air quality is good. Enjoy time outdoors.'],
  [100, 'Moderate', 'Unusually sensitive people should limit long or heavy exertion outdoors.'],
  [
    150,
    'Unhealthy for sensitive groups',
    'Children, older adults and people with asthma or heart disease should limit long exertion.',
  ],
  [200, 'Unhealthy', 'Limit long exertion outdoors. Sensitive groups should avoid it.'],
  [300, 'Very unhealthy', 'Everyone should avoid long or heavy exertion outdoors.'],
  [Infinity, 'Hazardous', 'Avoid all exertion outdoors. Stay inside with windows closed.'],
]
export const AQI_LABELS = AQI.map((x) => x[1])
// Band edges of the US AQI scale; the scale strip gives each of the six bands the same width.
export const AQI_EDGES = [0, 50, 100, 150, 200, 300, 500]
// Position (0 to 1) of an AQI on that equal-width strip, clamped at 500. Rounded like
// aqiLevel, so the marker sits in the band the label names.
export function aqiPosition(aqi) {
  if (!Number.isFinite(aqi) || aqi < 0) return null
  const v = Math.min(500, Math.round(aqi)),
    i = Math.max(0, AQI_EDGES.findIndex((e) => v <= e) - 1)
  return (i + (v - AQI_EDGES[i]) / (AQI_EDGES[i + 1] - AQI_EDGES[i])) / (AQI_EDGES.length - 1)
}
export function aqiLevel(aqi) {
  if (!Number.isFinite(aqi) || aqi < 0) return null
  const v = Math.round(aqi),
    index = AQI.findIndex(([max]) => v <= max)
  return { label: AQI[index][1], tip: AQI[index][2], index }
}

// Dust dominates when the Saharan dust estimate is at least 50 µg/m³ and at least half of PM10.
export const dusty = (dust, pm10) =>
  Number.isFinite(dust) && dust >= 50 && (!Number.isFinite(pm10) || dust >= 0.5 * pm10)

const moment = (t, now) => {
  const today = now.slice(0, 10),
    date = t.slice(0, 10)
  return dayName(date, today) + ' at ' + clock(t, true)
}

// Current readings plus the AQI for the next 48 hours from the hourly forecast.
export function airSummary(air, now = wat()) {
  const c = air?.current || {},
    h = air?.hourly || {}
  const first = now.slice(0, 13) + ':00'
  const trend = (Array.isArray(h.time) ? h.time : [])
    .map((time, i) => ({ time, aqi: num(h.us_aqi?.[i]) }))
    .filter((x) => x.time >= first)
    .slice(0, 48)
  const valid = trend.filter((x) => x.aqi != null)
  const aqi = num(c.us_aqi) ?? (trend[0]?.time === first ? trend[0].aqi : null)
  const pm2_5 = num(c.pm2_5),
    pm10 = num(c.pm10),
    dust = num(c.dust)
  if (aqi == null && pm2_5 == null && pm10 == null && dust == null && !valid.length) return null
  let summary = null,
    peak = null
  if (valid.length > 1) {
    peak = valid.reduce((a, b) => (b.aqi > a.aqi ? b : a))
    const low = Math.min(...valid.map((x) => x.aqi))
    const avg = (xs) => xs.reduce((s, x) => s + x.aqi, 0) / xs.length
    // Steady when the whole range is small; otherwise compare the last six hours with the first.
    const start = avg(valid.slice(0, 6)),
      change = avg(valid.slice(-6)) - start,
      margin = Math.max(15, 0.15 * start)
    const trendWord =
      peak.aqi - low < margin
        ? 'fairly steady'
        : change >= margin
          ? 'worsening'
          : change <= -margin
            ? 'improving'
            : 'variable'
    // Hours from now to the last reading, counting any gaps between.
    summary =
      'Next ' +
      (trend.indexOf(valid.at(-1)) + 1) +
      ' hours: AQI ' +
      (low === peak.aqi ? peak.aqi : low + ' to ' + peak.aqi) +
      ', ' +
      trendWord +
      '. Highest ' +
      moment(peak.time, now) +
      ' (' +
      aqiLevel(peak.aqi).label.toLowerCase() +
      ').'
  }
  return {
    time: c.time || null,
    aqi,
    level: aqiLevel(aqi),
    pm2_5,
    pm10,
    dust,
    dusty: dusty(dust, pm10),
    trend: trend.map((x) => ({ ...x, level: aqiLevel(x.aqi) })),
    peak,
    summary,
  }
}
