import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  stats,
  selectPeriod,
  preceding,
  compare,
  describeChange,
  chunk,
  tableRows,
  csvCell,
  toCSV,
  csvRows,
  fileName,
  slug,
  summaryText,
  convert,
  convertDelta,
  ticks,
  colourFor,
  addDays,
  range,
  shortRange,
  stepPeriod,
  periodLimits,
  tileChange,
  headline,
  peak,
} from '../src/reportData.js'

// Consecutive days from start; values via fn(i) so periods are predictable
function series(start, n, fn = () => ({})) {
  return Array.from({ length: n }, (_, i) => ({
    time: addDays(start, i),
    temperature_2m_mean: 25,
    temperature_2m_max: 30,
    temperature_2m_min: 20,
    precipitation_sum: 0,
    ...fn(i),
  }))
}

test('stats find extremes with dates, rain days and the wettest day', () => {
  const days = series('2026-11-01', 5, (i) => ({
    temperature_2m_max: [31, 35, 33, 35, 29][i],
    temperature_2m_min: [21, 19, 22, 19, 23][i],
    temperature_2m_mean: [24, 26, 28, 30, 32][i],
    precipitation_sum: [0, 0.4, 12.5, 1, 0][i],
  }))
  const s = stats(days)
  assert.equal(s.mean, 28)
  assert.equal(s.high, 35)
  assert.equal(s.highDay, '2026-11-02')
  assert.equal(s.low, 19)
  assert.equal(s.lowDay, '2026-11-02')
  assert.equal(s.rain, 13.9)
  assert.equal(s.rainDays, 2)
  assert.deepEqual(s.wettest, { time: '2026-11-03', rain: 12.5 })
  assert.equal(s.missing, 0)
  assert.equal(stats(series('2026-11-01', 3)).wettest, null)
})

test('stats skip missing values and count incomplete days instead of inventing data', () => {
  const days = series('2026-11-01', 4, (i) => ({
    precipitation_sum: [2, null, 3, undefined][i],
    temperature_2m_mean: [20, 30, null, 40][i],
  }))
  const s = stats(days)
  assert.equal(s.missing, 3)
  assert.equal(s.rain, 5)
  assert.equal(s.mean, 30)
  const empty = stats([])
  assert.equal(empty.mean, null)
  assert.equal(empty.rain, null)
  assert.equal(empty.highDay, null)
})

test('history excludes today and selects rolling and calendar periods', () => {
  const all = series('2026-09-17', 92) // ends 2026-12-17, which is today
  const day = '2026-12-17'
  const week = selectPeriod(all, { monthly: false, day })
  assert.equal(week.days.length, 7)
  assert.equal(week.days.at(-1).time, '2026-12-16')
  assert.equal(week.previous.end, '2026-12-09')
  assert.equal(week.previous.days.length, 7)
  const month = selectPeriod(all, { monthly: true, calendar: true, day })
  assert.equal(month.days[0].time, '2026-11-01')
  assert.equal(month.days.at(-1).time, '2026-11-30')
  assert.equal(month.count, 30)
  assert.equal(month.previous.start, '2026-10-01')
  assert.equal(month.previous.days.length, 31)
  const calWeek = selectPeriod(all, { monthly: false, calendar: true, day })
  assert.equal(calWeek.days[0].time, '2026-12-07') // Monday
  assert.equal(calWeek.end, '2026-12-13') // Sunday
  assert.equal(calWeek.previous.start, '2026-11-30')
})

test('calendar periods at month and week boundaries and the 92-day window edge', () => {
  // First of the month: the month just finished is complete and is the one shown
  const dec1 = selectPeriod(series('2026-08-31', 92), { monthly: true, calendar: true, day: '2026-12-01' })
  assert.equal(dec1.days[0].time, '2026-11-01')
  assert.equal(dec1.days.length, 30)
  assert.equal(dec1.previous.start, '2026-10-01')
  // On a Monday the last calendar week ended yesterday
  const monday = selectPeriod(series('2026-09-13', 92), { monthly: false, calendar: true, day: '2026-12-14' })
  assert.equal(monday.days[0].time, '2026-12-07')
  assert.equal(monday.end, '2026-12-13')
  // 31st of a 31-day month: 92 days still hold July and all of June for the comparison
  const aug31 = selectPeriod(series('2026-05-31', 92), { monthly: true, calendar: true, day: '2026-08-31' })
  assert.equal(aug31.days.length, 31)
  assert.equal(aug31.previous.days.length, 30)
  assert.equal(aug31.previous.start, '2026-06-01')
  // February
  const mar = selectPeriod(series('2026-12-07', 92), { monthly: true, calendar: true, day: '2027-03-09' })
  assert.equal(mar.count, 28)
  assert.equal(mar.days.at(-1).time, '2027-02-28')
})

test('history rejects end dates outside the data and flags short periods', () => {
  const all = series('2026-09-17', 92)
  const day = '2026-12-17'
  const late = selectPeriod(all, { monthly: false, end: '2026-12-17', day })
  assert.equal(late.error, 'range')
  assert.equal(late.max, '2026-12-16')
  const early = selectPeriod(all, { monthly: true, end: '2026-09-20', day })
  assert.equal(early.error, 'range')
  assert.equal(early.min, '2026-10-16')
  const first = selectPeriod(all, { monthly: true, end: '2026-10-16', day })
  assert.equal(first.days.length, 30)
  assert.equal(first.previous, null) // not enough earlier data
  const short = selectPeriod(series('2026-12-10', 4), { monthly: false, day })
  assert.equal(short.days.length, 4)
  assert.equal(short.missing, 3)
  assert.equal(selectPeriod([], { monthly: false, day }).error, 'empty')
})

test('forecasts start today even when cached data begins earlier', () => {
  const all = series('2026-12-14', 14)
  const f = selectPeriod(all, { forecast: true, monthly: false, day: '2026-12-17' })
  assert.equal(f.days[0].time, '2026-12-17')
  assert.equal(f.days.length, 7)
  const outlook = selectPeriod(series('2026-12-18', 30), { forecast: true, monthly: true, day: '2026-12-17' })
  assert.equal(outlook.days.length, 30)
  assert.equal(outlook.missing, 0)
  const stale = selectPeriod(series('2026-12-01', 14), { forecast: true, monthly: false, day: '2026-12-17' })
  assert.equal(stale.error, 'empty')
})

test('preceding period must be complete', () => {
  const all = series('2026-11-01', 20)
  assert.equal(preceding(all, '2026-11-08', 7).days.length, 7)
  all[3].precipitation_sum = null
  assert.equal(preceding(all, '2026-11-08', 7), null)
  assert.equal(preceding(all, '2026-11-03', 7), null)
})

test('comparison wording converts differences without the Fahrenheit offset', () => {
  const change = compare({ mean: 27, rain: 10, rainDays: 3 }, { mean: 26, rain: 22.4, rainDays: 4 })
  assert.equal(change.mean, 1)
  assert.equal(describeChange(change, '°C'), '1.0°C warmer on average, 12.4 mm less rain, 1 fewer rain day')
  assert.equal(describeChange(change, '°F'), '1.8°F warmer on average, 12.4 mm less rain, 1 fewer rain day')
  assert.equal(
    describeChange(compare({ mean: 25, rain: 5, rainDays: 2 }, { mean: 25.5, rain: 5, rainDays: 0 }), '°C'),
    '0.5°C cooler on average, same rainfall, 2 more rain days',
  )
  assert.equal(compare(null, {}), null)
  assert.equal(describeChange(null, '°C'), '')
})

test('unit conversion keeps zero and nulls', () => {
  assert.equal(convert(0, '°F'), 32)
  assert.equal(convert(30, '°C'), 30)
  assert.equal(convert(null, '°F'), null)
  assert.equal(convertDelta(-2, '°F'), -3.6)
})

test('outlook groups 30 days into four weeks and two remaining days', () => {
  const groups = chunk(series('2026-12-18', 30))
  assert.deepEqual(
    groups.map((g) => g.length),
    [7, 7, 7, 7, 2],
  )
  const rows = tableRows(groups, '°F')
  assert.equal(rows.length, 5)
  assert.equal(rows[0].start, '2026-12-18')
  assert.equal(rows[0].end, '2026-12-24')
  assert.equal(rows[4].days, 2)
  assert.equal(rows[0].high, 86)
  assert.equal(rows[0].low, 68)
  assert.equal(tableRows([[], []], '°C').length, 0)
})

test('CSV cells neutralise formulas and escape quotes and commas', () => {
  assert.equal(csvCell('=cmd|"/C calc"!A0'), '"\'=cmd|""/C calc""!A0"')
  assert.equal(csvCell('+SUM(A1)'), '"\'+SUM(A1)"')
  assert.equal(csvCell('@home'), '"\'@home"')
  assert.equal(csvCell('-2+3'), '"\'-2+3"')
  assert.equal(csvCell(' =1+1'), '"\' =1+1"')
  assert.equal(csvCell('\tcmd'), '"\'\tcmd"')
  assert.equal(csvCell('Farm, "North"'), '"Farm, ""North"""')
  assert.equal(csvCell(-1.5), '"-1.5"')
  assert.equal(csvCell(0), '"0"')
  assert.equal(csvCell(null), '')
  const csv = toCSV([['a', 'b'], ['c']])
  assert.ok(csv.startsWith('﻿'))
  assert.equal(csv.slice(1), '"a","b"\r\n"c"')
})

test('CSV rows carry place, period, source and converted values', () => {
  const days = series('2026-11-01', 7, (i) => ({ temperature_2m_max: 30 + i, precipitation_sum: i }))
  const summary = stats(days)
  const rows = csvRows({
    place: { name: '=cmd', lat: 9.1, lon: 7.4 },
    title: 'Weekly weather report',
    kind: 'History weekly',
    source: 'Open-Meteo · Historical model estimates',
    cached: false,
    unit: '°F',
    days,
    summary,
    rows: tableRows(days.map((d) => [d]), '°F'),
    change: '1.0°F warmer on average',
    changeLabel: 'October',
    count: 7,
  })
  const csv = toCSV(rows)
  assert.ok(csv.includes('"\'=cmd"'))
  assert.ok(csv.includes('Open-Meteo'))
  assert.ok(csv.includes('"Mean °F"'))
  assert.ok(csv.includes('"96.8"')) // highest 36°C
  assert.ok(csv.includes('"Wettest day","2026-11-07","6.0"'))
  assert.ok(csv.includes('"Rain days (>= 1 mm)","6"'))
  assert.ok(csv.includes('"Compared with October","1.0°F warmer on average"'))
  assert.ok(!csv.includes('Incomplete'))
  assert.equal(rows.filter((r) => r[0] === '2026-11-01').length, 2)
  // Outlook: no rain-day count; a short period is flagged
  const outlook = toCSV(
    csvRows({
      place: { name: 'Owo', lat: 7, lon: 5 },
      title: 'Monthly outlook',
      kind: 'Outlook Monthly',
      source: 'x',
      unit: '°C',
      days: days.slice(0, 5),
      summary: stats(days.slice(0, 5)),
      rows: [],
      count: 7,
    }),
  )
  assert.ok(!outlook.includes('Rain days'))
  assert.ok(outlook.includes('"Incomplete","2","day(s)"'))
})

test('CSV leaves missing values empty so columns stay numeric', () => {
  const days = series('2026-11-01', 3, (i) =>
    i === 1 ? { temperature_2m_mean: null, temperature_2m_max: null, precipitation_sum: null } : {},
  )
  const csv = toCSV(
    csvRows({
      place: { name: 'Owo', lat: 7, lon: 5 },
      title: 'x',
      kind: 'History Weekly',
      source: 'x',
      unit: '°C',
      days,
      summary: stats(days),
      rows: tableRows(days.map((d) => [d]), '°C'),
      count: 3,
    }),
  )
  assert.ok(csv.includes('"2026-11-02","2026-11-02","1","","20.0","","","1 day(s) missing"'))
  assert.ok(!csv.includes('—'))
  assert.ok(csv.includes('"Incomplete","1","day(s)"'))
})

test('file names are safe and descriptive', () => {
  assert.equal(slug('Ọ̀yọ́ Farm / "North"'), 'oyo-farm-north')
  assert.equal(slug('=cmd'), 'cmd')
  assert.equal(slug('***'), 'location')
  assert.equal(
    fileName({ name: '9.2489°N, 7.1234°E' }, 'History monthly', '2026-11-01', '2026-11-30'),
    'NaijaSky-9-2489-n-7-1234-e-history-monthly-2026-11-01-to-2026-11-30.csv',
  )
})

test('plain-text summary is short, unit aware and leaves out coordinates', () => {
  const days = series('2026-11-01', 7, (i) => ({ precipitation_sum: i === 2 ? 8.25 : 0 }))
  const text = summaryText({
    place: { name: 'Owo', lat: 7.19, lon: 5.58 },
    heading: 'Weekly weather report',
    days,
    summary: stats(days),
    unit: '°F',
    change: '1.8°F warmer on average',
  })
  assert.match(text, /^NaijaSky: Owo\nWeekly weather report, 1 Nov – 7 Nov 2026\n/)
  assert.ok(text.includes('Average 77.0°F, high 86.0°F (1 Nov), low 68.0°F (1 Nov)'))
  assert.ok(text.includes('Rain 8.3 mm in total, 1 rain day, wettest 3 Nov (8.3 mm)'))
  assert.ok(text.includes('Vs previous period: 1.8°F warmer'))
  const named = summaryText({ place: { name: 'Owo' }, heading: 'x', days, summary: stats(days) })
  assert.ok(!named.includes('Vs '))
  assert.ok(
    summaryText({ place: { name: 'Owo' }, heading: 'x', days, summary: stats(days), change: 'c', changeLabel: 'October' }).includes('Vs October: c'),
  )
  assert.ok(!text.includes('7.19'))
  assert.ok(!text.includes('Incomplete'))
  const partial = summaryText({
    place: { name: 'Owo' },
    heading: 'x',
    days: days.slice(0, 5),
    summary: stats(days.slice(0, 5)),
    unit: '°C',
    count: 7,
    seasonal: true,
  })
  assert.ok(partial.includes('Incomplete: 2 day(s) without data'))
  assert.ok(!partial.includes('rain day'))
})

test('date ranges and axis ticks', () => {
  assert.equal(range('2026-12-18', '2027-01-16'), '18 Dec 2026 – 16 Jan 2027')
  assert.equal(range('2026-11-01', '2026-11-01'), '1 Nov 2026')
  assert.equal(shortRange('2026-12-18', '2026-12-24'), '18–24 Dec')
  assert.equal(shortRange('2026-12-29', '2027-01-04'), '29 Dec – 4 Jan')
  assert.equal(shortRange('2027-01-16', '2027-01-16'), '16 Jan')
  assert.deepEqual(ticks(19.2, 35.6), [15, 20, 25, 30, 35, 40])
  assert.deepEqual(ticks(0, 0), [-1, -0.5, 0, 0.5, 1])
  assert.deepEqual(ticks(null, 3), [])
})

test('map colour scales clamp and interpolate', () => {
  assert.equal(colourFor('Humidity', 0), '#d6a85a')
  assert.equal(colourFor('Humidity', 150), '#2a6fa8')
  assert.equal(colourFor('Temperature', -20), '#3d7fd1')
  assert.match(colourFor('Wind speed', 13), /^#[0-9a-f]{6}$/)
  assert.equal(colourFor('Humidity', null), null)
  assert.equal(colourFor('Unknown', 3), null)
})

test('period steppers move by whole periods and stop at the data limits', () => {
  const limits = { min: '2026-10-16', max: '2026-12-16' }
  assert.equal(stepPeriod('2026-12-16', -7, limits), '2026-12-09')
  assert.equal(stepPeriod('2026-12-09', 7, limits), '2026-12-16')
  assert.equal(stepPeriod('2026-12-16', -30, limits), '2026-11-16')
  assert.equal(stepPeriod('2026-11-30', -30, limits), '2026-10-31') // from a calendar month
  assert.equal(stepPeriod('2026-10-20', -7, limits), '2026-10-16') // clamped to the first
  assert.equal(stepPeriod('2026-12-12', 7, limits), '2026-12-16') // clamped to the latest
  assert.equal(stepPeriod('2026-03-03', -7, { min: '2026-02-01', max: '2026-04-01' }), '2026-02-24')
  assert.deepEqual(periodLimits('2026-12-16', limits), { earlier: true, later: false })
  assert.deepEqual(periodLimits('2026-10-16', limits), { earlier: false, later: true })
  assert.deepEqual(periodLimits('2026-11-16', limits), { earlier: true, later: true })
  assert.deepEqual(periodLimits('', limits), { earlier: false, later: false })
  // Stepping a real selection back lands on a complete period of the same length
  const all = series('2026-09-17', 92)
  const day = '2026-12-17'
  const week = selectPeriod(all, { monthly: false, day })
  const back = selectPeriod(all, { monthly: false, day, end: stepPeriod(week.end, -7, week) })
  assert.ok(!back.error)
  assert.equal(back.days.length, 7)
  assert.equal(back.days.at(-1).time, '2026-12-09')
})

test('tile change lines name the previous period and convert units', () => {
  const change = compare({ mean: 27.2, rain: 10, rainDays: 3 }, { mean: 26, rain: 4.9, rainDays: 1 })
  assert.deepEqual(tileChange(change, '°C'), { mean: '↑ 1.2° warmer', rain: '↑ 5.1 mm' })
  assert.equal(tileChange(change, '°F').mean, '↑ 2.2° warmer')
  const same = tileChange(compare({ mean: 25, rain: 0 }, { mean: 25.02, rain: 0 }), '°C')
  assert.deepEqual(same, { mean: 'No change', rain: '' })
  assert.deepEqual(tileChange(compare({ mean: 24, rain: 1 }, { mean: 25, rain: 3 }), '°C'), {
    mean: '↓ 1.0° cooler',
    rain: '↓ 2.0 mm',
  })
  assert.deepEqual(tileChange(null, '°C'), { mean: '', rain: '' })
})

test('headline sums a period up in one plain sentence', () => {
  const hot = stats(
    series('2026-12-01', 7, (i) => ({ temperature_2m_mean: 30, temperature_2m_max: 34 + (i === 3) })),
  )
  assert.equal(
    headline(hot, null, { unit: '°C', noun: 'week' }),
    'A hot, dry week: highs to 35°C and no rain.',
  )
  assert.equal(
    headline(hot, null, { unit: '°F', noun: 'week', ahead: true }),
    'A hot, dry week ahead: highs to 95°F and no rain expected.',
  )
  const wet = stats(
    series('2026-07-01', 30, (i) => ({ temperature_2m_mean: 24, precipitation_sum: i % 2 ? 12 : 0 })),
  )
  assert.equal(
    headline(wet, { mean: -1.4 }, { noun: '30 days' }),
    'A mild, wet 30 days, cooler than the 30 days before: highs to 30°C and 180 mm of rain.',
  )
  const showers = stats(
    series('2026-07-01', 7, (i) => ({ temperature_2m_mean: 26, precipitation_sum: i ? 0 : 6.25 })),
  )
  assert.equal(
    headline(showers, { mean: 1.6 }, { noun: 'month' }),
    'A warm, mostly dry month, warmer than the one before: highs to 30°C and 6.3 mm of rain.',
  )
  // Small changes are left to the tiles; ensemble totals are "about"
  const drizzle = stats(
    series('2026-07-01', 7, (i) => ({ temperature_2m_mean: 18, precipitation_sum: i ? 0 : 0.4 })),
  )
  assert.equal(
    headline(drizzle, { mean: 0.6 }, { noun: 'month', ahead: true, estimate: true }),
    'A cool, mostly dry month ahead: highs to 30°C and about 0.4 mm of rain.',
  )
  const none = { temperature_2m_mean: null, temperature_2m_max: null, precipitation_sum: null }
  assert.equal(headline(stats(series('2026-07-01', 2, () => none)), null, { noun: 'week' }), '')
  assert.equal(headline(null), '')
})

test('peak finds the first highest value above a floor', () => {
  const list = [{ v: 1 }, { v: 4 }, { v: null }, { v: 4 }, { v: 2 }]
  assert.equal(peak(list, 'v'), list[1])
  assert.equal(peak([{ v: 0 }, { v: 0 }], 'v', 0), null)
  assert.equal(peak([], 'v'), null)
})
