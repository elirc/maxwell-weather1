import React, { useEffect, useId, useRef, useState } from 'react'
import {
  RefreshCw,
  Droplets,
  Wind,
  CloudRain,
  Sun,
  Clock3,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  ArrowUpRight,
  Sunrise,
  Sunset,
  Eye,
  Gauge,
  Cloud,
  Droplet,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CalendarRange,
  Hourglass,
  History,
} from 'lucide-react'
import { Tabs, Modal, WeatherIcon } from './shared'
import { round, degree, clock, fmt, uvLabel, condition, wat } from './data'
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
  dateOf,
  dayIndex,
  dayLabel,
  daylight,
  duration,
  sunState,
  arcPoint,
  compass,
  windWord,
  dewWord,
  cloudWord,
  pressureWord,
  visibilityWord,
  km,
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
  todayCode,
} from './dashboardData.js'
import './dashboard.css'

const num = Number.isFinite
// WAT clock that ticks each minute so "now", "Today" and the sun position stay current.
function useNow() {
  const [now, set] = useState(wat)
  useEffect(() => {
    const id = setInterval(() => set(wat()), 60000)
    return () => clearInterval(id)
  }, [])
  return now
}
const uvText = (v) => (num(v) ? Math.round(v) + ' · ' + uvLabel(Math.round(v)) : '—')

export function Current({ weather, unit, refresh, loading, cached }) {
  const now = useNow()
  const c = weather.current || {},
    d = weather.daily || {},
    t = dayIndex(d.time, now)
  const summary = glance(weather, unit, now)
  const updated = updatedText(c.time, now)
  const stats = [
    [Droplets, 'Humidity', round(c.relative_humidity_2m, '%')],
    [Wind, 'Wind speed', round(c.wind_speed_10m, ' km/h')],
    [CloudRain, 'Rain chance', round(c.precipitation_probability, '%')],
    [
      Sun,
      'UV index',
      num(c.uv_index) ? (
        <>
          {Math.round(c.uv_index)}
          <small>
            <em> · </em>
            {uvLabel(Math.round(c.uv_index))}
          </small>
        </>
      ) : (
        '—'
      ),
    ],
  ]
  return (
    <section
      className="current"
      aria-label={cached ? 'Saved weather' : 'Current weather'}
      data-sky={c.weather_code >= 51 ? 'wet' : c.is_day === 0 ? 'night' : undefined}
    >
      <div className="between currentTop">
        <h2>
          {cached ? (
            <span className="savedPill">
              <History size={13} />
              {updated ? 'Saved · ' + updated : 'Saved weather'}
            </span>
          ) : (
            <>
              <i />
              Current weather
            </>
          )}
        </h2>
        <button
          onClick={refresh}
          title="Refresh weather"
          aria-label={
            loading ? 'Updating weather' : 'Refresh weather' + (updated && ', updated ' + updated)
          }
          disabled={loading}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
          {loading ? 'Updating…' : updated && !cached ? 'Updated ' + updated : 'Refresh'}
        </button>
      </div>
      <div className="mainWeather">
        <div className="temp">
          <strong>{degree(c.temperature_2m, unit).replace('°', '')}</strong>
          <span>{unit}</span>
          <WeatherIcon code={c.weather_code} day={c.is_day} size={82} />
        </div>
        <div className="feels">
          <b>{condition(c.weather_code, c.is_day)}</b>
          <em />
          Feels like {degree(c.apparent_temperature, unit, true)}
        </div>
        <div className="extremes">
          <ArrowUp aria-label="High" />
          {degree(d.temperature_2m_max?.[t], unit)}
          <ArrowDown aria-label="Low" />
          {degree(d.temperature_2m_min?.[t], unit)}
        </div>
        {summary && <p className="glance">{summary}</p>}
      </div>
      <div className="stats">
        {stats.map(([Icon, label, val]) => (
          <div key={label}>
            <span>
              <Icon />
              {label}
            </span>
            <b>{val}</b>
          </div>
        ))}
      </div>
    </section>
  )
}

const fields = ['Temperature', 'Rain', 'Wind']
const suffix = { Temperature: '°', Rain: '%', Wind: '' }
const hint = { Temperature: '', Rain: ' · amount in mm', Wind: ' · km/h' }
export function Hourly({ weather, unit }) {
  const now = useNow(),
    id = useId()
  const [mode, change] = useState(fields[0]),
    [offset, move] = useState(0),
    [open, detail] = useState(null),
    [slide, setSlide] = useState(0)
  const plot = useRef(null),
    focusNext = useRef(null),
    start = useRef(null),
    swiped = useRef(false)
  const { list, live } = upcoming(weather, now)
  const { at, last, page: pageNo, count } = paging(offset, list.length)
  const page = list.slice(at, at + 8)
  const values = page.map((r) => metrics[mode](r, unit))
  const scale = chartScale(values, mode),
    ys = values.map((v) => plotY(v, scale))
  const rain = mode === 'Rain',
    wind = mode === 'Wind',
    nowShown = live && at === 0
  const gusty = wind && page.some((r) => num(r.wind_gusts_10m))
  // No chance and no amount on this page: one line says so instead of rows of zeros.
  const dry =
    rain && values.every((v) => v === 0) && page.every((r) => !(r.precipitation > 0))
  const newDay = (i) => i > 0 && dateOf(page[i].time) !== dateOf(page[i - 1].time)
  const selected = list.findIndex((r) => r.time === open),
    hour = list[selected]
  const step = (i) => list[i] && detail(list[i].time)
  const go = (to, dir) => {
    if (to === at) return
    setSlide(dir)
    move(to)
  }
  const page8 = (dir) => go(turn(at, dir, list.length), dir)
  const hours = () => plot.current?.querySelectorAll('.hour') || []
  // Focus moves to the requested hour once its page has rendered.
  useEffect(() => {
    if (focusNext.current == null) return
    hours()[focusNext.current]?.focus()
    focusNext.current = null
  }, [at])
  const arrow = (e, i) => {
    const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    const next = dir && hourStep(at, i, dir, list.length)
    if (!next) return
    e.preventDefault()
    if (next.at === at) hours()[next.index]?.focus()
    else {
      focusNext.current = next.index
      go(next.at, dir)
    }
  }
  // Sideways swipes (touch, pen or mouse drag) turn the page; vertical moves still scroll.
  const swipeHandlers = {
    onPointerDown: (e) => {
      swiped.current = false
      start.current = e.button > 0 ? null : [e.clientX, e.clientY]
    },
    onPointerUp: (e) => {
      const s = start.current
      start.current = null
      const dir = s ? swipe(e.clientX - s[0], e.clientY - s[1]) : 0
      if (!dir) return
      // A touch swipe fires no click, so only a click right after the swipe is swallowed.
      swiped.current = e.timeStamp
      page8(dir)
    },
    onPointerCancel: () => (start.current = null),
    onClickCapture: (e) => {
      const after = swiped.current !== false && e.timeStamp - swiped.current < 400
      swiped.current = false
      if (!after) return
      e.preventDefault()
      e.stopPropagation()
    },
  }
  return (
    <section className="card hourly">
      <div className="between head">
        <h2>
          <Clock3 />
          Hourly forecast
        </h2>
        <Tabs value={mode} onChange={change} options={fields} label="Hourly metric" />
      </div>
      <div className="between range">
        <span aria-live="polite">
          {nowShown && page.length === 8 ? 'Next 8 hours' : pageLabel(page[0], page.at(-1))}
          {dry ? ' · no rain expected' : hint[mode]}
          {gusty && ', gusts below'}
        </span>
        <div>
          {at > 0 && (
            <button
              className="nowBtn"
              onClick={() => {
                // The button goes away on the first page, so focus lands on the first hour.
                focusNext.current = 0
                go(0, -1)
              }}
            >
              Now
            </button>
          )}
          {count > 1 && (
            <small className="pageNo">
              {pageNo} of {count}
            </small>
          )}
          <button aria-label="Earlier hours" disabled={!at} onClick={() => page8(-1)}>
            <ChevronLeft />
          </button>
          <button aria-label="Later hours" disabled={at >= last} onClick={() => page8(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      {!page.length && <p className="hourEmpty">Hourly forecast unavailable.</p>}
      <p className="dashSr">{describe(page, values, mode, unit)}</p>
      {page.length > 0 && (
        <div
          className={'plot' + (rain ? ' rainPlot' : '') + (dry ? ' dry' : '')}
          ref={plot}
          style={{ '--slide': slide * 18 + 'px' }}
          {...swipeHandlers}
        >
          <svg
            key={at}
            className="graph"
            viewBox="0 0 800 150"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={id + 'fill'} x2="0" y2="1">
                <stop stopColor="var(--accent)" stopOpacity=".23" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {runs(page.map((r) => r.is_day === 0)).map(([start, n]) => (
              <rect
                className="nightBand"
                x={100 * start}
                width={100 * n}
                height="150"
                key={start}
              />
            ))}
            {[42, 84, 126].map((y) => (
              <path className="gridLine" d={'M0 ' + y + 'H800'} key={y} />
            ))}
            {page.map(
              (r, i) =>
                newDay(i) && (
                  <path className="midnight" d={'M' + 100 * i + ' 0V150'} key={'m' + r.time} />
                ),
            )}
            {!rain &&
              linePaths(ys).map((s) => (
                <g key={s.line}>
                  <path d={s.area} fill={'url(#' + id + 'fill)'} />
                  <path className="trend" d={s.line} />
                </g>
              ))}
          </svg>
          {page.map((r, i) => {
            const isNow = nowShown && !i
            return (
              <button
                className={'hour' + (isNow ? ' now' : '')}
                key={r.time}
                onClick={() => detail(r.time)}
                onKeyDown={(e) => arrow(e, i)}
                title={'Details · ' + clock(r.time)}
                aria-label={hourText(r, unit, isNow, now)}
              >
                <div>
                  {rain && ys[i] != null && (
                    <i className="bar" style={{ height: Math.max(2, 108 - ys[i]) }} />
                  )}
                  <span
                    className={ys[i] == null ? 'gap' : undefined}
                    style={{ top: ys[i] ?? 108 }}
                  >
                    {round(values[i], suffix[mode])}
                  </span>
                  {newDay(i) && <em className="dayMark">{fmt(r.time, { weekday: 'short' })}</em>}
                </div>
                <WeatherIcon code={r.weather_code} day={r.is_day} size={32} />
                <b>{isNow ? 'Now' : clock(r.time, true)}</b>
                {gusty ? (
                  <small className="gust">
                    <Wind size={13} />
                    {round(r.wind_gusts_10m)}
                  </small>
                ) : (
                  <small>
                    <Droplet size={13} fill="currentColor" />
                    {rain
                      ? mm(r.precipitation).replace(' mm', '')
                      : round(r.precipitation_probability, '%')}
                  </small>
                )}
              </button>
            )
          })}
        </div>
      )}
      {hour && (
        <Modal
          title={
            fmt(hour.time, { weekday: 'short', day: 'numeric', month: 'short' }) +
            ' · ' +
            clock(hour.time) +
            ' WAT'
          }
          close={() => detail(null)}
        >
          <div className="summary">
            <WeatherIcon code={hour.weather_code} day={hour.is_day} size={54} />
            {condition(hour.weather_code, hour.is_day)} · {degree(hour.temperature_2m, unit, true)}
          </div>
          <InfoList
            items={{
              'Feels like': degree(hour.apparent_temperature, unit, true),
              Humidity: round(hour.relative_humidity_2m, '%'),
              'Rain chance': round(hour.precipitation_probability, '%'),
              'Rain amount': mm(hour.precipitation),
              'Wind speed': round(hour.wind_speed_10m, ' km/h'),
              ...(num(hour.wind_gusts_10m) && { Gusts: round(hour.wind_gusts_10m, ' km/h') }),
              'UV index': uvText(hour.uv_index),
            }}
          />
          <div className="hourNav">
            <button
              className="secondary"
              disabled={!list[selected - 1]}
              aria-label={
                'Previous hour' +
                (list[selected - 1] ? ', ' + clock(list[selected - 1].time, true) : '')
              }
              onClick={() => step(selected - 1)}
            >
              <ChevronLeft size={16} />
              {list[selected - 1] ? clock(list[selected - 1].time, true) : 'Earlier'}
            </button>
            <button
              className="secondary"
              disabled={!list[selected + 1]}
              aria-label={
                'Next hour' +
                (list[selected + 1] ? ', ' + clock(list[selected + 1].time, true) : '')
              }
              onClick={() => step(selected + 1)}
            >
              {list[selected + 1] ? clock(list[selected + 1].time, true) : 'Later'}
              <ChevronRight size={16} />
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}
function InfoList({ items, id }) {
  return (
    <div className="info" id={id}>
      {Object.entries(items).map(([k, v]) => (
        <div className="between" key={k}>
          {k}
          <b>{v}</b>
        </div>
      ))}
    </div>
  )
}
// Low–high bar coloured by where it sits in the shared range (cool to warm).
function Track({ day, range, current }) {
  const span =
    range && trackSpan(day.temperature_2m_min, day.temperature_2m_max, range.min, range.max)
  const width = span && 100 - span.left - span.right,
    edges = span && span.left + span.right
  const dot =
    range && num(current)
      ? Math.min(100, Math.max(0, (100 * (current - range.min)) / (range.max - range.min || 1)))
      : null
  return (
    <div className="track">
      {span && (
        <i
          style={{
            left: span.left + '%',
            right: span.right + '%',
            backgroundSize: (width > 0 ? 10000 / width : 100) + '% 100%',
            backgroundPosition: (edges > 0 ? (100 * span.left) / edges : 0) + '% 0',
          }}
        />
      )}
      {dot != null && <i className="nowDot" style={{ left: dot + '%' }} />}
    </div>
  )
}
function DayRows({ days, unit, range, current, now, today }) {
  const [open, set] = useState(-1)
  const id = useId()
  const code = (d) => (d.time === dateOf(now) && num(today) ? today : d.weather_code)
  return days.map((d, i) => (
    <div className={'day' + (open === i ? ' open' : '')} key={d.time}>
      <button
        aria-expanded={open === i}
        aria-controls={id + i}
        aria-label={dayText({ ...d, weather_code: code(d) }, unit, now)}
        onClick={() => set(open === i ? -1 : i)}
      >
        <b>{dayLabel(d.time, now)}</b>
        <WeatherIcon code={code(d)} size={30} />
        <small>
          <Droplet size={13} fill="currentColor" />
          {round(d.precipitation_probability_max, '%')}
          {d.precipitation_sum >= 0.1 && <em className="rainMm">{mm(d.precipitation_sum)}</em>}
        </small>
        <span>{degree(d.temperature_2m_min, unit)}</span>
        <Track
          day={d}
          range={range}
          current={d.time === dateOf(now) ? current?.temperature_2m : null}
        />
        <strong>{degree(d.temperature_2m_max, unit)}</strong>
        <ChevronDown size={15} />
      </button>
      {open === i && (
        <InfoList
          id={id + i}
          items={{
            [fmt(d.time, { weekday: 'long', day: 'numeric', month: 'long' })]: condition(code(d)),
            'Low / high':
              degree(d.temperature_2m_min, unit) + ' / ' + degree(d.temperature_2m_max, unit),
            Rain:
              mm(d.precipitation_sum) +
              (num(d.precipitation_probability_max)
                ? ' · ' + Math.round(d.precipitation_probability_max) + '% chance'
                : ''),
            'Strongest wind': round(d.wind_speed_10m_max, ' km/h'),
            ...(num(d.wind_gusts_10m_max) && { Gusts: round(d.wind_gusts_10m_max, ' km/h') }),
            'Peak UV index': uvText(d.uv_index_max),
            'Sunrise / sunset': clock(d.sunrise) + ' / ' + clock(d.sunset),
            Daylight: daylight(d.sunrise, d.sunset),
          }}
        />
      )}
    </div>
  ))
}
export function Daily({ weather, unit, monthly }) {
  const now = useNow()
  const [show, toggle] = useState(false)
  const all = table(weather.daily)
  const days = all.slice(dayIndex(all.map((d) => d.time), now))
  const props = {
    unit,
    now,
    range: tempRange(days),
    current: weather.current,
    today: todayCode(weather, now, null),
  }
  const week = days.slice(0, 7),
    summary = weekSummary(week, unit, now)
  return (
    <section className="card daily">
      <div className="between head">
        <h2>
          <CalendarDays />
          7-day forecast
        </h2>
        <button className="link" onClick={() => toggle(true)}>
          14 days
          <ArrowUpRight size={16} />
        </button>
      </div>
      {summary && <p className="weekSum">{summary}</p>}
      {week.length ? (
        <DayRows days={week} {...props} />
      ) : (
        <p className="dayEmpty">Daily forecast unavailable.</p>
      )}
      {show && (
        <Modal title="14-day forecast" close={() => toggle(false)}>
          <DayRows days={days} {...props} />
          <button className="primary wide" onClick={monthly}>
            View monthly outlook
            <CalendarRange size={18} />
          </button>
        </Modal>
      )}
    </section>
  )
}

function SunPath({ rise, set, next, now }) {
  const sun = sunState(rise, set, now)
  const phase = sun?.phase,
    [x, y] = arcPoint(sun?.progress ?? 0)
  const status =
    phase === 'before'
      ? 'Sunrise in ' + duration(sun.left)
      : phase === 'day'
        ? 'Sunset in ' + duration(sun.left)
        : phase === 'after'
          ? next
            ? 'Sunrise tomorrow at ' + clock(next)
            : 'The sun has set'
          : 'Sunrise and sunset'
  return (
    <div className="sunPath">
      <svg viewBox="0 0 220 96" aria-hidden="true">
        <path className="horizon" d="M4 84H216" />
        <path className="arc" d="M16 84A94 66 0 0 1 204 84" />
        {phase === 'day' && <path className="arcDone" d={'M16 84A94 66 0 0 1 ' + x + ' ' + y} />}
        {phase && (
          <circle className={'sunDot' + (phase === 'day' ? '' : ' down')} cx={x} cy={y} r="7" />
        )}
      </svg>
      <div>
        <p>{status}</p>
        <div className="sunTimes">
          {[
            [Sunrise, 'Sunrise', clock(rise)],
            [Sunset, 'Sunset', clock(set)],
            [Hourglass, 'Daylight', daylight(rise, set)],
          ].map(([Icon, k, v]) => (
            <div key={k}>
              <span>
                <Icon size={15} />
                {k}
              </span>
              <b>{v}</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
// Compass ring with an arrow pointing where the wind blows to.
function WindArrow({ deg }) {
  return (
    <svg
      className="windArrow"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" strokeOpacity=".35" />
      <g
        transform={'rotate(' + (deg + 180) + ' 12 12)'}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12 18V6M8 10l4-4 4 4" />
      </g>
    </svg>
  )
}
export function Details({ weather, unit, monthly }) {
  const now = useNow()
  const d = weather.daily || {},
    c = weather.current || {},
    i = dayIndex(d.time, now)
  const dir = compass(c.wind_direction_10m),
    chance = d.precipitation_probability_max?.[i]
  const uv = d.uv_index_max?.[i],
    top = d.wind_speed_10m_max?.[i],
    topGust = d.wind_gusts_10m_max?.[i]
  const gusts = (v, word) => (num(v) ? word + ' ' + round(v, ' km/h') : '')
  const tiles = [
    [
      dir ? <WindArrow deg={c.wind_direction_10m} /> : <Wind />,
      'Wind',
      round(c.wind_speed_10m, ' km/h'),
      [
        [windWord(c.wind_speed_10m), dir && 'from the ' + dir.name].filter(Boolean).join(', '),
        gusts(c.wind_gusts_10m, 'Gusts'),
      ],
      dir && 'Wind from the ' + dir.name + ' (' + round(c.wind_direction_10m, '°') + ')',
    ],
    [
      <CloudRain />,
      'Rain today',
      mm(d.precipitation_sum?.[i]),
      num(chance) ? Math.round(chance) + '% chance' : '',
    ],
    [<Eye />, 'Visibility', km(c.visibility), visibilityWord(c.visibility, c.relative_humidity_2m)],
    [<Gauge />, 'Pressure', round(c.pressure_msl, ' hPa'), pressureWord(c.pressure_msl)],
    [<Cloud />, 'Cloud cover', round(c.cloud_cover, '%'), cloudWord(c.cloud_cover)],
    [<Droplet />, 'Dew point', degree(c.dew_point_2m, unit, true), dewWord(c.dew_point_2m)],
    [<Sun />, 'Peak UV', round(uv), num(uv) ? uvLabel(Math.round(uv)) : ''],
    [
      <Wind />,
      'Strongest wind',
      round(top, ' km/h'),
      gusts(topGust, 'Gusts to') || windWord(top),
    ],
  ]
  return (
    <section className="card details">
      <div className="between head">
        <h2>
          <Sun />
          Weather details
        </h2>
        <button className="link" onClick={monthly}>
          Monthly outlook <ArrowUpRight size={16} />
        </button>
      </div>
      <SunPath rise={d.sunrise?.[i]} set={d.sunset?.[i]} next={d.sunrise?.[i + 1]} now={now} />
      <div className="detailGrid">
        {tiles.map(([icon, k, v, note, title]) => (
          <div key={k} title={title || undefined}>
            {icon}
            <span>{k}</span>
            <b>{v}</b>
            {[note]
              .flat()
              .filter(Boolean)
              .map((line) => (
                <small key={line}>{line}</small>
              ))}
          </div>
        ))}
      </div>
    </section>
  )
}
