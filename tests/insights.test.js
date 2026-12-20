import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  advisories,
  periods,
  describeWhen,
  aqiLevel,
  airSummary,
  dusty,
  aqiPosition,
  AQI_LABELS,
} from '../src/insightLogic.js'

const NOW = '2026-12-17T10:20' // Thursday
const dates = ['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']
const hourTimes = () => {
  const out = []
  for (let i = 10; i < 58; i++) {
    const date = dates[Math.floor(i / 24)]
    out.push(date + 'T' + String(i % 24).padStart(2, '0') + ':00')
  }
  return out
}
// A calm forecast: 48 hours from 10:00 today and 5 daily rows; overrides patch hours or days.
function forecast({ hour = () => ({}), day = () => ({}), current = {} } = {}) {
  const time = hourTimes()
  const base = {
    temperature_2m: 28,
    apparent_temperature: 30,
    weather_code: 2,
    precipitation_probability: 10,
    precipitation: 0,
    wind_speed_10m: 10,
    relative_humidity_2m: 60,
    uv_index: 5,
    is_day: 1,
  }
  const hs = time.map((t, i) => ({ ...base, ...hour(t, i) }))
  const ds = dates.map((d, i) => ({
    temperature_2m_max: 32,
    temperature_2m_min: 22,
    temperature_2m_mean: 27,
    precipitation_sum: 0,
    wind_speed_10m_max: 12,
    weather_code: 2,
    precipitation_probability_max: 10,
    uv_index_max: 6,
    ...day(d, i),
  }))
  const columns = (list, times) =>
    Object.fromEntries([
      ['time', times],
      ...Object.keys(list[0]).map((k) => [k, list.map((x) => x[k])]),
    ])
  return {
    current: {
      time: NOW,
      temperature_2m: 28,
      relative_humidity_2m: 60,
      visibility: 20000,
      dew_point_2m: 18,
      weather_code: 2,
      ...current,
    },
    hourly: columns(hs, time),
    daily: columns(ds, dates),
  }
}
const ids = (list) => list.map((a) => a.id)

test('calm forecast and missing data give no advisories', () => {
  assert.deepEqual(advisories(forecast(), '°C', NOW), [])
  assert.deepEqual(advisories(null, '°C', NOW), [])
  assert.deepEqual(advisories({}, '°C', NOW), [])
  assert.deepEqual(advisories({ current: {}, hourly: { time: [] }, daily: {} }, '°C', NOW), [])
})

test('all-null values never trigger or throw', () => {
  const nulls = (x) =>
    Object.fromEntries(Object.keys(x).map((k) => [k, k === 'time' ? x[k] : x[k].map(() => null)]))
  const w = forecast()
  const empty = { current: { time: NOW }, hourly: nulls(w.hourly), daily: nulls(w.daily) }
  assert.deepEqual(advisories(empty, '°F', NOW), [])
})

test('periods use remaining hours while covered, then daily rows within the horizon', () => {
  const list = periods(forecast(), NOW)
  assert.deepEqual(
    list.map((p) => [p.date, p.hours ? 'hourly' : 'daily']),
    [
      ['2026-12-17', 'hourly'],
      ['2026-12-18', 'hourly'],
      ['2026-12-19', 'daily'],
      ['2026-12-20', 'daily'],
    ],
  )
  assert.equal(list[0].hours[0].time, '2026-12-17T10:00')
  // Later in the day, past hours drop out.
  assert.equal(periods(forecast(), '2026-12-17T15:05')[0].hours[0].time, '2026-12-17T15:00')
  // Stale data from two days ago falls back to daily rows for today.
  const old = periods(forecast(), '2026-12-19T08:00')
  assert.equal(old[0].date, '2026-12-19')
  assert.ok(old[0].day)
  assert.equal(old.length, 3)
})

test('heat thresholds on feels-like temperature, converted to the selected unit', () => {
  const at = (v) =>
    forecast({ hour: (t) => (t === '2026-12-17T14:00' ? { apparent_temperature: v } : {}) })
  assert.deepEqual(advisories(at(37.9), '°C', NOW), [])
  const watch = advisories(at(38), '°C', NOW)[0]
  assert.equal(watch.severity, 'watch')
  assert.equal(watch.title, 'Heat stress')
  assert.equal(watch.when, 'Today')
  assert.match(watch.text, /38°C today\.$/)
  const warning = advisories(at(42.4), '°F', NOW)[0]
  assert.equal(warning.severity, 'warning')
  assert.equal(warning.title, 'Dangerous heat')
  assert.match(warning.text, /108°F today/)
  assert.ok(warning.tip.length > 10)
  // Beyond the hourly window the daily air temperature is used.
  const later = advisories(
    forecast({ day: (d) => (d === '2026-12-19' ? { temperature_2m_max: 41 } : {}) }),
    '°C',
    NOW,
  )
  assert.equal(later[0].when, 'Sat')
  assert.match(later[0].text, /Highs reach 41°C on Saturday\./)
})

test('heavy rain and flood risk from rain totals and downpours', () => {
  const rain = (mm) =>
    forecast({
      day: (d) =>
        d === '2026-12-19' ? { precipitation_sum: mm, precipitation_probability_max: 85 } : {},
    })
  assert.deepEqual(advisories(rain(29.9), '°C', NOW), [])
  const watch = advisories(rain(30), '°C', NOW)[0]
  assert.equal(watch.id, 'rain')
  assert.equal(watch.severity, 'watch')
  assert.equal(watch.text, 'About 30 mm of rain is expected on Saturday (85% chance).')
  const flood = advisories(rain(75), '°C', NOW)[0]
  assert.equal(flood.severity, 'warning')
  assert.equal(flood.title, 'Flood risk')
  // Remaining hourly rain is summed for today; one intense hour is enough for a watch.
  const burst = forecast({
    hour: (t) =>
      t === '2026-12-17T16:00' ? { precipitation: 22, precipitation_probability: 70 } : {},
  })
  const b = advisories(burst, '°C', NOW)[0]
  assert.equal(b.severity, 'watch')
  assert.match(
    b.text,
    /About 22 mm of rain is expected today, with up to 22 mm in an hour \(70% chance\)\./,
  )
})

test('storms need a real rain chance; hail upgrades to warning; nights read tonight', () => {
  const storm = (code, pop) =>
    forecast({
      hour: (t) =>
        t === '2026-12-17T20:00' || t === '2026-12-18T01:00'
          ? { weather_code: code, precipitation_probability: pop }
          : {},
    })
  assert.deepEqual(advisories(storm(95, 20), '°C', NOW), [])
  const s = advisories(storm(95, 70), '°C', NOW)[0]
  assert.equal(s.id, 'storm')
  assert.equal(s.severity, 'watch')
  assert.equal(s.when, 'Tonight')
  assert.equal(s.text, 'Thunderstorms are likely tonight (70% chance of rain).')
  assert.equal(advisories(storm(99, 70), '°C', NOW)[0].severity, 'warning')
  // Missing or modest probability does not hide a storm code, but it is only "possible".
  assert.equal(
    advisories(storm(95, null), '°C', NOW)[0].text,
    'Thunderstorms are possible tonight.',
  )
  assert.equal(
    advisories(storm(95, 40), '°C', NOW)[0].text,
    'Thunderstorms are possible tonight (40% chance of rain).',
  )
})

test('consecutive days merge into one advisory instead of repeating', () => {
  const w = forecast({
    hour: () => ({ weather_code: 95, precipitation_probability: 60 }),
    day: () => ({ weather_code: 95, precipitation_probability_max: 80 }),
  })
  const list = advisories(w, '°C', NOW)
  assert.equal(list.filter((a) => a.id === 'storm').length, 1)
  assert.equal(list[0].when, 'Today–Sun')
  assert.match(list[0].text, /from today to Sunday \(80% chance of rain\)/)
  // A multi-day rain advisory quotes the wettest day, not a misleading total.
  const wet = forecast({ day: (d, i) => (i > 1 ? { precipitation_sum: 35 + i } : {}) })
  assert.equal(
    advisories(wet, '°C', NOW)[0].text,
    'Up to 38 mm of rain a day is possible Saturday and Sunday (10% chance).',
  )
  // Two separate days are listed, not ranged.
  const gaps = forecast({
    day: (d) => (d === '2026-12-19' || d === '2026-12-20' ? { wind_speed_10m_max: 45 } : {}),
  })
  assert.equal(
    advisories(gaps, '°C', NOW)[0].text,
    'Winds up to 45 km/h are expected Saturday and Sunday.',
  )
  const apart = forecast({
    hour: (t) => (t === '2026-12-17T15:00' ? { wind_speed_10m: 41 } : {}),
    day: (d) => (d === '2026-12-19' ? { wind_speed_10m_max: 50 } : {}),
  })
  const a = advisories(apart, '°C', NOW)[0]
  assert.equal(a.when, 'Today, Sat')
  assert.match(a.text, /up to 50 km\/h are expected today and Saturday/)
})

test('wind, UV, fog, dry air and cold thresholds', () => {
  const one = (opts) => advisories(forecast(opts), '°C', NOW)
  assert.equal(one({ day: (d, i) => (i === 2 ? { wind_speed_10m_max: 39 } : {}) }).length, 0)
  assert.equal(
    one({ day: (d, i) => (i === 2 ? { wind_speed_10m_max: 62 } : {}) })[0].severity,
    'warning',
  )
  // UV: today's remaining hours and tomorrow only.
  assert.equal(one({ hour: (t) => (t.endsWith('T13:00') ? { uv_index: 7.4 } : {}) }).length, 0)
  const uv = one({ hour: (t) => (t === '2026-12-17T13:00' ? { uv_index: 8.2 } : {}) })[0]
  assert.deepEqual(
    [uv.id, uv.severity, uv.text],
    ['uv', 'info', 'The UV index peaks at 8 (very high) today.'],
  )
  assert.equal(
    one({ hour: (t) => (t === '2026-12-18T13:00' ? { uv_index: 11.6 } : {}) })[0].severity,
    'watch',
  )
  assert.equal(one({ day: (d, i) => (i === 3 ? { uv_index_max: 13 } : {}) }).length, 0)
  // Visibility now: fog with humid air, haze with dry air.
  const fog = one({ current: { visibility: 300, relative_humidity_2m: 97 } })[0]
  assert.deepEqual([fog.title, fog.severity, fog.when], ['Dense fog', 'warning', 'Now'])
  assert.equal(fog.text, 'Visibility is down to 300 m now.')
  const haze = one({ current: { visibility: 800, relative_humidity_2m: 15 } })
  assert.equal(haze.find((a) => a.id === 'fog').title, 'Poor visibility')
  assert.equal(
    haze.find((a) => a.id === 'fog').text,
    'Visibility is down to 800 m in dust haze now.',
  )
  assert.match(haze.find((a) => a.id === 'fog').tip, /asthma/)
  // Neither fog nor dry air: no claim about the cause.
  const murk = one({ current: { visibility: 700, relative_humidity_2m: 75 } })[0]
  assert.deepEqual([murk.title, murk.text], ['Poor visibility', 'Visibility is down to 700 m now.'])
  assert.doesNotMatch(murk.tip, /asthma/)
  assert.equal(one({ current: { visibility: 1000 } }).length, 0)
  const morningFog = one({ hour: (t) => (t === '2026-12-18T06:00' ? { weather_code: 45 } : {}) })[0]
  assert.deepEqual([morningFog.title, morningFog.when], ['Fog', 'Tonight'])
  // Dry harmattan air, with the dew point in the selected unit.
  const dry = advisories(
    forecast({
      hour: (t) => (t.endsWith('T15:00') ? { relative_humidity_2m: 13 } : {}),
      current: { dew_point_2m: 0 },
    }),
    '°F',
    NOW,
  )[0]
  assert.equal(dry.id, 'dry')
  assert.equal(dry.severity, 'info')
  assert.equal(dry.when, 'Today–Tomorrow')
  assert.equal(
    dry.text,
    'Humidity falls to about 13% today and tomorrow, and the dew point is 32°F now.',
  )
  assert.equal(
    one({ hour: (t) => (t.endsWith('T15:00') ? { relative_humidity_2m: 9 } : {}) })[0].severity,
    'watch',
  )
  assert.equal(one({ hour: () => ({ relative_humidity_2m: 21 }) }).length, 0)
  // Cold night on the Plateau.
  const cold = advisories(
    forecast({ hour: (t) => (t === '2026-12-18T05:00' ? { temperature_2m: 10.6 } : {}) }),
    '°F',
    NOW,
  )[0]
  assert.deepEqual(
    [cold.id, cold.when, cold.text],
    ['cold', 'Tonight', 'Temperatures drop to 51°F tonight.'],
  )
  assert.equal(
    one({ day: (d, i) => (i === 2 ? { temperature_2m_min: 6 } : {}) })[0].severity,
    'watch',
  )
})

test('advisories sort by severity, then start time, then hazard order', () => {
  const w = forecast({
    hour: (t) =>
      t === '2026-12-17T13:00'
        ? { uv_index: 9, relative_humidity_2m: 15 }
        : t === '2026-12-18T15:00'
          ? { apparent_temperature: 39 }
          : {},
    day: (d) =>
      d === '2026-12-19'
        ? { precipitation_sum: 80 }
        : d === '2026-12-20'
          ? { wind_speed_10m_max: 45 }
          : {},
    current: { visibility: 900, relative_humidity_2m: 95 },
  })
  const list = advisories(w, '°C', NOW)
  assert.deepEqual(ids(list), ['rain', 'fog', 'heat', 'wind', 'uv', 'dry'])
  assert.deepEqual(
    list.map((a) => a.severity),
    ['warning', 'watch', 'watch', 'watch', 'info', 'info'],
  )
  for (const a of list)
    for (const k of ['title', 'when', 'text', 'tip', 'icon']) assert.ok(a[k], a.id + ' ' + k)
})

test('describeWhen phrases', () => {
  const h = (...at) => ({ date: at[0].slice(0, 10), at })
  assert.deepEqual(describeWhen([h('2026-12-17T03:00')], '2026-12-17T01:00'), {
    phrase: 'this morning',
    label: 'This morning',
    days: 1,
  })
  assert.deepEqual(describeWhen([h('2026-12-18T21:00')], NOW), {
    phrase: 'tomorrow night',
    label: 'Tomorrow night',
    days: 1,
  })
  // A night across midnight is one period even though it spans two dates.
  assert.deepEqual(describeWhen([h('2026-12-17T22:00'), h('2026-12-18T04:00')], NOW), {
    phrase: 'tonight',
    label: 'Tonight',
    days: 1,
  })
  assert.equal(
    describeWhen([h('2026-12-19T23:00', '2026-12-20T02:00')], NOW).phrase,
    'on Saturday night',
  )
  assert.deepEqual(describeWhen([h('2026-12-18T12:00')], NOW), {
    phrase: 'tomorrow',
    label: 'Tomorrow',
    days: 1,
  })
  assert.deepEqual(describeWhen([{ date: '2026-12-20' }], NOW), {
    phrase: 'on Sunday',
    label: 'Sun',
    days: 1,
  })
  assert.deepEqual(
    describeWhen([{ date: '2026-12-17' }, { date: '2026-12-18' }, { date: '2026-12-19' }], NOW),
    {
      phrase: 'from today to Saturday',
      label: 'Today–Sat',
      days: 3,
    },
  )
  // Just after midnight, the rest of the day is "today".
  assert.equal(describeWhen([h('2026-12-18T15:00')], '2026-12-18T00:10').phrase, 'today')
  assert.equal(
    describeWhen([{ date: '2026-12-17' }, { date: '2026-12-19' }, { date: '2026-12-20' }], NOW)
      .phrase,
    'today, Saturday and Sunday',
  )
})

test('AQI levels follow US EPA breakpoints', () => {
  const cases = [
    [0, 'Good'],
    [50, 'Good'],
    [50.4, 'Good'],
    [51, 'Moderate'],
    [100, 'Moderate'],
    [101, 'Unhealthy for sensitive groups'],
    [150, 'Unhealthy for sensitive groups'],
    [151, 'Unhealthy'],
    [200, 'Unhealthy'],
    [201, 'Very unhealthy'],
    [300, 'Very unhealthy'],
    [301, 'Hazardous'],
    [999, 'Hazardous'],
  ]
  for (const [v, label] of cases) assert.equal(aqiLevel(v).label, label, String(v))
  for (const v of [null, undefined, NaN, -1, '80']) assert.equal(aqiLevel(v), null)
  const l = aqiLevel(120)
  assert.equal(l.index, 2)
  assert.ok(l.tip)
  assert.equal(aqiLevel(400).index, 5)
})

test('air summary: current readings, dust, 48-hour trend and gaps', () => {
  const time = [],
    us_aqi = []
  for (let i = 0; i < 72; i++) {
    time.push(dates[Math.floor(i / 24)] + 'T' + String(i % 24).padStart(2, '0') + ':00')
    us_aqi.push(100 + i)
  }
  const air = {
    current: { time: '2026-12-17T10:00', us_aqi: 110, pm2_5: 40.2, pm10: 180, dust: 150 },
    hourly: { time, us_aqi },
  }
  const s = airSummary(air, NOW)
  assert.equal(s.aqi, 110)
  assert.equal(s.level.label, 'Unhealthy for sensitive groups')
  assert.equal(s.dusty, true)
  assert.equal(s.trend.length, 48)
  assert.equal(s.trend[0].time, '2026-12-17T10:00')
  assert.deepEqual(s.peak, { time: '2026-12-19T09:00', aqi: 157 })
  assert.equal(
    s.summary,
    'Next 48 hours: AQI 110 to 157, worsening. Highest Saturday at 9 AM (unhealthy).',
  )
  // Missing current AQI falls back to this hour's forecast; nulls are skipped, not zeroed.
  us_aqi[10] = 60
  us_aqi[11] = null
  const fallback = airSummary(
    { current: { time: '2026-12-17T10:00', us_aqi: null }, hourly: { time, us_aqi } },
    NOW,
  )
  assert.equal(fallback.aqi, 60)
  assert.equal(fallback.trend[1].aqi, null)
  assert.equal(fallback.trend[1].level, null)
  assert.equal(fallback.pm10, null)
  assert.equal(fallback.dusty, false)
  // The hour count spans gaps and stops at the last reading.
  assert.match(fallback.summary, /^Next 48 hours/)
  const short = airSummary(
    { hourly: { time, us_aqi: time.map((t, i) => (i < 10 || i > 21 ? null : 50)) } },
    NOW,
  )
  assert.match(short.summary, /^Next 12 hours: AQI 50, fairly steady\. Highest today at 10 AM/)
  // Nothing usable.
  assert.equal(airSummary(null, NOW), null)
  assert.equal(airSummary({ current: { time: NOW, us_aqi: null, pm2_5: null } }, NOW), null)
  // Current only: no trend or summary.
  const flat = airSummary({ current: { us_aqi: 20 } }, NOW)
  assert.equal(flat.level.label, 'Good')
  assert.deepEqual([flat.trend, flat.summary], [[], null])
  // Stale hourly data entirely in the past has no trend.
  assert.equal(airSummary(air, '2026-12-25T10:00').trend.length, 0)
  // Trend wording: small range is steady; a mid-period peak is variable; a fall is improving.
  const word = (fn) =>
    airSummary({ hourly: { time, us_aqi: time.map((t, i) => fn(i - 10)) } }, NOW).summary
  assert.match(
    word((i) => 150 + (i % 2) * 10),
    /AQI 150 to 160, fairly steady/,
  )
  assert.match(
    word((i) => (i > 20 && i < 30 ? 300 : 150)),
    /variable\. Highest tomorrow at 7 AM/,
  )
  assert.match(
    word((i) => 200 - i * 2),
    /improving/,
  )
})

test('dust dominance', () => {
  assert.equal(dusty(378, 364), true)
  assert.equal(dusty(40, 50), false)
  assert.equal(dusty(60, 200), false)
  assert.equal(dusty(60, null), true)
  assert.equal(dusty(null, 300), false)
})

test('readings older than two hours are not described as now', () => {
  const foggy = { visibility: 300, relative_humidity_2m: 97, dew_point_2m: 0 }
  const at = (time) =>
    advisories(forecast({ current: { ...foggy, time } }), '°C', NOW).find((a) => a.id === 'fog')
  assert.equal(at('2026-12-17T09:00').when, 'Now')
  assert.equal(at('2026-12-17T07:45'), undefined)
  assert.equal(at('2026-12-16T10:00'), undefined)
  const dry = advisories(
    forecast({
      hour: (t) => (t.endsWith('T15:00') ? { relative_humidity_2m: 13 } : {}),
      current: { time: '2026-12-16T10:00', dew_point_2m: 0 },
    }),
    '°C',
    NOW,
  )[0]
  assert.equal(dry.text, 'Humidity falls to about 13% today and tomorrow.')
})

test('rain over a night that crosses midnight is added up, not quoted per day', () => {
  const night = forecast({
    hour: (t) =>
      t === '2026-12-17T22:00' || t === '2026-12-18T03:00'
        ? { precipitation: 21, precipitation_probability: 75 }
        : {},
  })
  const a = advisories(night, '°C', NOW)[0]
  assert.deepEqual(
    [a.id, a.when, a.text],
    [
      'rain',
      'Tonight',
      'About 42 mm of rain is expected tonight, with up to 21 mm in an hour (75% chance).',
    ],
  )
})

test('rain quotes the daily sum, not hourly values added up past it', () => {
  // Inconsistent data (25 mm every hour but 120 mm a day) must not read "600 mm a day".
  const w = forecast({
    hour: () => ({ precipitation: 25, precipitation_probability: 90 }),
    day: () => ({ precipitation_sum: 120, precipitation_probability_max: 95 }),
  })
  const a = advisories(w, '°C', NOW)[0]
  assert.equal(a.title, 'Flood risk')
  assert.equal(
    a.text,
    'Up to 120 mm of rain a day is expected from today to Sunday, with up to 25 mm in an hour ' +
      '(90% chance).',
  )
  // Today counts only the rain still to come, even when the daily sum includes the morning.
  const later = forecast({
    hour: (t) => (t === '2026-12-17T15:00' ? { precipitation: 12 } : {}),
    day: (d) => (d === '2026-12-17' ? { precipitation_sum: 70 } : {}),
  })
  assert.deepEqual(advisories(later, '°C', NOW), [])
  // A whole day in the hourly window uses that day's sum.
  const tomorrow = forecast({
    hour: (t) => (t === '2026-12-18T15:00' ? { precipitation: 5 } : {}),
    day: (d) => (d === '2026-12-18' ? { precipitation_sum: 33 } : {}),
  })
  assert.equal(
    advisories(tomorrow, '°C', NOW)[0].text,
    'About 33 mm of rain is possible tomorrow (10% chance).',
  )
})

test('wind advisories use gusts when the forecast has them', () => {
  const gusts = (v, sustained = 30) =>
    forecast({
      hour: (t) =>
        t === '2026-12-17T16:00'
          ? { wind_gusts_10m: v, wind_speed_10m: sustained }
          : { wind_gusts_10m: 15 },
    })
  // Sustained wind alone would be a watch; gusts below 60 km/h are not.
  assert.deepEqual(advisories(gusts(55, 42), '°C', NOW), [])
  const watch = advisories(gusts(64), '°C', NOW)[0]
  assert.deepEqual(
    [watch.id, watch.severity, watch.title, watch.text],
    ['wind', 'watch', 'Strong wind', 'Gusts up to 64 km/h are expected today.'],
  )
  assert.equal(advisories(gusts(95), '°C', NOW)[0].title, 'Damaging winds')
  const daily = forecast({
    day: (d) => ({ wind_gusts_10m_max: d === '2026-12-20' ? 70 : 20 }),
  })
  assert.equal(advisories(daily, '°C', NOW)[0].text, 'Gusts up to 70 km/h are expected on Sunday.')
  // All-null gusts fall back to sustained wind.
  const none = forecast({
    hour: (t) => ({ wind_gusts_10m: null, wind_speed_10m: t === '2026-12-17T16:00' ? 45 : 10 }),
  })
  assert.equal(advisories(none, '°C', NOW)[0].text, 'Winds up to 45 km/h are expected today.')
})

test('tips stay short: one practical sentence', () => {
  const w = forecast({
    hour: (t) =>
      t === '2026-12-17T13:00'
        ? {
            uv_index: 12,
            relative_humidity_2m: 8,
            apparent_temperature: 43,
            weather_code: 99,
            precipitation_probability: 80,
          }
        : t === '2026-12-18T04:00'
          ? { temperature_2m: 5, precipitation: 30, wind_speed_10m: 70 }
          : {},
    current: { visibility: 300, relative_humidity_2m: 95 },
  })
  const list = advisories(w, '°C', NOW)
  assert.equal(list.length, 8)
  for (const a of list) {
    assert.ok(a.tip.length <= 90, a.id + ' tip: ' + a.tip)
    assert.ok(a.text.length <= 120, a.id + ' text: ' + a.text)
  }
})

test('AQI scale strip positions', () => {
  assert.equal(aqiPosition(0), 0)
  assert.equal(aqiPosition(50), 1 / 6)
  assert.equal(aqiPosition(75), 1.5 / 6)
  assert.equal(aqiPosition(250), 4.5 / 6)
  assert.equal(aqiPosition(500), 1)
  assert.equal(aqiPosition(900), 1)
  for (const v of [null, NaN, -3]) assert.equal(aqiPosition(v), null)
  // A fractional value the label rounds into "Good" must not sit in the "Moderate" band.
  assert.equal(aqiLevel(50.4).index, 0)
  assert.ok(aqiPosition(50.4) <= 1 / 6)
  assert.equal(AQI_LABELS.length, 6)
  assert.equal(AQI_LABELS[aqiLevel(120).index], 'Unhealthy for sensitive groups')
})

test('missing hourly values do not count as hits', () => {
  // Cold hours overnight; daytime temperatures and humidity missing.
  const w = forecast({
    hour: (t) => {
      const hr = +t.slice(11, 13)
      if (t.startsWith('2026-12-18') && hr < 7) return { temperature_2m: 9 }
      if (hr >= 11 && hr <= 16) return { temperature_2m: null, relative_humidity_2m: null }
      return {}
    },
  })
  const list = advisories(w, '°C', NOW)
  assert.deepEqual(ids(list), ['cold'])
  assert.equal(list[0].when, 'Tonight')
})
