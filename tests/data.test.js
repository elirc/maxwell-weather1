import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parsePoint,
  looksLikePoint,
  previousPeriod,
  degree,
  temp,
  round,
  clock,
  fmt,
  wat,
  rows,
  summarise,
  condition,
  bearing,
  uvLabel,
  valid,
  point,
  keyOf,
  urlFor,
  towns,
  get,
  save,
  isPlace,
  shift,
  remember,
  parseLink,
  linkFor,
  resolveTheme,
  ago,
  cleanName,
  cacheResponse,
  clearResponses,
  readJSON,
  readFresh,
  errorText,
  nearest,
  nearText,
  unnamed,
} from '../src/data.js'
test('coordinates accept decimal places and reject unsupported regions', () => {
  assert.equal(parsePoint(' 7.09, 3.99 ').lat, 7.09)
  assert.equal(parsePoint('7.09 3.99').lon, 3.99)
  for (const text of ['Lagos', '4, -9', '12', '45,9', '10,6abc', '-9.2, 7.1', '9.27.1'])
    assert.equal(parsePoint(text), undefined, text)
})
test('coordinates accept hemisphere letters, degree signs and longitude first', () => {
  for (const text of ['9.2N 7.1E', '9.2n, 7.1e', '9.2°N, 7.1°E', '9.2 N 7.1 E', '7.1E 9.2N', '9.2N7.1E'])
    assert.deepEqual(parsePoint(text), { name: '9.2000°N, 7.1000°E', lat: 9.2, lon: 7.1 }, text)
  assert.equal(parsePoint('9.2S 7.1E'), undefined)
  assert.equal(parsePoint('9.2N 7.1W'), undefined)
  assert.equal(parsePoint('9.2N 7.1N'), undefined)
  assert.equal(parsePoint(point(9.2489, 7.1234).name).lat, 9.2489)
  assert.ok(looksLikePoint('9.2N 7.1E') && looksLikePoint('9.08, 7.39') && looksLikePoint('12'))
  assert.ok(!looksLikePoint('Nsukka') && !looksLikePoint('9 Mile Corner') && !looksLikePoint(''))
})
test('points round, key and validate consistently', () => {
  assert.deepEqual(point('9.123456', 7.5), { name: '9.1235°N, 7.5000°E', lat: 9.12346, lon: 7.5 })
  assert.equal(point(9, 7, 'Farm').name, 'Farm')
  assert.equal(keyOf({ lat: 9.1, lon: 7 }), '9.1,7')
  assert.ok(valid(4, 2) && valid(14.5, 15) && !valid(3.99, 7) && !valid(9, 15.01))
  assert.ok(towns.every((t) => valid(t.lat, t.lon) && t.state))
  assert.equal(new Set(towns.map(keyOf)).size, towns.length)
  assert.ok(isPlace(towns[0]) && !isPlace({ name: ' ', lat: 9, lon: 7 }) && !isPlace(null))
  assert.ok(!isPlace({ name: 'x', lat: 1, lon: 7 }))
})
test('api urls join several places', () => {
  assert.equal(urlFor('weather', { lat: 9, lon: 7.5 }), '/api/weather?lat=9&lon=7.5')
  assert.equal(
    urlFor('nearby', [
      { lat: 9, lon: 7 },
      { lat: 6.5, lon: 3.4 },
    ]),
    '/api/nearby?lat=9,6.5&lon=7,3.4',
  )
})
test('temperature and local time retain zeros and do not invent missing values', () => {
  assert.equal(degree(0, '°F', true), '32°F')
  assert.equal(degree(-0.4, '°C'), '0°')
  assert.equal(degree(null, '°C'), '—')
  assert.equal(degree(NaN, '°F', true), '—')
  assert.equal(temp(100, '°F'), 212)
  assert.equal(temp(21, '°C'), 21)
  assert.equal(round(4.5, '%'), '5%')
  assert.equal(round(undefined, '%'), '—')
  assert.equal(clock('2026-12-31T00:01'), '12:01 AM')
  assert.equal(clock('2026-12-31T12:00'), '12:00 PM')
  assert.equal(clock('2026-12-31T23:45', true), '11 PM')
  assert.equal(clock(undefined), '—')
})
test('dates format in WAT without the viewer timezone shifting them', () => {
  assert.equal(fmt('2026-12-31T23:30'), '31 Dec')
  assert.equal(fmt('2026-01-01', { weekday: 'short', day: 'numeric' }), 'Thu 1')
  assert.equal(fmt(undefined), '—')
  assert.match(wat(), /^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
  const offset = Date.parse(wat() + 'Z') - Date.now()
  assert.ok(offset > 3540000 && offset <= 3600000, 'WAT is UTC+1')
})
test('reports respect month boundaries, leap years and Monday starts', () => {
  assert.deepEqual(previousPeriod('2024-03-19', true), { end: '2024-02-29', count: 29 })
  assert.deepEqual(previousPeriod('2026-12-31', true), { end: '2026-12-31', count: 31 })
  assert.deepEqual(previousPeriod('2026-03-01', true), { end: '2026-02-28', count: 28 })
  assert.deepEqual(previousPeriod('2027-01-01', false), { end: '2026-12-27', count: 7 })
  assert.deepEqual(previousPeriod('2027-01-03', false), { end: '2027-01-03', count: 7 })
  assert.deepEqual(previousPeriod('2027-01-04', false), { end: '2027-01-03', count: 7 })
})
test('sum precipitation, average temperatures, and suppress partial reports', () => {
  const days = rows({
    time: ['2026-12-16', '2026-12-17'],
    temperature_2m_mean: [18, 22],
    temperature_2m_max: [25, 23],
    temperature_2m_min: [10, 15],
    precipitation_sum: [0, 6.5],
  })
  assert.deepEqual(days[1], {
    time: '2026-12-17',
    temperature_2m_mean: 22,
    temperature_2m_max: 23,
    temperature_2m_min: 15,
    precipitation_sum: 6.5,
  })
  assert.deepEqual(summarise(days), { high: 25, low: 10, mean: 20, rain: 6.5 })
  days[0].precipitation_sum = null
  assert.equal(summarise(days), null)
  assert.equal(summarise([]), null)
})
test('weather codes follow the WMO table used by Open-Meteo', () => {
  const expect = {
    0: 'Sunny',
    1: 'Mostly sunny',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Foggy',
    48: 'Foggy',
    51: 'Drizzle',
    55: 'Drizzle',
    56: 'Freezing drizzle',
    57: 'Freezing drizzle',
    61: 'Light rain',
    63: 'Rain',
    65: 'Heavy rain',
    66: 'Freezing rain',
    67: 'Freezing rain',
    71: 'Snow',
    77: 'Snow',
    80: 'Rain showers',
    81: 'Rain showers',
    82: 'Heavy showers',
    85: 'Snow showers',
    86: 'Snow showers',
    95: 'Thunderstorms',
    96: 'Thunderstorms with hail',
    99: 'Thunderstorms with hail',
  }
  for (const [code, text] of Object.entries(expect)) assert.equal(condition(+code), text, code)
  assert.equal(condition(0, 0), 'Clear sky')
  assert.equal(condition(1, 0), 'Mostly clear')
  assert.equal(condition(null), 'Unavailable')
  assert.equal(condition(undefined), 'Unavailable')
})
test('compass bearings wrap around and tolerate missing values', () => {
  assert.equal(bearing(0), 'N')
  assert.equal(bearing(360), 'N')
  assert.equal(bearing(350), 'N')
  assert.equal(bearing(90), 'E')
  assert.equal(bearing(225), 'SW')
  assert.equal(bearing(-45), 'NW')
  assert.equal(bearing(-90), 'W')
  assert.equal(bearing(720 + 180), 'S')
  assert.equal(bearing(null), '—')
  assert.equal(bearing(NaN), '—')
})
test('UV labels use WHO bands', () => {
  assert.deepEqual(
    [0, 2.9, 3, 5, 6, 7, 8, 10, 11].map(uvLabel),
    ['Low', 'Low', 'Moderate', 'Moderate', 'High', 'High', 'Very high', 'Very high', 'Extreme'],
  )
})
test('storage falls back quietly without localStorage', () => {
  assert.equal(get('missing', 'fallback'), 'fallback')
  assert.equal(typeof save('x', 1), 'boolean')
})
test('saved places reorder and recent searches stay unique', () => {
  assert.deepEqual(shift(['a', 'b', 'c'], 0, 1), ['b', 'a', 'c'])
  assert.deepEqual(shift(['a', 'b', 'c'], 2, -1), ['a', 'c', 'b'])
  const list = ['a', 'b']
  assert.equal(shift(list, 0, -1), list)
  assert.equal(shift(list, 1, 1), list)
  const [a, b, c] = towns
  assert.deepEqual(remember([a, b], c, 2), [c, a])
  assert.deepEqual(remember([a, b], { ...b, name: 'Renamed' }), [{ ...b, name: 'Renamed' }, a])
})
test('shareable links round-trip and reject bad input', () => {
  const farm = { name: 'Test farm & co', lat: 9.2489, lon: 7.1234 }
  const link = linkFor('reports', farm)
  assert.equal(link, '#reports?lat=9.2489&lon=7.1234&name=Test+farm+%26+co')
  assert.deepEqual(parseLink(link), { page: 2, route: 'reports', place: farm })
  assert.equal(linkFor('map', point(9.2, 7.1)), '#map?lat=9.2&lon=7.1')
  assert.equal(linkFor('overview', point(9.2, 7.1, 'My location')), '#overview?lat=9.2&lon=7.1')
  assert.deepEqual(parseLink('#map?lat=9.2&lon=7.1').place, point(9.2, 7.1))
  assert.deepEqual(parseLink(''), { page: 0, route: 'overview', place: null })
  assert.deepEqual(parseLink('#saved'), { page: 3, route: 'saved', place: null })
  assert.equal(parseLink('#nowhere').page, 0)
  for (const bad of ['lat=1&lon=7', 'lat=9&lon=-7', 'lat=9e0&lon=7', 'lat=9', 'lat=&lon=7'])
    assert.equal(parseLink('#overview?' + bad).place, null, bad)
  assert.equal(parseLink('#overview?lat=9&lon=7&name=%0Aa%09b').place.name, 'a b')
  assert.equal(parseLink('#overview?lat=9&lon=7&name=' + 'x'.repeat(99)).place.name.length, 60)
})
test('theme follows the system unless chosen', () => {
  assert.equal(resolveTheme('System', true), 'dark')
  assert.equal(resolveTheme('System', false), 'light')
  assert.equal(resolveTheme('Light', true), 'light')
  assert.equal(resolveTheme('Dark', false), 'dark')
})
test('relative ages read naturally', () => {
  const now = Date.UTC(2026, 11, 17, 12)
  assert.equal(ago(now - 20000, now), 'just now')
  assert.equal(ago(now - 5 * 60000, now), '5 min ago')
  assert.equal(ago(now - 3 * 3600000, now), '3 h ago')
  assert.equal(ago(now - 3 * 86400000, now), '3 days ago')
  assert.equal(ago(undefined, now), '')
})
test('shared names drop invisible characters and keep whole characters', () => {
  assert.equal(cleanName('a‮b​ c\u0007\u0085'), 'ab c')
  assert.equal(cleanName(null), '')
  assert.equal(cleanName('😀'.repeat(70)), '😀'.repeat(60))
  assert.equal(parseLink('#map?lat=9&lon=7&name=%E2%80%AEevil').place.name, 'evil')
  assert.equal(parseLink('#map?lat=9&lon=7&name=Who?').place.name, 'Who?')
})
test('stored places need numeric coordinates', () => {
  assert.ok(!isPlace({ name: 'x', lat: '9', lon: '7' }))
  assert.ok(!isPlace({ name: 'x', lat: 9, lon: null }))
})
test('response cache evicts the oldest entries and survives a corrupt index', () => {
  // Room for two cached responses.
  const store = new Map()
  const responses = () => [...store.keys()].filter((k) => k.startsWith('sky:/')).length
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => {
      if (k.startsWith('sky:/') && responses() >= 2) throw Error('QuotaExceededError')
      store.set(k, v)
    },
    removeItem: (k) => store.delete(k),
  }
  try {
    save('recent', 7)
    cacheResponse('/a', { data: 1 })
    assert.deepEqual(get('recent'), ['/a'])
    cacheResponse('/b', { data: 2 })
    cacheResponse('/c', { data: 3 })
    assert.deepEqual(get('recent'), ['/c', '/b'])
    assert.equal(get('/a', null), null)
    cacheResponse('/d', { data: 4 }, 1)
    assert.deepEqual(get('recent'), ['/d'])
    assert.equal(get('/b', null), null)
  } finally {
    delete globalThis.localStorage
  }
})
test('rows and clock tolerate missing columns and wrong types', () => {
  assert.deepEqual(rows({ time: ['a', 'b'], x: null, y: [1] }), [
    { time: 'a', x: undefined, y: 1 },
    { time: 'b', x: undefined, y: undefined },
  ])
  assert.equal(clock(1766000000), '—')
  assert.equal(clock(undefined), '—')
})
test('the nearest town is found with its distance', () => {
  const n = nearest({ lat: 9.2489, lon: 7.1234 })
  assert.equal(n.name, 'Suleja')
  assert.ok(n.km >= 7 && n.km <= 12, n.km + ' km')
  assert.deepEqual(
    [nearest({ lat: 7.789, lon: 4.555 }).name, nearest(towns[1]).name, nearest(towns[1]).km],
    ['Osogbo', 'Lagos', 0],
  )
  assert.equal(nearText(n), 'Near Suleja')
  const far = nearest({ lat: 13, lon: 10.5 })
  assert.ok(far.km > 30, far.km + ' km')
  assert.equal(nearText(far), far.km + ' km from ' + far.name)
  assert.equal(nearest(null), null)
  assert.equal(nearest({ lat: '9', lon: 7 }), null)
  assert.ok(unnamed(point(9.2, 7.1)) && unnamed(point(9.2, 7.1, 'My location')))
  assert.ok(!unnamed(towns[0]) && !unnamed(point(9.2, 7.1, 'Farm')))
})
test('failed requests carry the status and say what went wrong', async () => {
  const real = globalThis.fetch
  const reply = (status, body, headers = {}) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status, headers }))
  try {
    globalThis.fetch = reply(429, { error: 'Too many requests. Please wait.' })
    const busy = await readJSON('/api/x').catch((e) => e)
    assert.equal(busy.status, 429)
    assert.equal(busy.message, 'Too many requests. Please wait.')
    assert.equal(errorText(busy), 'Too many requests. Wait a minute and try again.')
    globalThis.fetch = () => Promise.resolve(new Response('<html>', { status: 502 }))
    const down = await readJSON('/api/x').catch((e) => e)
    assert.deepEqual([down.status, down.message], [502, 'Data unavailable'])
    assert.match(errorText(down), /weather service is unavailable/)
    globalThis.fetch = reply(504, { error: 'The weather service took too long to answer. Please try again.' })
    assert.match(errorText(await readJSON('/api/x').catch((e) => e)), /took too long/)
    globalThis.fetch = reply(502, { error: 'The weather service is busy. Please try again in a minute.' })
    assert.match(errorText(await readJSON('/api/x').catch((e) => e)), /is busy/)
    globalThis.fetch = reply(400, { error: 'Enter coordinates in the Nigeria region.' })
    const rejected = await readFresh('/api/x').catch((e) => e)
    assert.equal(errorText(rejected), 'Enter coordinates in the Nigeria region.')
    globalThis.fetch = reply(200, { a: 1 }, { 'X-Data-Stale': '360' })
    assert.deepEqual(await readFresh('/api/x'), { data: { a: 1 }, age: 360 })
    globalThis.fetch = reply(200, { a: 1 })
    assert.deepEqual(await readFresh('/api/x'), { data: { a: 1 }, age: null })
    globalThis.fetch = reply(200, [], { 'X-Data-Stale': 'soon' })
    assert.equal((await readFresh('/api/x')).age, null)
    assert.equal((await readJSON('/api/x')).a, undefined)
  } finally {
    globalThis.fetch = real
  }
  assert.match(errorText(new TypeError('Failed to fetch')), /Could not reach NaijaSky/)
  assert.match(errorText(new TypeError('Failed to fetch'), false), /^You are offline/)
  assert.equal(errorText(Object.assign(Error(), { name: 'AbortError' })), '')
})
test('clearing saved weather keeps places and settings', () => {
  const store = new Map()
  globalThis.localStorage = {
    get length() {
      return store.size
    },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
  try {
    save('saved', [towns[0]])
    save('theme', 'Dark')
    cacheResponse('/api/weather?lat=9&lon=7', { data: 1, at: 1 })
    cacheResponse('/api/air?lat=9&lon=7', { data: 2, at: 1 })
    save('/api/nearby?lat=9&lon=7', { data: 3, at: 1 }) // stored but missing from the index
    assert.equal(clearResponses(), 3)
    assert.deepEqual([...store.keys()].sort(), ['sky:saved', 'sky:theme'])
    assert.equal(clearResponses(), 0)
  } finally {
    delete globalThis.localStorage
  }
})
