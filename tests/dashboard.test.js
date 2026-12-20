import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  table,
  upcoming,
  metrics,
  chartScale,
  plotY,
  linePaths,
  describe,
  pageLabel,
  glance,
  todayCode,
  hourWord,
  dayIndex,
  dayLabel,
  duration,
  daylight,
  sunState,
  arcPoint,
  compass,
  windWord,
  dewWord,
  cloudWord,
  pressureWord,
  km,
  visibilityWord,
  mm,
  trackSpan,
  tempRange,
  runs,
  hourText,
  dayText,
  paging,
  turn,
  hourStep,
  swipe,
  updatedText,
  weekSummary,
} from '../src/dashboardData.js'

// Hourly block starting at `start` ('YYYY-MM-DDTHH'), one entry per field value.
function hourly(start, fields) {
  const n = Object.values(fields)[0].length
  const t0 = Date.parse(start + ':00Z')
  const time = Array.from({ length: n }, (_, i) =>
    new Date(t0 + i * 3600000).toISOString().slice(0, 16),
  )
  return { time, ...fields }
}
const flat = (n, v) => Array(n).fill(v)

test('upcoming hours start at the WAT hour and merge current conditions', () => {
  const weather = {
    current: { time: '2026-12-18T06:30', temperature_2m: 22.6, is_day: 0 },
    hourly: hourly('2026-12-18T06', { temperature_2m: [22, 23, 25], precipitation: [0.2, 0, 0] }),
  }
  const fresh = upcoming(weather, '2026-12-18T06:36')
  assert.equal(fresh.live, true)
  assert.equal(fresh.list.length, 3)
  assert.equal(fresh.list[0].temperature_2m, 22.6)
  assert.equal(fresh.list[0].precipitation, 0.2, 'hourly-only fields survive the merge')
  assert.equal(fresh.list[0].time, '2026-12-18T06:00', 'the row keeps its hour, not 06:30')
  // An hour later the past row is dropped and the old observation is not reused.
  const later = upcoming(weather, '2026-12-18T07:05')
  assert.equal(later.list[0].time, '2026-12-18T07:00')
  assert.equal(later.list[0].temperature_2m, 23)
  assert.equal(later.live, true)
  // Stale data: every row kept and not marked live.
  const stale = upcoming(weather, '2026-12-20T10:00')
  assert.equal(stale.list.length, 3)
  assert.equal(stale.live, false)
  assert.deepEqual(upcoming({}, '2026-12-18T06:00'), { list: [], live: false })
  assert.deepEqual(upcoming({ hourly: { time: [] } }, '2026-12-18T06:00').list, [])
  // Partial payloads: null, missing or short columns read as missing values, not a crash.
  const partial = {
    hourly: { time: ['2026-12-18T06:00', '2026-12-18T07:00'], temperature_2m: [22], wind: null },
  }
  assert.deepEqual(upcoming(partial, '2026-12-18T06:10').list, [
    { time: '2026-12-18T06:00', temperature_2m: 22 },
    { time: '2026-12-18T07:00', temperature_2m: undefined },
  ])
  assert.deepEqual(table({ time: null, x: [1] }), [])
  assert.deepEqual(table(undefined), [])
  assert.deepEqual(table({ time: 'soon' }), [], 'a string is not a time column')
  assert.deepEqual(
    table({ time: [1, null, '2026-12-18', 'later'], x: [1, 2, 3, 4] }),
    [{ time: '2026-12-18', x: 3 }],
    'rows without a provider date are dropped',
  )
  const wrong = { hourly: { time: 7 }, current: { time: 12345 } }
  assert.deepEqual(upcoming(wrong, '2026-12-18T06:00'), { list: [], live: false })
  assert.equal(sunState(1, 2, '2026-12-18T06:00'), null, 'non-string times are missing')
})

test('chart values convert units, keep zeros and do not invent missing values', () => {
  assert.equal(metrics.Temperature({ temperature_2m: 0 }, '°F'), 32)
  assert.equal(metrics.Temperature({ temperature_2m: null }, '°C'), null)
  assert.equal(metrics.Rain({ precipitation_probability: 0 }), 0)
  assert.equal(metrics.Wind({}), null)
  assert.equal(chartScale([null, null], 'Temperature'), null)
  assert.equal(chartScale([], 'Wind'), null)
  assert.deepEqual(chartScale([0, 10], 'Rain'), { min: 0, max: 100 })
  assert.deepEqual(chartScale([1, 2], 'Wind'), { min: 0, max: 3 })
  assert.deepEqual(chartScale([30, 30], 'Temperature'), { min: 28.5, max: 31.5 })
  assert.deepEqual(chartScale([20, null, 31], 'Temperature'), { min: 20, max: 31 })
  const s = { min: 20, max: 30 }
  assert.equal(plotY(20, s), 108)
  assert.equal(plotY(30, s), 36)
  assert.equal(plotY(null, s), null)
  assert.equal(plotY(25, null), null)
  assert.equal(plotY(30, { min: 28.5, max: 31.5 }), 72, 'flat values sit mid-chart')
})

test('line paths break at gaps instead of dropping to zero', () => {
  assert.deepEqual(linePaths([]), [])
  assert.deepEqual(linePaths([null, null]), [])
  const parts = linePaths([40, 60, null, 80])
  assert.equal(parts.length, 2)
  assert.equal(parts[0].line, 'M50 40 C100 40 100 60 150 60')
  assert.equal(parts[0].area, 'M50 40 C100 40 100 60 150 60 V150 H50 Z')
  assert.equal(parts[1].line, 'M350 80')
  assert.equal(parts[1].single, true)
})

test('chart descriptions and page labels', () => {
  const rowsOf = (start, temps) =>
    hourly(start, { temperature_2m: temps }).time.map((time, i) => ({
      time,
      temperature_2m: temps[i],
    }))
  const page = rowsOf('2026-12-18T22', [24, 22, 21])
  assert.equal(
    describe(page, [24, 22, 21], 'Temperature', '°C'),
    'Temperature 10 PM to 12 AM: lowest 21°C at 12 AM, highest 24°C at 10 PM.',
  )
  assert.equal(
    describe(page, [0, 0, 0], 'Rain', '°C'),
    'Rain chance 10 PM to 12 AM: 0% throughout.',
  )
  assert.equal(
    describe(page, [0, 40, 10], 'Rain', '°C'),
    'Rain chance 10 PM to 12 AM: highest 40% at 11 PM.',
  )
  assert.equal(
    describe(page, [null, null, null], 'Wind', '°C'),
    'Wind speed unavailable from 10 PM to 12 AM.',
  )
  assert.equal(describe([], [], 'Wind', '°C'), '')
  assert.equal(pageLabel(page[0], page[1]), 'Friday 18 Dec')
  assert.equal(pageLabel(page[0], page[2]), 'Fri 18 – Sat 19 Dec')
  const newYear = rowsOf('2026-12-31T23', [1, 2])
  assert.equal(pageLabel(newYear[0], newYear[1]), 'Thu 31 Dec – Fri 1 Jan')
  assert.equal(pageLabel(undefined), '')
  assert.equal(hourWord('2026-12-18T12:00'), 'noon')
  assert.equal(hourWord('2026-12-18T00:00'), 'midnight')
  assert.equal(hourWord('2026-12-18T15:00'), '3 PM')
})

const day = (over = {}) => {
  const n = 12
  return {
    current: { time: '2026-12-18T09:15', weather_code: 1, visibility: 24000, ...over.current },
    hourly: hourly('2026-12-18T09', {
      temperature_2m: [26, 28, 30, 32, 33, 34, 33, 31, 29, 27, 26, 25],
      precipitation_probability: flat(n, 0),
      wind_speed_10m: flat(n, 8),
      uv_index: [3, 5, 7, 8, 9, 8, 6, 3, 1, 0, 0, 0],
      is_day: [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0],
      weather_code: flat(n, 1),
      ...over.hourly,
    }),
  }
}
test('today at a glance summarises rain, heat, wind, haze and UV', () => {
  assert.equal(
    glance(day(), '°C', '2026-12-18T09:20'),
    'Dry for the rest of today, hottest around 2 PM at 34°, very high UV around 1 PM.',
  )
  assert.equal(
    glance(day(), '°F', '2026-12-18T09:20'),
    'Dry for the rest of today, hottest around 2 PM at 93°, very high UV around 1 PM.',
  )
  const rainy = day({
    hourly: { precipitation_probability: [0, 0, 10, 20, 45, 70, 80, 40, 0, 0, 0, 0] },
  })
  assert.match(glance(rainy, '°C', '2026-12-18T09:00'), /^Rain likely around 2 PM, /)
  // A high chance this hour under a dry sky is not rain falling now.
  const chance = day({ hourly: { precipitation_probability: [85, 40, ...flat(10, 0)] } })
  assert.match(glance(chance, '°C', '2026-12-18T09:00'), /^Rain possible \(85%\), /)
  const showers = day({
    hourly: { precipitation_probability: [0, 0, 10, 35, 20, 0, 0, 0, 0, 0, 0, 0] },
  })
  assert.match(glance(showers, '°C', '2026-12-18T09:00'), /^35% chance of rain around noon/)
  const raining = day({ hourly: { weather_code: flat(12, 63) }, current: { weather_code: 63 } })
  assert.match(glance(raining, '°C', '2026-12-18T09:00'), /^Rain now/)
  const windy = day({ hourly: { wind_speed_10m: [8, 8, 31, 36, 20, 8, 8, 8, 8, 8, 8, 8] } })
  assert.match(glance(windy, '°C', '2026-12-18T09:00'), /windy around noon \(36 km\/h\)/)
  const hazy = day({ current: { visibility: 3200 }, hourly: { uv_index: flat(12, 2) } })
  assert.match(glance(hazy, '°C', '2026-12-18T09:00'), /hazy, visibility 3.2 km\.$/)
})
test('glance handles evenings, missing values and stale data', () => {
  const evening = {
    current: { time: '2026-12-18T21:10', weather_code: 0 },
    hourly: hourly('2026-12-18T21', {
      temperature_2m: [27, 26, 25, 24, 23, 23, 22, 22, 22, 21, 21, 22],
      precipitation_probability: flat(12, 0),
      is_day: flat(12, 0),
    }),
  }
  assert.equal(
    glance(evening, '°C', '2026-12-18T21:30'),
    'Dry overnight, cooling to 21° around 6 AM.',
  )
  const unknown = {
    current: { time: '2026-12-18T09:00' },
    hourly: hourly('2026-12-18T09', { temperature_2m: flat(6, null) }),
  }
  assert.equal(glance(unknown, '°C', '2026-12-18T09:00'), '')
  assert.equal(glance(day(), '°C', '2026-12-25T09:00'), '', 'no summary from outdated data')
  assert.equal(glance({}, '°C', '2026-12-18T09:00'), '')
  const broken = { hourly: { time: ['2026-12-18T09:00'], precipitation_probability: null } }
  assert.equal(glance(broken, '°C', '2026-12-18T09:10'), '')
})

test('days, durations and the sun path respect WAT dates', () => {
  const times = ['2026-12-17', '2026-12-18', '2026-12-19']
  assert.equal(dayIndex(times, '2026-12-18T00:10'), 1)
  assert.equal(dayIndex(times, '2027-01-05T00:10'), 0)
  assert.equal(dayIndex(undefined, '2026-12-18T00:10'), 0)
  assert.equal(dayIndex('2026-12-18', '2026-12-18T00:10'), 0, 'a string is not a list of days')
  assert.equal(dayIndex('xx2026-12-18', '2026-12-18T00:10'), 0)
  assert.equal(dayLabel('2026-12-18', '2026-12-18T23:59'), 'Today')
  assert.equal(dayLabel('2026-12-19', '2026-12-18T23:59'), 'Sat 19')
  assert.equal(duration(696), '11 h 36 min')
  assert.equal(duration(120), '2 h')
  assert.equal(duration(59.6), '1 h')
  assert.equal(duration(25), '25 min')
  assert.equal(duration(-5), '—')
  assert.equal(duration(NaN), '—')
  assert.equal(daylight('2026-12-18T06:38', '2026-12-18T18:14'), '11 h 36 min')
  assert.equal(daylight(null, '2026-12-18T18:14'), '—')
  const rise = '2026-12-18T06:38',
    set = '2026-12-18T18:14'
  assert.deepEqual(sunState(rise, set, '2026-12-18T06:00'), {
    length: 696,
    phase: 'before',
    progress: 0,
    left: 38,
  })
  assert.equal(sunState(rise, set, '2026-12-18T12:26').progress, 0.5)
  assert.equal(sunState(rise, set, '2026-12-18T12:26').left, 348)
  assert.equal(sunState(rise, set, '2026-12-18T18:14').phase, 'after')
  assert.equal(sunState(rise, set, '2026-12-19T07:00').phase, null)
  assert.equal(sunState(null, set, '2026-12-18T12:00'), null)
  assert.equal(sunState(set, rise, '2026-12-18T12:00'), null)
  assert.deepEqual(arcPoint(0), [16, 84])
  assert.deepEqual(arcPoint(0.5), [110, 18])
  assert.deepEqual(arcPoint(1), [204, 84])
  assert.deepEqual(arcPoint(7), [204, 84])
})

test('wind, comfort, visibility and rain wording', () => {
  assert.deepEqual(compass(57), { name: 'northeast', short: 'NE' })
  assert.deepEqual(compass(0), { name: 'north', short: 'N' })
  assert.deepEqual(compass(359), { name: 'north', short: 'N' })
  assert.deepEqual(compass(-90), { name: 'west', short: 'W' })
  assert.equal(compass(null), null)
  assert.equal(compass(undefined), null)
  assert.equal(windWord(0), 'Calm')
  assert.equal(windWord(10.5), 'Light')
  assert.equal(windWord(35), 'Breezy')
  assert.equal(windWord(null), '')
  assert.equal(dewWord(-0.2), 'Dry')
  assert.equal(dewWord(18), 'Humid')
  assert.equal(dewWord(25), 'Oppressive')
  assert.equal(dewWord(undefined), '')
  assert.equal(cloudWord(0), 'Clear')
  assert.equal(cloudWord(100), 'Overcast')
  assert.equal(pressureWord(1012.4), 'Normal')
  assert.equal(pressureWord(1005), 'Low')
  assert.equal(pressureWord(null), '')
  assert.equal(km(11660), '12 km')
  assert.equal(km(9950), '10 km')
  assert.equal(km(3240), '3.2 km')
  assert.equal(km(0), '0 km')
  assert.equal(km(null), '—', 'missing visibility is not 0 km')
  assert.equal(visibilityWord(3000, 20), 'Poor')
  assert.equal(visibilityWord(6000, 20), 'Hazy')
  assert.equal(visibilityWord(6000, 80), 'Moderate')
  assert.equal(visibilityWord(null, 80), '')
  assert.equal(mm(0), '0 mm')
  assert.equal(mm(0.30000000000000004), '0.3 mm')
  assert.equal(mm(12.46), '12 mm')
  assert.equal(mm(null), '—')
})

test('daily range bars share one scale and survive gaps', () => {
  const days = [
    { temperature_2m_min: 20, temperature_2m_max: 30 },
    { temperature_2m_min: 22, temperature_2m_max: 35 },
    { temperature_2m_min: null, temperature_2m_max: null },
  ]
  const range = tempRange(days)
  assert.deepEqual(range, { min: 20, max: 35 })
  assert.deepEqual(trackSpan(20, 30, range.min, range.max), { left: 0, right: 100 / 3 })
  assert.equal(trackSpan(null, 30, 20, 35), null)
  assert.deepEqual(trackSpan(25, 25, 25, 25), { left: 0, right: 0 })
  assert.equal(tempRange([]), null)
  assert.equal(tempRange([days[2]]), null)
  assert.deepEqual(runs([0, 1, 1, 0, 1].map(Boolean)), [
    [1, 2],
    [4, 1],
  ])
  assert.deepEqual(runs([]), [])
})

test('hourly pages, swipes and arrow keys', () => {
  assert.deepEqual(paging(0, 20), { at: 0, last: 12, page: 1, count: 3 })
  assert.deepEqual(paging(8, 20), { at: 8, last: 12, page: 2, count: 3 })
  assert.deepEqual(paging(99, 20), { at: 12, last: 12, page: 3, count: 3 }, 'clamped to the end')
  assert.deepEqual(paging(-3, 20).at, 0)
  assert.deepEqual(paging(NaN, 20).at, 0)
  assert.deepEqual(paging(0, 5), { at: 0, last: 0, page: 1, count: 1 })
  assert.deepEqual(paging(0, 0), { at: 0, last: 0, page: 1, count: 1 })
  assert.deepEqual(paging(16, 24), { at: 16, last: 16, page: 3, count: 3 })
  // The short last page ends on the final hour; going back returns to the regular pages.
  assert.equal(turn(0, 1, 20), 8)
  assert.equal(turn(8, 1, 20), 12)
  assert.equal(turn(12, 1, 20), 12)
  assert.equal(turn(12, -1, 20), 8)
  assert.equal(turn(8, -1, 20), 0)
  assert.equal(turn(0, -1, 20), 0)
  // Arrow keys walk hour by hour and cross page ends.
  assert.deepEqual(hourStep(0, 3, 1, 20), { at: 0, index: 4 })
  assert.deepEqual(hourStep(0, 7, 1, 20), { at: 8, index: 0 })
  assert.deepEqual(hourStep(8, 0, -1, 20), { at: 0, index: 7 })
  assert.deepEqual(hourStep(8, 7, 1, 20), { at: 12, index: 4 }, 'hour 16 on the last page')
  assert.deepEqual(hourStep(12, 0, -1, 20), { at: 8, index: 3 }, 'hour 11 on the page before')
  assert.equal(hourStep(0, 0, -1, 20), null)
  assert.equal(hourStep(12, 7, 1, 20), null)
  assert.equal(hourStep(0, 4, 1, 5), null)
  // Swipes: the finger moving left shows later hours; short or mostly vertical moves do not count.
  assert.equal(swipe(-60, 5), 1)
  assert.equal(swipe(80, -20), -1)
  assert.equal(swipe(-30, 0), 0)
  assert.equal(swipe(-60, 50), 0)
  assert.equal(swipe(NaN, 0), 0)
})

test('updated time of the current conditions', () => {
  assert.equal(updatedText('2026-12-18T07:30', '2026-12-18T07:41'), '7:30 AM')
  assert.equal(updatedText('2026-12-17T22:15', '2026-12-18T07:41'), '17 Dec, 10:15 PM')
  assert.equal(updatedText(12345, '2026-12-18T07:41'), '')
  assert.equal(updatedText('2026-12-18', '2026-12-18T07:41'), '')
  assert.equal(updatedText(undefined, '2026-12-18T07:41'), '')
})

test('week summary names the warmest day and the likeliest rain', () => {
  const week = (highs, rain) =>
    highs.map((h, i) => ({
      time: '2026-12-' + (18 + i),
      temperature_2m_max: h,
      precipitation_probability_max: rain[i],
    }))
  const now = '2026-12-18T09:00'
  assert.equal(
    weekSummary(week([31, 33, 34.4, 32], [0, 10, 70, 80]), '°C', now),
    'Warmest Sun (34°). Rain most likely Mon (80%).',
  )
  assert.equal(
    weekSummary(week([35, 33], [25, 5]), '°F', now),
    'Warmest today (95°). Small chance of rain, highest today (25%).',
  )
  assert.equal(
    weekSummary(week([30, 30.4, 30], [0, 5, 0]), '°C', now),
    'Highs near 30° every day. Rain unlikely.',
  )
  assert.equal(
    weekSummary(week([30, 32], [null, 60]), '°C', now),
    'Warmest Sat (32°).',
    'rain sentence left out when a chance is missing',
  )
  assert.equal(
    weekSummary(week([30, undefined], [55, 60]), '°C', now),
    'Rain most likely Sat (60%).',
  )
  assert.equal(weekSummary(week([null, null], [null, null]), '°C', now), '')
  assert.equal(weekSummary(week([30], [0]), '°C', now), '', 'one day is not a week')
  assert.equal(weekSummary([], '°C', now), '')
  assert.equal(weekSummary('soon', '°C', now), '')
  assert.equal(weekSummary([{ time: 7 }, null], '°C', now), '')
})

test('hour and day buttons have descriptive names', () => {
  const r = {
    time: '2026-12-19T03:00',
    temperature_2m: 21.4,
    weather_code: 0,
    is_day: 0,
    precipitation_probability: 0,
    wind_speed_10m: 7.6,
  }
  assert.equal(
    hourText(r, '°C', false, '2026-12-18T22:00'),
    '3 AM Saturday: 21°C, Clear sky, 0% chance of rain, wind 8 km/h',
  )
  assert.equal(
    hourText({ time: '2026-12-18T22:00' }, '°F', true, '2026-12-18T22:10'),
    'Now: Unavailable',
  )
  assert.equal(
    hourText({ ...r, wind_gusts_10m: 31.6 }, '°C', false, '2026-12-19T01:00'),
    '3 AM: 21°C, Clear sky, 0% chance of rain, wind 8 km/h, gusts 32 km/h',
  )
  const d = {
    time: '2026-12-18',
    weather_code: 3,
    temperature_2m_max: 34.4,
    temperature_2m_min: 22.6,
    precipitation_probability_max: 0,
  }
  assert.equal(
    dayText(d, '°F', '2026-12-18T09:00'),
    'Today: Overcast, high 94°F, low 73°F, 0% chance of rain',
  )
  assert.equal(
    dayText({ time: '2026-12-20' }, '°C', '2026-12-18T09:00'),
    'Sunday 20 December: Unavailable',
  )
})

test('today\'s row uses the most severe code of the hours still to come', () => {
  const weather = day({ hourly: { weather_code: [1, 1, 3, 2, ...flat(8, 1)] } })
  // 11:00 is overcast (3); once it has passed only sun and a little cloud remain
  assert.equal(todayCode(weather, '2026-12-18T09:20', 61), 3)
  assert.equal(todayCode(weather, '2026-12-18T12:05', 61), 2)
  assert.equal(todayCode(weather, '2026-12-19T10:00', 61), 61, 'no hours left today')
  assert.equal(todayCode({}, '2026-12-18T10:00', 61), 61)
})
