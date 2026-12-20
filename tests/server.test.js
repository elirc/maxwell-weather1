import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { createApp, nextMidnight, clientKey } from '../server.js'

// Starts the app on an ephemeral port with a fake upstream. Returns helpers and the call log.
async function start(options = {}, reply = () => ({ ok: true })) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push(new URL(url))
    const body = await reply(new URL(url), init)
    if (body instanceof Response) return body
    return Response.json(body)
  }
  const app = createApp({ fetch, rateLimit: 0, ...options })
  const server = await new Promise((done) => {
    const s = app.listen(0, '127.0.0.1', () => done(s))
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const get = async (path, headers) => {
    const res = await globalThis.fetch(base + path, { headers })
    const text = await res.text()
    let body = text
    try {
      body = JSON.parse(text)
    } catch {}
    return { status: res.status, headers: res.headers, body, text }
  }
  return { get, calls, server, base, close: () => new Promise((done) => server.close(done)) }
}
const quietly = async (fn) => {
  const error = console.error
  console.error = () => {}
  try {
    return await fn()
  } finally {
    console.error = error
  }
}

test('rejects invalid, out-of-region and mismatched coordinates', async () => {
  const { get, calls, close } = await start()
  try {
    const bad = [
      '/api/weather',
      '/api/weather?lat=9&lon=',
      '/api/weather?lat=abc&lon=7',
      '/api/weather?lat=-9&lon=7',
      '/api/weather?lat=9.1234567&lon=7',
      '/api/weather?lat=3.9&lon=7',
      '/api/weather?lat=14.6&lon=7',
      '/api/weather?lat=9&lon=1.9',
      '/api/weather?lat=9&lon=15.1',
      '/api/weather?lat=51.5&lon=0.1',
      '/api/weather?lat=9,10&lon=7,8',
      '/api/air?lat=9,10&lon=7,8',
      '/api/nearby?lat=9,10&lon=7',
      '/api/nearby?lat=' + Array(17).fill(9).join(',') + '&lon=' + Array(17).fill(7).join(','),
      '/api/history?lat=9&lat=10&lon=7',
      '/api/outlook?lat=9,&lon=7,8',
    ]
    for (const path of bad) {
      const res = await get(path)
      assert.equal(res.status, 400, path)
      assert.match(res.body.error, /Nigeria/)
    }
    assert.equal(calls.length, 0)
    const ok = await get('/api/weather?lat=4&lon=15')
    assert.equal(ok.status, 200)
    const edge = await get('/api/weather?lat=14.5&lon=2.000001')
    assert.equal(edge.status, 200)
  } finally {
    await close()
  }
})

test('each product requests the right upstream with fixed parameters', async () => {
  const { get, calls, close } = await start()
  try {
    const expect = {
      weather: [
        'api.open-meteo.com',
        '/v1/forecast',
        {
          forecast_days: '14',
          forecast_hours: '48',
          current: /,wind_gusts_10m$/,
          hourly: /,precipitation,wind_gusts_10m$/,
          daily: /,sunset,wind_gusts_10m_max$/,
        },
      ],
      nearby: [
        'api.open-meteo.com',
        '/v1/forecast',
        {
          current:
            'temperature_2m,weather_code,is_day,precipitation_probability,wind_speed_10m,' +
            'relative_humidity_2m',
        },
      ],
      history: [
        'api.open-meteo.com',
        '/v1/forecast',
        { past_days: '92', forecast_days: '0', daily: /,wind_speed_10m_max$/ },
      ],
      outlook: [
        'seasonal-api.open-meteo.com',
        '/v1/seasonal',
        {
          models: 'ecmwf_ec46_ensemble_mean',
          forecast_days: '30',
          daily: 'temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum',
        },
      ],
      air: [
        'air-quality-api.open-meteo.com',
        '/v1/air-quality',
        {
          current: 'us_aqi,pm2_5,pm10,dust,aerosol_optical_depth',
          hourly: 'us_aqi,pm2_5,dust',
          forecast_days: '3',
        },
      ],
    }
    for (const [product, [host, path, params]] of Object.entries(expect)) {
      const res = await get('/api/' + product + '?lat=9.0579&lon=7.4951')
      assert.equal(res.status, 200, product)
      assert.deepEqual(res.body, { ok: true })
      const url = calls.at(-1)
      assert.equal(url.protocol, 'https:')
      assert.equal(url.host, host, product)
      assert.equal(url.pathname, path, product)
      // Points are rounded to two decimals.
      assert.equal(url.searchParams.get('latitude'), '9.06')
      assert.equal(url.searchParams.get('longitude'), '7.5')
      assert.equal(url.searchParams.get('timezone'), 'Africa/Lagos')
      for (const [name, value] of Object.entries(params))
        if (value instanceof RegExp) assert.match(url.searchParams.get(name), value)
        else assert.equal(url.searchParams.get(name), value, product + ' ' + name)
    }
    const many = await get('/api/nearby?lat=9,10.5,4.8&lon=7,8.254,7.05')
    assert.equal(many.status, 200)
    assert.equal(calls.at(-1).searchParams.get('latitude'), '9,10.5,4.8')
    assert.equal(calls.at(-1).searchParams.get('longitude'), '7,8.25,7.05')
    assert.equal(calls.length, 6)
  } finally {
    await close()
  }
})

test('every upstream request goes to a public open-meteo.com host', async () => {
  const { get, calls, close } = await start()
  try {
    for (const product of ['weather', 'nearby', 'history', 'outlook', 'air'])
      assert.equal((await get('/api/' + product + '?lat=9&lon=7')).status, 200, product)
    assert.equal((await get('/api/search?q=Lagos')).status, 200)
    assert.equal(calls.length, 6)
    for (const url of calls) {
      assert.match(url.host, /^(api|seasonal-api|air-quality-api|geocoding-api)\.open-meteo\.com$/)
      assert.equal(url.protocol, 'https:')
    }
  } finally {
    await close()
  }
})

test('search keeps Nigerian results and maps fields', async () => {
  const results = [
    { name: 'Owo', admin1: 'Ondo', admin2: 'Owo', latitude: 7.19, longitude: 5.58 },
    { name: 'Owo', admin1: 'Ouémé', latitude: 6.5, longitude: 2.6, country_code: 'BJ' },
  ].map((r) => ({ country_code: 'NG', ...r }))
  const { get, calls, close } = await start({}, (url) =>
    url.searchParams.get('name') === 'nowhere' ? { generationtime_ms: 1 } : { results },
  )
  try {
    const res = await get('/api/search?q=%20Owo%20')
    assert.equal(res.status, 200)
    const owo = { name: 'Owo', state: 'Ondo', district: 'Owo', lat: 7.19, lon: 5.58 }
    assert.deepEqual(res.body, [owo])
    assert.equal(calls[0].host, 'geocoding-api.open-meteo.com')
    assert.equal(calls[0].searchParams.get('name'), 'owo')
    assert.equal(calls[0].searchParams.get('countryCode'), 'NG')
    assert.deepEqual((await get('/api/search?q=Nowhere')).body, [])
    for (const q of ['', 'a', '%20%20b%20', 'x'.repeat(91)])
      assert.equal((await get('/api/search?q=' + q)).status, 400, q)
    assert.equal(calls.length, 2)
    // Case and spacing variants share one upstream request and cache entry.
    for (const q of ['OWO', 'owo%20', '%09Owo'])
      assert.deepEqual((await get('/api/search?q=' + q)).body, [owo], q)
    assert.equal(calls.length, 2)
    await get('/api/search?q=Port%20%20%20Harcourt')
    assert.equal(calls.at(-1).searchParams.get('name'), 'port harcourt')
  } finally {
    await close()
  }
})

test('responses are cached, concurrent requests share one upstream call', async () => {
  let time = Date.UTC(2026, 5, 1, 10)
  let release
  const gate = new Promise((done) => (release = done))
  const { get, calls, close } = await start({ clock: () => time }, async () => {
    await gate
    return { n: calls.length }
  })
  try {
    const path = '/api/weather?lat=9&lon=7'
    const both = Promise.all([get(path), get(path), get(path)])
    await new Promise((done) => setTimeout(done, 50))
    release()
    const responses = await both
    assert.equal(calls.length, 1)
    for (const res of responses) assert.deepEqual(res.body, { n: 1 })
    const again = await get(path)
    assert.deepEqual(again.body, { n: 1 })
    assert.equal(again.headers.get('cache-control'), 'no-cache')
    assert.equal(calls.length, 1)
    // Other spellings of the same numbers, and points within 0.005° that round to it, share the
    // entry; a different point does not.
    for (const p of [
      'lat=9.0&lon=7',
      'lat=09&lon=7.000',
      'lat=9.00&lon=07.0',
      'lat=9.004&lon=6.996',
      'lat=8.9951&lon=7.0049',
    ])
      assert.deepEqual((await get('/api/weather?' + p)).body, { n: 1 }, p)
    assert.equal(calls.length, 1)
    await get('/api/weather?lat=9&lon=7.006')
    assert.equal(calls.at(-1).searchParams.get('longitude'), '7.01')
    await get('/api/weather?lat=9&lon=7.5')
    assert.equal(calls.length, 3)
    // Weather is kept for ten minutes.
    time += 9 * 60000
    assert.deepEqual((await get(path)).body, { n: 1 })
    time += 60000
    assert.deepEqual((await get(path)).body, { n: 4 })
    assert.equal(calls.length, 4)
  } finally {
    await close()
  }
})

test('cache entries expire at midnight in Nigeria', async () => {
  // 23:50 WAT is 22:50 UTC.
  assert.equal(nextMidnight(Date.UTC(2026, 11, 31, 22, 50)), Date.UTC(2026, 11, 31, 23))
  assert.equal(nextMidnight(Date.UTC(2026, 11, 31, 23)), Date.UTC(2027, 0, 1, 23))
  assert.equal(nextMidnight(Date.UTC(2026, 11, 31, 0, 30)), Date.UTC(2026, 11, 31, 23))
  let time = Date.UTC(2026, 11, 31, 22, 50)
  const { get, calls, close } = await start({ clock: () => time })
  try {
    // History is normally kept for three hours.
    await get('/api/history?lat=9&lon=7')
    time += 9 * 60000
    await get('/api/history?lat=9&lon=7')
    assert.equal(calls.length, 1)
    time += 60000
    await get('/api/history?lat=9&lon=7')
    assert.equal(calls.length, 2)
  } finally {
    await close()
  }
})

test('the cache evicts the least recently used entry', async () => {
  const { get, calls, close } = await start({ cacheSize: 2 })
  try {
    const a = '/api/weather?lat=9&lon=7'
    const b = '/api/weather?lat=9&lon=8'
    const c = '/api/weather?lat=9&lon=9'
    await get(a)
    await get(b)
    await get(a)
    await get(c)
    assert.equal(calls.length, 3)
    await get(a)
    assert.equal(calls.length, 3)
    await get(b)
    assert.equal(calls.length, 4)
  } finally {
    await close()
  }
})

test('upstream failures return 502 or 504 without leaking details and are not cached', async () => {
  let mode = 'status',
    time = 1_000_000
  const options = { timeout: 50, clock: () => time }
  const { get, calls, close } = await start(options, async (url, init) => {
    if (mode === 'status')
      return new Response('{"error":true,"reason":"bad ' + url + '"}', { status: 400 })
    if (mode === 'throw') throw new TypeError('fetch failed ' + url)
    if (mode === 'json') return new Response('<html>', { status: 200 })
    await new Promise((done, fail) => {
      const timer = setTimeout(done, 2000)
      init.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        fail(init.signal.reason)
      })
    })
    return { late: true }
  })
  const logged = []
  const error = console.error
  console.error = (...args) => logged.push(args.join(' '))
  try {
    const unavailable = 'Weather service unavailable. Please try again.'
    for (const [m, status, message] of [
      ['status', 502, unavailable],
      ['throw', 502, unavailable],
      ['json', 502, unavailable],
      ['slow', 504, /took too long/],
    ]) {
      mode = m
      // Past any cool-down left by the previous failure.
      time += 61000
      const res = await get('/api/weather?lat=9&lon=7')
      assert.equal(res.status, status, m)
      if (message instanceof RegExp) assert.match(res.body.error, message)
      else assert.equal(res.body.error, message)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('x-data-stale'), null)
      assert.ok(!/open-meteo|http/.test(res.text), res.text)
    }
    assert.equal(calls.length, 4)
    assert.ok(logged.length >= 4)
    for (const line of logged) assert.ok(!/open-meteo\.com|latitude/.test(line), line)
    mode = 'throw'
    assert.equal((await get('/api/search?q=Lagos')).status, 502)
  } finally {
    console.error = error
    await close()
  }
})

test('a failed refresh serves the old copy with its age until it is too old', async () => {
  let time = Date.UTC(2026, 5, 1, 8),
    fail = false,
    release
  const { get, calls, base, close } = await start({ clock: () => time }, async () => {
    if (fail === 'wait') await new Promise((done) => (release = done))
    if (fail) return new Response('{}', { status: 500 })
    return { n: calls.length }
  })
  try {
    const path = '/api/weather?lat=9&lon=7'
    assert.deepEqual((await get(path)).body, { n: 1 })
    // Expired after ten minutes; the upstream now fails.
    fail = true
    time += 30 * 60000
    const stale = await quietly(() => get(path))
    assert.equal(stale.status, 200)
    assert.deepEqual(stale.body, { n: 1 })
    assert.equal(stale.headers.get('x-data-stale'), '1800')
    assert.equal(stale.headers.get('cache-control'), 'no-store')
    // Concurrent callers waiting on one failing request all get the old copy.
    fail = 'wait'
    time += 61000
    const both = Promise.all([get(path), get(path)])
    // Wait until the upstream request is really in flight, however slow the machine is.
    release = null
    while (!release) await new Promise((done) => setTimeout(done, 10))
    await new Promise((done) => setTimeout(done, 50))
    release()
    for (const res of await quietly(() => both)) {
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('x-data-stale'), '1861')
    }
    assert.equal(calls.length, 3)
    // Recovery replaces the copy and drops the header.
    fail = false
    time += 61000
    const fresh = await get(path)
    assert.deepEqual(fresh.body, { n: 4 })
    assert.equal(fresh.headers.get('x-data-stale'), null)
    assert.equal(fresh.headers.get('cache-control'), 'no-cache')
    // Weather older than six hours is not used.
    fail = true
    time += 6 * 3600000 + 1000
    const old = await quietly(() => get(path))
    assert.equal(old.status, 502)
    assert.equal(old.headers.get('x-data-stale'), null)
    // History may be a day old.
    fail = false
    await get('/api/history?lat=9&lon=7')
    fail = true
    time += 23 * 3600000
    const history = await quietly(() => get('/api/history?lat=9&lon=7'))
    assert.equal(history.status, 200)
    assert.equal(history.headers.get('x-data-stale'), String(23 * 3600))
    // A browser revalidating its copy of the same data still learns that it is old: no 304.
    fail = false
    time += 3600000
    const etag = (await get(path)).headers.get('etag')
    fail = true
    time += 11 * 60000
    // fetch() adds Cache-Control: no-cache to conditional requests, which browsers do not.
    const revalidated = await quietly(
      () =>
        new Promise((done, failed) =>
          request(base + path, { headers: { 'If-None-Match': etag } }, (res) => {
            res.resume()
            done(res)
          }).on('error', failed).end(),
        ),
    )
    assert.equal(revalidated.statusCode, 200)
    assert.equal(revalidated.headers['x-data-stale'], String(11 * 60))
  } finally {
    await close()
  }
})

test('after a 429 or three failures in a row the upstream host rests for a minute', async () => {
  let time = 1_000_000,
    status = 429
  const { get, calls, close } = await start({ clock: () => time }, (url) =>
    status === 200 ? { ok: url.host } : new Response('{}', { status }),
  )
  try {
    await quietly(async () => {
      const busy = await get('/api/weather?lat=9&lon=7')
      assert.equal(busy.status, 502)
      assert.match(busy.body.error, /busy/)
      assert.equal(busy.headers.get('retry-after'), '60')
      assert.equal(calls.length, 1)
      // Other points on that host wait without an upstream call; other hosts are not affected.
      status = 200
      time += 30000
      const waiting = await get('/api/weather?lat=10&lon=8')
      assert.equal(waiting.status, 502)
      assert.equal(waiting.headers.get('retry-after'), '30')
      assert.equal(calls.length, 1)
      assert.equal((await get('/api/air?lat=9&lon=7')).status, 200)
      assert.equal(calls.length, 2)
      time += 30000
      assert.equal((await get('/api/weather?lat=10&lon=8')).status, 200)
      assert.equal(calls.length, 3)
      // Two failures in a row are retried; the third starts a rest.
      status = 503
      for (const lon of [9, 10, 11]) {
        const res = await get('/api/weather?lat=9&lon=' + lon)
        assert.equal(res.status, 502)
        assert.equal(res.headers.get('retry-after'), lon === 11 ? '60' : null)
      }
      assert.equal(calls.length, 6)
      status = 200
      assert.equal((await get('/api/weather?lat=9&lon=12')).status, 502)
      assert.equal(calls.length, 6)
      time += 60000
      assert.equal((await get('/api/weather?lat=9&lon=12')).status, 200)
      assert.equal(calls.length, 7)
      // A success resets the count, so one later failure is just retried.
      status = 503
      assert.equal((await get('/api/weather?lat=9&lon=13')).status, 502)
      status = 200
      assert.equal((await get('/api/weather?lat=9&lon=14')).status, 200)
      assert.equal(calls.length, 9)
      // A rejected request means the host is up, so it never starts a rest.
      status = 400
      for (const lon of [6, 6.5, 7.5, 8]) {
        const res = await get('/api/weather?lat=9&lon=' + lon)
        assert.equal(res.status, 502)
        assert.equal(res.headers.get('retry-after'), null)
      }
      assert.equal(calls.length, 13)
      status = 200
      assert.equal((await get('/api/weather?lat=9&lon=8.5')).status, 200)
    })
  } finally {
    await close()
  }
})

test('health reports upstream calls, errors and old copies served', async () => {
  let time = 1_000_000,
    fail = false
  const { get, close } = await start({ clock: () => time }, () =>
    fail ? new Response('{}', { status: 500 }) : { ok: true },
  )
  try {
    const before = await get('/api/health')
    assert.deepEqual(before.body.upstream, { calls: 0, errors: 0, stale: 0, lastError: null })
    assert.equal(typeof before.body.uptime, 'number')
    await get('/api/weather?lat=9&lon=7')
    fail = true
    time += 11 * 60000
    await quietly(() => get('/api/weather?lat=9&lon=7'))
    await quietly(() => get('/api/air?lat=9&lon=7'))
    const after = await get('/api/health')
    assert.deepEqual(after.body.upstream, { calls: 3, errors: 2, stale: 1, lastError: 'status 500' })
    assert.equal(after.body.cached, 1)
  } finally {
    await close()
  }
})

test('rate limit returns 429 with Retry-After, per address and window', async () => {
  let time = 1_000_000
  const { get, close } = await start({ rateLimit: 3, rateWindow: 60000, clock: () => time })
  try {
    for (let i = 0; i < 3; i++) assert.equal((await get('/api/weather?lat=9&lon=7')).status, 200)
    time += 20000
    const limited = await get('/api/weather?lat=9&lon=7')
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get('retry-after'), '40')
    assert.match(limited.body.error, /Too many/)
    assert.equal((await get('/api/search?q=Lagos')).status, 429)
    assert.equal((await get('/api/health')).status, 200)
    time += 40000
    assert.equal((await get('/api/weather?lat=9&lon=7')).status, 200)
  } finally {
    await close()
  }
})

test('rate limit keys: IPv4-mapped addresses and IPv6 /64 blocks', () => {
  assert.equal(clientKey('203.0.113.9'), '203.0.113.9')
  assert.equal(clientKey('::ffff:203.0.113.9'), '203.0.113.9')
  assert.equal(clientKey('2001:db8:a:b:1:2:3:4'), '2001:db8:a:b::/64')
  assert.equal(clientKey('2001:DB8:A:B::99'), '2001:db8:a:b::/64')
  assert.equal(clientKey('2001:0db8:000a:b::'), '2001:db8:a:b::/64')
  assert.equal(clientKey('2001:db8::1'), '2001:db8:0:0::/64')
  assert.equal(clientKey('::1'), '0:0:0:0::/64')
  assert.equal(clientKey('fe80::1%eth0'), 'fe80:0:0:0::/64')
  assert.equal(clientKey(undefined), '')
})

test('behind a trusted proxy, limits apply per forwarded address', async () => {
  const time = 1_000_000
  const { get, close } = await start({ rateLimit: 2, clock: () => time, proxy: 'loopback' })
  const as = (ip) => get('/api/weather?lat=9&lon=7', { 'x-forwarded-for': ip })
  try {
    assert.equal((await as('2001:db8:1:2::a')).status, 200)
    assert.equal((await as('2001:db8:1:2::b')).status, 200)
    assert.equal((await as('2001:db8:1:2:ffff::1')).status, 429)
    assert.equal((await as('2001:db8:1:3::a')).status, 200)
    assert.equal((await as('198.51.100.7')).status, 200)
    assert.equal((await as('::ffff:198.51.100.7')).status, 200)
    assert.equal((await as('198.51.100.7')).status, 429)
    assert.equal((await as('198.51.100.8')).status, 200)
  } finally {
    await close()
  }
})

test('forwarded requests without TRUST_PROXY share one limit and log one hint', async () => {
  const { get, close } = await start({ rateLimit: 1, proxy: '' })
  const warnings = []
  const warn = console.warn
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    const as = (ip) => get('/api/weather?lat=9&lon=7', { 'x-forwarded-for': ip })
    assert.equal((await as('198.51.100.7')).status, 200)
    assert.equal((await as('198.51.100.8')).status, 429)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /TRUST_PROXY/)
  } finally {
    console.warn = warn
    await close()
  }
})

test('health, unknown API paths and security headers', async () => {
  const { get, close } = await start()
  try {
    const health = await get('/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.body.ok, true)
    assert.equal(health.headers.get('cache-control'), 'no-store')
    for (const path of ['/api/nope', '/api/weather/extra', '/api', '/api/__proto__?lat=9&lon=7']) {
      const res = await get(path)
      assert.equal(res.status, 404, path)
      assert.deepEqual(res.body, { error: 'Not found' })
    }
    const h = health.headers
    assert.equal(h.get('x-content-type-options'), 'nosniff')
    assert.equal(h.get('x-frame-options'), 'DENY')
    assert.equal(h.get('referrer-policy'), 'strict-origin-when-cross-origin')
    assert.equal(h.get('x-powered-by'), null)
    const csp = h.get('content-security-policy')
    assert.match(csp, /default-src 'self'/)
    assert.match(csp, /script-src 'self';/)
    assert.match(csp, /img-src 'self' https: data: blob:/)
    assert.match(csp, /frame-ancestors 'none'/)
  } finally {
    await close()
  }
})

test('static files: hashed assets are immutable, the shell is revalidated', async () => {
  const dist = await mkdtemp(join(tmpdir(), 'naijasky-'))
  await mkdir(join(dist, 'assets'))
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>t</title>')
  await writeFile(join(dist, 'sw.js'), '//')
  await writeFile(join(dist, 'assets', 'index-abc.js'), 'export {}')
  const { get, close } = await start({ dist })
  try {
    const home = await get('/')
    assert.equal(home.status, 200)
    assert.equal(home.headers.get('cache-control'), 'no-cache')
    assert.ok(home.headers.get('content-security-policy'))
    assert.equal((await get('/sw.js')).headers.get('cache-control'), 'no-cache')
    const asset = await get('/assets/index-abc.js')
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
    assert.equal((await get('/missing.js')).status, 404)
  } finally {
    await close()
    await rm(dist, { recursive: true, force: true })
  }
})

test('unexpected errors are 500 without details', async () => {
  const { get, close } = await start({}, () => ({ results: 'not a list' }))
  try {
    const res = await quietly(() => get('/api/search?q=Lagos'))
    assert.equal(res.status, 500)
    assert.ok(!res.text.includes('filter'))
  } finally {
    await close()
  }
})

test('started directly, a port in use gives a short message and exit code 1', async () => {
  const { server, close } = await start()
  try {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: new URL('..', import.meta.url),
      env: { ...process.env, PORT: String(server.address().port), HOST: '127.0.0.1' },
    })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    const code = await new Promise((done) => child.on('exit', done))
    assert.equal(code, 1)
    assert.match(output, /Port \d+ is already in use/)
    assert.doesNotMatch(output, /running at|at Server|EADDRINUSE/)
  } finally {
    await close()
  }
})
