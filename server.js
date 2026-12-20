import express from 'express'
import compression from 'compression'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const daily =
  'temperature_2m_max,temperature_2m_min,temperature_2m_mean,precipitation_sum,wind_speed_10m_max'
const now =
  'temperature_2m,weather_code,is_day,precipitation_probability,wind_speed_10m,relative_humidity_2m'
const forecast = 'api.open-meteo.com/v1/forecast'
// Each product: upstream host and path, fixed query, cache minutes, hours an old copy may stand
// in when the upstream fails, most points per request. Long cache times keep the app well within
// the free Open-Meteo limits.
const products = {
  weather: [
    forecast,
    {
      current:
        now +
        ',apparent_temperature,wind_direction_10m,uv_index,visibility,pressure_msl,cloud_cover,' +
        'dew_point_2m,wind_gusts_10m',
      hourly: now + ',apparent_temperature,uv_index,precipitation,wind_gusts_10m',
      daily:
        daily +
        ',weather_code,precipitation_probability_max,uv_index_max,sunrise,sunset,wind_gusts_10m_max',
      forecast_days: 14,
      forecast_hours: 48,
    },
    10,
    6,
  ],
  nearby: [forecast, { current: now }, 15, 6, 16],
  history: [forecast, { daily, past_days: 92, forecast_days: 0 }, 180, 24],
  outlook: [
    'seasonal-api.open-meteo.com/v1/seasonal',
    {
      daily: daily.split(',').slice(0, 4).join(','),
      forecast_days: 30,
      models: 'ecmwf_ec46_ensemble_mean',
    },
    360,
    24,
  ],
  air: [
    'air-quality-api.open-meteo.com/v1/air-quality',
    {
      current: 'us_aqi,pm2_5,pm10,dust,aerosol_optical_depth',
      hourly: 'us_aqi,pm2_5,dust',
      forecast_days: 3,
    },
    60,
    6,
  ],
}
const coordinate = /^\d{1,2}(\.\d{1,6})?$/
const csp = [
  "default-src 'self'",
  "script-src 'self'",
  // React and Leaflet set style attributes; index.html has one too.
  "style-src 'self' 'unsafe-inline'",
  // Map tiles may come from any HTTPS provider configured with VITE_TILE_URL.
  "img-src 'self' https: data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

// message is 'timeout', 'busy' (rate limited or cooling down) or a short reason for the log.
class UpstreamError extends Error {}
const failures = {
  timeout: [504, 'The weather service took too long to answer. Please try again.'],
  busy: [502, 'The weather service is busy. Please try again in a minute.'],
}
// After a 429, or this many failures in a row, a host is left alone for a while.
const strikes = 3
const coolDown = 60000

// Times in Nigeria (UTC+1, no daylight saving). Forecast and history dates roll over at midnight.
export const nextMidnight = (time) => time + 86400000 - ((time + 3600000) % 86400000)

// Rate limit key for an address. IPv4-mapped IPv6 is plain IPv4, and IPv6 counts per /64, the
// block one household or server usually controls.
export function clientKey(ip = '') {
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) return ip.slice(7)
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.replace(/%.*$/, '').toLowerCase().split('::')
  const h = head ? head.split(':') : [],
    t = tail ? tail.split(':') : []
  const groups =
    tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return (
    groups
      .slice(0, 4)
      .map((g) => g.replace(/^0+(?=.)/, ''))
      .join(':') + '::/64'
  )
}

export function createApp({
  fetch = globalThis.fetch,
  rateLimit = Number(process.env.RATE_LIMIT ?? 120),
  rateWindow = 60000,
  timeout = 12000,
  cacheSize = 400,
  clock = Date.now,
  proxy = process.env.TRUST_PROXY,
  dist = process.env.DIST_DIR
    ? resolve(process.env.DIST_DIR)
    : fileURLToPath(new URL('./dist', import.meta.url)),
  frontend,
} = {}) {
  const app = express()
  const cache = new Map()
  const pending = new Map()
  const hits = new Map()
  let windowStart = 0,
    warned = !!proxy
  app.disable('x-powered-by')
  // Behind a reverse proxy set TRUST_PROXY (e.g. 1) so rate limits apply per visitor.
  if (proxy && proxy !== 'false')
    app.set('trust proxy', /^\d+$/.test(proxy) ? +proxy : proxy === 'true' || proxy)
  app.use(compression())
  app.use((req, res, next) => {
    res.set({
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=()',
    })
    // Vite's dev server injects inline scripts and uses a websocket.
    if (!frontend) res.set('Content-Security-Policy', csp)
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=15552000')
    next()
  })

  // Upstream state per host: failures in a row and the time until which it is left alone.
  const hosts = new Map()
  const upstream = { calls: 0, errors: 0, stale: 0, lastError: null }

  async function call(url) {
    const host = new URL(url).host
    const state = hosts.get(host) || { fails: 0, until: 0 }
    hosts.set(host, state)
    if (state.until > clock()) {
      throw Object.assign(new UpstreamError('busy'), { retry: state.until - clock() })
    }
    upstream.calls++
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeout) })
      if (response.status === 429) throw new UpstreamError('busy')
      if (!response.ok)
        throw Object.assign(new UpstreamError('status ' + response.status), {
          // A rejected request means the host is up, so it does not count towards a rest.
          rejected: response.status < 500,
        })
      const data = await response.json()
      state.fails = 0
      return data
    } catch (caught) {
      // Messages never include the URL, so logs and responses stay short and uniform.
      const err =
        caught instanceof UpstreamError
          ? caught
          : new UpstreamError(caught.name === 'TimeoutError' ? 'timeout' : 'request failed', {
              cause: caught.name,
            })
      upstream.errors++
      upstream.lastError = err.message
      if (err.rejected) throw err
      state.fails++
      if (err.message === 'busy' || state.fails >= strikes) {
        state.until = clock() + coolDown
        err.retry = coolDown
      }
      throw err
    }
  }

  // Responses are shared by all visitors. Expired entries stay until they are too old to stand
  // in for a failed request; least recently used entries (at the start of the Map) and those
  // past use there are removed first. Resolves to { data } or, from an old copy, { data, age }.
  async function request(id, url, minutes, hours) {
    const cached = cache.get(id)
    if (cached) {
      cache.delete(id)
      cache.set(id, cached)
      if (cached.expires > clock()) return { data: cached.data }
    }
    if (pending.has(id)) return pending.get(id)
    const task = (async () => {
      try {
        const data = await call(url)
        const time = clock()
        cache.delete(id)
        for (const [old, value] of cache)
          if (cache.size >= cacheSize || value.keep <= time) cache.delete(old)
          else break
        cache.set(id, {
          data,
          fetched: time,
          expires: Math.min(time + minutes * 60000, nextMidnight(time)),
          keep: time + hours * 3600000,
        })
        return { data }
      } catch (err) {
        const old = cache.get(id)
        if (!old || old.keep <= clock()) throw err
        return { data: old.data, age: Math.max(0, Math.round((clock() - old.fetched) / 1000)) }
      }
    })()
    pending.set(id, task)
    try {
      return await task
    } finally {
      pending.delete(id)
    }
  }
  // The UI keeps its own dated copy of responses and must see network failures when offline,
  // so browsers revalidate (ETag) rather than reuse API responses. An old copy carries its age
  // in seconds and is never stored or answered with a 304, which would hide its age when the
  // browser already holds the same data.
  const send = (res, { data, age }) => {
    if (age === undefined) return res.set('Cache-Control', 'no-cache').json(data)
    upstream.stale++
    delete res.req.headers['if-none-match']
    delete res.req.headers['if-modified-since']
    res.set({ 'Cache-Control': 'no-store', 'X-Data-Stale': String(age) }).json(data)
  }

  app.get('/api/health', (req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json({
      ok: true,
      uptime: Math.round(process.uptime()),
      cached: cache.size,
      upstream: { ...upstream },
    })
  })
  // A fixed window per client address. The table is emptied every window and capped in size.
  app.use('/api', (req, res, next) => {
    if (!(rateLimit > 0)) return next()
    const time = clock()
    if (time - windowStart >= rateWindow) {
      hits.clear()
      windowStart = time
    }
    if (!warned && req.headers['x-forwarded-for']) {
      warned = true
      console.warn(
        'Requests arrive through a proxy: set TRUST_PROXY so rate limits are per visitor.',
      )
    }
    const ip = clientKey(req.ip)
    const count = (hits.get(ip) || 0) + 1
    if (!hits.has(ip) && hits.size >= 10000) hits.delete(hits.keys().next().value)
    hits.set(ip, count)
    if (count <= rateLimit) return next()
    res.set('Retry-After', String(Math.max(1, Math.ceil((windowStart + rateWindow - time) / 1000))))
    res.status(429).json({ error: 'Too many requests. Please wait a minute and try again.' })
  })
  app.get('/api/search', async (req, res) => {
    // The geocoder ignores case, so variants of one name share a cache entry.
    const name = String(req.query.q ?? '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
    if (name.length < 2 || name.length > 90)
      return res.status(400).json({ error: 'Invalid place name' })
    const url =
      'https://geocoding-api.open-meteo.com/v1/search?' +
      new URLSearchParams({ name, countryCode: 'NG', count: 12 })
    const { data, age } = await request(url, url, 1440, 24)
    const { results = [] } = data
    send(res, {
      age,
      data: results
        .filter((r) => r.country_code === 'NG')
        .map(({ name, admin1, admin2, latitude, longitude }) => ({
          name,
          state: admin1,
          district: admin2,
          lat: latitude,
          lon: longitude,
        })),
    })
  })
  app.get('/api/:product', async (req, res, next) => {
    const product = req.params.product
    if (!Object.hasOwn(products, product)) return next()
    const [base, settings, minutes, hours, max = 1] = products[product]
    const coords = ['lat', 'lon'].map((key) => String(req.query[key] ?? '').split(','))
    if (
      coords[0].length !== coords[1].length ||
      coords[0].length > max ||
      coords.some((arr, i) =>
        arr.some((v) => !coordinate.test(v) || +v < (i ? 2 : 4) || +v > (i ? 15 : 14.5)),
      )
    ) {
      return res.status(400).json({ error: 'Enter coordinates in the Nigeria region.' })
    }
    // Points are rounded to 0.01° (about 1 km, finer than the forecast grid) and written
    // canonically (9.0 and 09 become 9), so nearby visitors share one cache entry.
    const round = (v) => String(Math.round(v * 100) / 100)
    const params = new URLSearchParams({
      latitude: coords[0].map(round).join(','),
      longitude: coords[1].map(round).join(','),
      timezone: 'Africa/Lagos',
      ...settings,
    })
    const url = 'https://' + base + '?' + params
    send(res, await request(url, url, minutes, hours))
  })
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }))
  app.use('/api', (err, req, res, next) => {
    const upstream = err instanceof UpstreamError
    console.error('API error on ' + req.path + ': ' + (upstream ? err.message : err.stack))
    res.set('Cache-Control', 'no-store')
    if (!upstream) return res.status(500).json({ error: 'Something went wrong. Please try again.' })
    const [status, error] = failures[err.message] || [
      502,
      'Weather service unavailable. Please try again.',
    ]
    if (err.retry) res.set('Retry-After', String(Math.max(1, Math.ceil(err.retry / 1000))))
    res.status(status).json({ error })
  })
  if (frontend) app.use(frontend)
  else
    app.use(
      express.static(dist, {
        setHeaders(res, path) {
          if (/[\\/]assets[\\/]/.test(path))
            res.set('Cache-Control', 'public, max-age=31536000, immutable')
          else if (/(index\.html|sw\.js)$/.test(path)) res.set('Cache-Control', 'no-cache')
        },
      }),
    )
  return app
}

// import.meta.main needs Node 24.2+ (or 22.18+); compare paths on older versions.
if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  const dev = process.argv.includes('--dev')
  let frontend
  if (dev) {
    // Named indirectly so serverless bundlers do not package the dev-only Vite dependency.
    const devServer = 'vite'
    const { createServer } = await import(devServer)
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' })
    frontend = vite.middlewares
  }
  const port = Number(process.env.PORT || (dev ? 5173 : 4173))
  // Express 5 passes listen errors (such as a port in use) to this callback.
  createApp({ frontend }).listen(port, process.env.HOST || '127.0.0.1', (err) => {
    if (!err) return console.log('NaijaSky running at http://localhost:' + port)
    console.error(
      err.code === 'EADDRINUSE'
        ? 'Port ' + port + ' is already in use. Stop the other server or set PORT to a free port.'
        : 'Could not start the server: ' + err.message,
    )
    process.exit(1)
  })
}
