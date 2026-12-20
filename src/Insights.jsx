import React, { useId, useState } from 'react'
import {
  TriangleAlert,
  Info,
  CloudLightning,
  CloudRain,
  ThermometerSun,
  ThermometerSnowflake,
  Wind,
  Sun,
  CloudFog,
  Droplets,
  ShieldCheck,
  Lightbulb,
  ChevronDown,
  CloudOff,
  LoaderCircle,
  Haze,
} from 'lucide-react'
import { useResource } from './shared'
import { urlFor, clock, fmt, wat } from './data'
import {
  advisories,
  periods,
  severityLabel,
  airSummary,
  aqiPosition,
  HORIZON,
  AQI_LABELS,
  AQI_EDGES,
} from './insightLogic'
import './insights.css'

const icons = {
  storm: CloudLightning,
  rain: CloudRain,
  heat: ThermometerSun,
  wind: Wind,
  uv: Sun,
  fog: CloudFog,
  dry: Droplets,
  cold: ThermometerSnowflake,
}

// Each advisory is one line (severity, title, when) that opens to its text and tip. The first
// starts open; the state starts over when the forecast is for another place.
export function Advisories({ weather, unit }) {
  const id = useId()
  const list = advisories(weather, unit)
  const where = weather?.latitude + ',' + weather?.longitude
  const [state, setState] = useState({ where, open: null })
  const open = (state.where === where && state.open) || { [list[0]?.id]: true }
  const toggle = (key) => setState({ where, open: { ...open, [key]: !open[key] } })
  // Old cached or incomplete data may have no dates left to check: say so, not "no advisories".
  const covered = list.length > 0 || periods(weather).length > 0
  return (
    <section className="card insight advisories" aria-labelledby={id}>
      <div className="between head">
        <h2 id={id}>
          <TriangleAlert />
          Weather advisories
        </h2>
        {list.length > 0 && <span className="insCount">{list.length} active</span>}
      </div>
      {list.length ? (
        <ul className="advList">
          {list.map((a) => {
            const Icon = icons[a.icon] || Info,
              shown = !!open[a.id],
              more = id + a.id
            return (
              <li key={a.id} className={'adv ' + a.severity + (shown ? ' open' : '')}>
                <div className="advHead">
                  <span className="advIcon" aria-hidden="true">
                    <Icon />
                  </span>
                  <span className="advSev" aria-hidden="true">
                    {severityLabel[a.severity]}
                  </span>
                  <h3>
                    <button
                      className="advToggle"
                      aria-expanded={shown}
                      aria-controls={more}
                      onClick={() => toggle(a.id)}
                    >
                      <span className="insSr">{severityLabel[a.severity]}: </span>
                      {a.title}
                    </button>
                  </h3>
                  <span className="advWhen">{a.when}</span>
                  <ChevronDown className="advChevron" aria-hidden="true" />
                </div>
                <div className="advMore" id={more}>
                  {shown && (
                    <>
                      <p>{a.text}</p>
                      <p className="advTip">
                        <Lightbulb aria-hidden="true" />
                        {a.tip}
                      </p>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      ) : covered ? (
        <div className="advCalm">
          <ShieldCheck aria-hidden="true" />
          <div>
            <b>No advisories</b>
            <p>Nothing significant is forecast for today and the next {HORIZON - 1} days.</p>
          </div>
        </div>
      ) : (
        <p className="insQuiet" role="status">
          <CloudOff aria-hidden="true" />
          Advisories are unavailable: this forecast has no data for today or later.
        </p>
      )}
      <p className="insNote">
        Model guidance, not official warnings. See{' '}
        <a href="https://nimet.gov.ng/" target="_blank" rel="noreferrer">
          NiMet
        </a>
        .
      </p>
    </section>
  )
}

function updated(t) {
  if (!t) return ''
  return (t.slice(0, 10) === wat().slice(0, 10) ? '' : fmt(t) + ', ') + clock(t) + ' WAT'
}
export function AirQuality({ place, revision }) {
  const id = useId()
  const [tries, retry] = useState(0)
  const { data, stale, error, loading } = useResource(
    place ? urlFor('air', place) : null,
    revision + '.' + tries,
  )
  const air = data ? airSummary(data) : null
  const level = air?.level
  let body
  if (air) {
    // The bars keep a line at AQI 100, where air stops being acceptable for sensitive groups.
    const max = Math.max(150, ...air.trend.map((x) => x.aqi ?? 0))
    const at = aqiPosition(air.aqi)
    const ticks = air.trend
      .map((x, i) => [x.time, i])
      .filter(([t, i]) => t.slice(11, 13) === '00' && i > 3 && i < air.trend.length - 4)
    body = (
      <>
        <div className="aqNow">
          <div className={'aqBadge' + (level ? ' aq' + level.index : '')}>
            <b>{level ? Math.round(air.aqi) : '—'}</b>
            <small>US AQI</small>
          </div>
          <div>
            <b className="aqLabel">{level ? level.label : 'AQI unavailable'}</b>
            {level && <p>{level.tip}</p>}
          </div>
        </div>
        {level && at != null && (
          <div className="aqScale">
            <div
              className="aqStrip"
              role="img"
              aria-label={
                'US AQI scale: ' +
                Math.round(air.aqi) +
                ' is band ' +
                (level.index + 1) +
                ' of 6, ' +
                level.label.toLowerCase()
              }
            >
              {AQI_LABELS.map((label, i) => (
                <i key={label} className={'aq' + i} />
              ))}
              <b style={{ left: 100 * at + '%' }} />
            </div>
            <div className="aqEdges" aria-hidden="true">
              {AQI_EDGES.slice(1, -1).map((v, i) => (
                <span key={v} style={{ left: (100 * (i + 1)) / 6 + '%' }}>
                  {v}
                </span>
              ))}
            </div>
          </div>
        )}
        <dl className="aqStats">
          {[
            ['PM2.5', air.pm2_5],
            ['PM10', air.pm10],
            ['Dust', air.dust],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>
                {Number.isFinite(v) ? Math.round(v) : '—'}
                {Number.isFinite(v) && <small> µg/m³</small>}
              </dd>
            </div>
          ))}
        </dl>
        {air.dusty && (
          <p className="aqDust">
            <Haze aria-hidden="true" />
            Mostly Saharan dust (harmattan haze). With asthma, cover your nose and mouth outdoors.
          </p>
        )}
        {air.summary && (
          <div className="aqTrend">
            <div className="aqBars" aria-hidden="true">
              <span className="aqRef" style={{ bottom: (100 * 100) / max + '%' }}>
                <small>100</small>
              </span>
              {air.trend.map((x) => (
                <i
                  key={x.time}
                  className={x.level ? 'aq' + x.level.index : undefined}
                  style={{ height: x.aqi == null ? 0 : Math.max(4, (100 * x.aqi) / max) + '%' }}
                />
              ))}
            </div>
            <div className="aqAxis" aria-hidden="true">
              <span>Now</span>
              {ticks.map(([t, i]) => (
                <span key={t} style={{ left: (100 * i) / air.trend.length + '%' }}>
                  {fmt(t, { weekday: 'short' })}
                </span>
              ))}
            </div>
            <p>{air.summary}</p>
          </div>
        )}
      </>
    )
  } else if (data || error) {
    body = (
      <>
        <p className="insQuiet" role="status">
          <CloudOff aria-hidden="true" />
          {data
            ? 'No air quality readings for this location.'
            : 'Air quality is unavailable right now.'}
        </p>
        {!data && (
          <button
            className="secondary insRetry"
            disabled={loading}
            onClick={() => retry((n) => n + 1)}
          >
            Try again
          </button>
        )}
      </>
    )
  } else {
    body = (
      <p className="insQuiet" role="status">
        <LoaderCircle className="spin" aria-hidden="true" />
        Loading air quality…
      </p>
    )
  }
  return (
    <section className="card insight air" aria-labelledby={id} aria-busy={loading && !data}>
      <div className="between head">
        <h2 id={id}>
          <Wind />
          Air quality
        </h2>
        {air && stale && <span className="insCount">Cached</span>}
      </div>
      {body}
      {air && (
        <p className="insNote">
          Model estimate (CAMS via Open-Meteo){air.time ? ' · ' + updated(air.time) : ''}
          {stale ? ' · cached' : ''}
        </p>
      )}
    </section>
  )
}
