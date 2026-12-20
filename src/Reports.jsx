import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Printer,
  Download,
  FileText,
  Thermometer,
  CloudRain,
  ArrowUp,
  ArrowDown,
  Copy,
  Check,
  TriangleAlert,
  TrendingUp,
  ChevronLeft,
  ChevronRight,
  Share2,
} from 'lucide-react'
import { Tabs, useResource, Status } from './shared'
import { urlFor, fmt, rows, wat } from './data'
import {
  stats,
  selectPeriod,
  compare,
  describeChange,
  tileChange,
  headline,
  peak,
  stepPeriod,
  periodLimits,
  chunk,
  tableRows,
  toCSV,
  csvRows,
  fileName,
  summaryText,
  convert,
  fixed,
  dateLabel,
  range,
  shortRange,
  ticks,
  today,
} from './reportData.js'
import './reports.css'

const ok = Number.isFinite
const deg = (v, unit) => (ok(v) ? fixed(v) + unit : '—')
const weekday = (d) => fmt(d, { weekday: 'short' })
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
// The share sheet only helps on phones and tablets; desktops keep Copy summary.
const canShare = () =>
  typeof navigator !== 'undefined' &&
  typeof navigator.share === 'function' &&
  !!window.matchMedia?.('(pointer: coarse)').matches

function download(name, text) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  a.download = name
  a.hidden = true
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
// Clipboard API needs a secure context; fall back to execCommand, then to manual copy.
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const focus = document.activeElement
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.append(area)
    area.select()
    let done = false
    try {
      done = document.execCommand('copy')
    } catch {}
    area.remove()
    focus?.focus?.()
    return done
  }
}

// Points of [values] grouped into runs without gaps, as SVG coordinates
function runs(values, y) {
  const out = []
  values.forEach((v, i) => {
    if (!ok(v)) return
    const prev = out.at(-1)
    const pt = [i + 0.5, y(v)]
    if (prev && prev.end === i - 1) {
      prev.points.push(pt)
      prev.end = i
    } else out.push({ start: i, end: i, points: [pt] })
  })
  return out
}
const line = (pts) => pts.map((p) => p.join(',')).join(' ')

// Hover shows a day's values; a tap or click pins it, and with the chart focused the arrow
// keys move the pinned day (announced through a live region) and Escape clears it.
function TrendChart({ days, unit, seasonal }) {
  const id = useId()
  const [pick, setPick] = useState(null)
  const n = days.length
  const high = days.map((d) => convert(d.temperature_2m_max, unit)),
    low = days.map((d) => convert(d.temperature_2m_min, unit)),
    rain = days.map((d) => d.precipitation_sum)
  const temps = [...high, ...low].filter(ok)
  if (!temps.length) return null
  const scale = ticks(Math.min(...temps), Math.max(...temps), 4)
  const [t0, t1] = [scale[0], scale.at(-1)]
  const y = (v) => 100 - ((v - t0) / (t1 - t0)) * 100
  const x = (i) => ((i + 0.5) / n) * 100 + '%'
  const hasRain = rain.some(ok)
  const wettest = Math.max(0, ...rain.filter(ok))
  // A 5 mm floor keeps drizzle from looking like a downpour
  const rainScale = ticks(0, Math.max(wettest, 5), 2)
  const rainTop = rainScale.at(-1)
  const highRuns = runs(high, y),
    lowRuns = runs(low, y)
  const band = highRuns
    .map((r) => {
      const lows = r.points.filter((_, k) => ok(low[r.start + k]))
      if (lows.length !== r.points.length) return null
      const under = lows.map(([x], k) => [x, y(low[r.start + k])]).reverse()
      return line([...r.points, ...under])
    })
    .filter(Boolean)
  const step = n <= 7 ? 1 : n <= 14 ? 2 : 7
  const rainyDays = rain.filter((r) => r >= 1).length
  const top = Math.max(...high.filter(ok)),
    bottom = Math.min(...low.filter(ok))
  const describe =
    'Daily high temperatures from ' +
    deg(Math.min(...high.filter(ok)), unit) +
    ' to ' +
    deg(top, unit) +
    ', lows from ' +
    deg(bottom, unit) +
    ' to ' +
    deg(Math.max(...low.filter(ok)), unit) +
    '. ' +
    (wettest > 0
      ? 'Rain on ' + rain.filter((r) => r > 0).length + ' days, at most ' + fixed(wettest) + ' mm.'
      : 'No measurable rain.') +
    (seasonal ? ' Weekly values are in the table below.' : ' Daily values are in the table below.')
  const dayText = (i) =>
    fmt(days[i].time, { weekday: 'short', day: 'numeric', month: 'short' }) +
    ': high ' +
    deg(high[i], unit) +
    ', low ' +
    deg(low[i], unit) +
    ', rain ' +
    (ok(rain[i]) ? fixed(rain[i]) + ' mm' : 'no data')
  function key(e) {
    const last = n - 1
    const next = {
      ArrowRight: pick == null ? 0 : Math.min(last, pick + 1),
      ArrowLeft: pick == null ? last : Math.max(0, pick - 1),
      Home: 0,
      End: last,
    }[e.key]
    if (next != null) {
      e.preventDefault()
      setPick(next)
    } else if (e.key === 'Escape' && pick != null) {
      e.preventDefault()
      setPick(null)
    }
  }
  // Extremes get a dot and a label; labels flip side near the plot edges so they stay inside
  const marks = [
    ['high', high.indexOf(top), top, y(top) < 14],
    ['low', low.indexOf(bottom), bottom, y(bottom) <= 86],
  ].filter(([, i]) => i >= 0) // a series with no values gets no mark
  const edge = (i) => (i === 0 ? ' first' : i === n - 1 ? ' last' : '')
  const yAxis = (values, pos) => (
    <div className="axis" aria-hidden="true">
      {values.map((v) => (
        <span key={v} style={{ top: pos(v) + '%' }}>
          {Math.round(v * 10) / 10}
        </span>
      ))}
    </div>
  )
  const grid = (values, pos) =>
    values.map((v) => (
      <line key={v} x1="0" x2={n} y1={pos(v)} y2={pos(v)} vectorEffect="non-scaling-stroke" />
    ))
  const rainY = (v) => 100 - (v / rainTop) * 100
  return (
    <figure
      className="reportChart"
      aria-labelledby={id + 't'}
      aria-describedby={id + 'd ' + id + 'k'}
      tabIndex={0}
      onKeyDown={key}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPick(null)
      }}
    >
      <figcaption id={id + 't'}>
        <span>Daily temperature ({unit})</span>
        <span className="key">
          <i className="swatch high" aria-hidden="true" />
          High
          <i className="swatch low" aria-hidden="true" />
          Low
        </span>
      </figcaption>
      <p className="srOnly" id={id + 'd'}>
        {describe}
      </p>
      <p className="srOnly" id={id + 'k'}>
        Use the left and right arrow keys to read each day.
      </p>
      <p className="srOnly" aria-live="polite">
        {pick != null && pick < n ? dayText(pick) : ''}
      </p>
      <div className={'chartArea' + (hasRain && wettest > 0 ? '' : ' dry')} aria-hidden="true">
        <div className="chartRow temps">
          {yAxis(scale, y)}
          <div className="plot">
            <svg viewBox={'0 0 ' + n + ' 100'} preserveAspectRatio="none">
              <g className="grid">{grid(scale, y)}</g>
              {band.map((pts, i) => (
                <polygon key={i} className="band" points={pts} />
              ))}
              {highRuns.map((r) => (
                <polyline
                  key={'h' + r.start}
                  className="high"
                  points={line(r.points)}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {lowRuns.map((r) => (
                <polyline
                  key={'l' + r.start}
                  className="low"
                  points={line(r.points)}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {pick != null && pick < n && <i className="guide" style={{ left: x(pick) }} />}
            {marks.map(([kind, i, v, below]) => (
              <React.Fragment key={kind}>
                <i className={'dot ' + kind} style={{ left: x(i), top: y(v) + '%' }} />
                <b
                  className={'peakLabel ' + kind + (below ? ' below' : ' above') + edge(i)}
                  style={{ left: x(i), top: y(v) + '%' }}
                >
                  {Math.round(v)}°
                </b>
              </React.Fragment>
            ))}
            {pick != null &&
              pick < n &&
              [
                ['high', high[pick]],
                ['low', low[pick]],
              ].map(
                ([kind, v]) =>
                  ok(v) && (
                    <i
                      key={kind}
                      className={'dot picked ' + kind}
                      style={{ left: x(pick), top: y(v) + '%' }}
                    />
                  ),
              )}
          </div>
        </div>
        <div className="chartLabel">
          <span>Daily rain (mm)</span>
          {!seasonal && rainyDays > 0 && (
            <span>
              {rainyDays} day{rainyDays === 1 ? '' : 's'} with 1 mm or more
            </span>
          )}
          {!(hasRain && wettest > 0) && (
            <span className="noRain">{hasRain ? 'No measurable rain' : 'No rain data'}</span>
          )}
        </div>
        {hasRain && wettest > 0 && (
          <div className="chartRow rain">
            {yAxis(rainScale, rainY)}
            <div className="plot">
              <svg viewBox={'0 0 ' + n + ' 100'} preserveAspectRatio="none">
                <g className="grid">{grid(rainScale, rainY)}</g>
              </svg>
              <div className="bars">
                {rain.map((r, i) => (
                  <span key={i}>
                    {ok(r) && r > 0 && (
                      <i style={{ height: Math.max(2, (r / rainTop) * 100) + '%' }} />
                    )}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
        <div className="chartRow">
          <div className="axis" />
          <div className="dates">
            {days.map((d, i) =>
              i % step ? null : (
                <span key={d.time} style={{ left: x(i) }}>
                  {n <= 7 ? (
                    <>
                      {weekday(d.time)}
                      <br />
                      {+d.time.slice(8)}
                    </>
                  ) : (
                    fmt(d.time)
                  )}
                </span>
              ),
            )}
          </div>
        </div>
        <div className={'hits' + (pick != null ? ' pinned' : '')}>
          {days.map((d, i) => (
            <div
              key={d.time}
              className={(i < n / 2 ? 'start' : 'end') + (i === pick ? ' on' : '')}
              onClick={() => setPick(i === pick ? null : i)}
            >
              <span className="tip">
                <b>{fmt(d.time, { weekday: 'short', day: 'numeric', month: 'short' })}</b>
                High {deg(high[i], unit)} · Low {deg(low[i], unit)}
                <br />
                Rain {ok(rain[i]) ? fixed(rain[i]) + ' mm' : '—'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </figure>
  )
}

export default function Reports({
  place,
  unit,
  weather,
  initial,
  revision,
  retry,
  stale,
  weatherError,
}) {
  const [type, setType] = useState(initial === 'outlook' ? 'Forecast' : 'History'),
    [period, setPeriod] = useState(initial ? 'Monthly' : 'Weekly'),
    [end, setEnd] = useState(''),
    [copied, setCopied] = useState(null),
    [saved, setSaved] = useState(''),
    [share] = useState(canShare)
  const manual = useRef(null),
    copyButton = useRef(null)
  const dateId = useId()
  const forecast = type === 'Forecast',
    monthly = period === 'Monthly',
    seasonal = forecast && monthly
  const result = useResource(
    !forecast ? urlFor('history', place) : seasonal ? urlFor('outlook', place) : null,
    revision,
  )
  const daily = forecast && !monthly ? weather?.daily : result.data?.daily
  const cached = forecast && !monthly ? stale : result.stale
  const all = useMemo(() => (daily ? rows(daily) : []), [daily])
  const now = today()
  const calendar = end === 'previous'
  const sel = daily
    ? selectPeriod(all, { forecast, monthly, calendar, end: calendar ? '' : end, day: now })
    : null
  const days = sel?.days || []
  const summary = days.length ? stats(days) : null
  const sections = seasonal ? chunk(days) : days.map((d) => [d])
  const table = tableRows(sections, unit)
  const gaps = (sel?.missing || 0) + (summary?.missing || 0)
  // Only compare complete periods; a partial total would read as "less rain"
  const comparison =
    !forecast && summary && sel.previous && !gaps ? compare(summary, sel.previous.stats) : null
  const change = describeChange(comparison, unit)
  const done = forecast ? [] : all.filter((d) => d.time < now)
  const rolling = monthly ? 30 : 7
  useEffect(() => {
    if (copied === true) {
      const id = setTimeout(() => setCopied(null), 2600)
      return () => clearTimeout(id)
    }
    if (copied) manual.current?.select()
  }, [copied])
  useEffect(() => {
    if (!saved) return
    const id = setTimeout(() => setSaved(''), 8000)
    return () => clearTimeout(id)
  }, [saved])

  const title = period + ' ' + (seasonal ? 'outlook' : forecast ? 'forecast' : 'weather report')
  const kind = (forecast ? (seasonal ? 'Outlook' : 'Forecast') : 'History') + ' ' + period
  const source = seasonal
    ? 'Open-Meteo · ECMWF EC46 ensemble mean'
    : 'Open-Meteo · ' + (forecast ? 'Weather forecast' : 'Historical model estimates')
  const note =
    sel?.calendar &&
    days.length &&
    (monthly ? fmt(days[0].time, { month: 'long', year: 'numeric' }) : 'Monday to Sunday')
  const previousName =
    sel?.previous &&
    (sel.calendar
      ? monthly
        ? fmt(sel.previous.start, { month: 'long' })
        : 'the previous week'
      : 'the previous ' + sel.count + ' days')
  const previousLabel =
    previousName && previousName + ' (' + range(sel.previous.start, sel.previous.end) + ')'
  const reset = () => {
    setCopied(null)
    setSaved('')
  }
  const changes = (fn) => (v) => {
    fn(v)
    setEnd('')
    reset()
  }
  const wettestRow = seasonal && peak(table, 'rain', 0)
  // Highlight extremes only where there is something to compare
  const hottest = table.length > 1 ? peak(table, 'high') : null,
    wettest = table.length > 1 ? peak(table, 'rain', 0) : null

  // History range controls: the date input and both steppers share these limits
  const latest = done.at(-1)?.time
  const limits = { min: done[Math.min(rolling, done.length) - 1]?.time, max: latest }
  const shown = sel?.end || (calendar ? '' : end) || latest
  const can = periodLimits(shown, limits)
  function move(direction) {
    const next = stepPeriod(shown, direction * rolling, limits)
    setEnd(next === latest ? '' : next)
    reset()
  }

  function exportCSV() {
    const name = fileName(place, kind, days[0].time, days.at(-1).time)
    download(
      name,
      toCSV(
        csvRows({
          place,
          title,
          kind,
          source,
          cached,
          unit,
          days,
          summary,
          rows: table,
          change,
          changeLabel: previousLabel,
          count: sel.count,
        }),
      ),
    )
    setSaved(name)
  }
  const shareText = () =>
    summaryText({
      place,
      heading: title,
      days,
      summary,
      unit,
      change,
      changeLabel: previousName,
      seasonal,
      count: sel.count,
    })
  async function copySummary() {
    setCopied((await copyText(shareText())) ? true : shareText())
  }
  function shareSummary() {
    navigator.share({ title: 'NaijaSky: ' + place.name, text: shareText() }).catch(() => {})
  }
  function print() {
    const old = document.title
    document.title = fileName(place, kind, days[0].time, days.at(-1).time).slice(0, -4)
    const restore = () => {
      document.title = old
      window.removeEventListener('afterprint', restore)
    }
    window.addEventListener('afterprint', restore)
    window.print()
  }

  let body
  if (!daily) {
    body = (
      <Status
        error={result.error || (forecast && !seasonal && weatherError)}
        retry={retry}
        message={result.message}
      />
    )
  } else if (sel.error) {
    body = (
      <div className="status" role="status">
        <TriangleAlert />
        {sel.error === 'range'
          ? 'Choose an end date between ' + dateLabel(sel.min) + ' and ' + dateLabel(sel.max) + '.'
          : forecast
            ? 'This saved forecast is out of date. Reconnect to load a new one.'
            : 'No completed days are available yet.'}
        <button
          className="secondary"
          onClick={sel.error === 'range' ? () => setEnd('') : retry}
        >
          {sel.error === 'range' ? 'Use latest period' : 'Try again'}
        </button>
      </div>
    )
  } else {
    const delta = tileChange(comparison, unit)
    const noun = monthly ? (forecast || sel.calendar ? 'month' : sel.count + ' days') : 'week'
    // A missing day could hide rain or the hottest day, so incomplete periods get no headline
    const lead =
      !gaps && headline(summary, comparison, { unit, noun, ahead: forecast, estimate: seasonal })
    const means = days.filter((d) => ok(d.temperature_2m_mean)).length
    const tiles = [
      [
        Thermometer,
        'Mean temperature',
        deg(convert(summary.mean, unit), unit),
        delta.mean || note || (means > 0 && 'Average of ' + plural(means, 'day')),
      ],
      [
        ArrowUp,
        'Highest temperature',
        deg(convert(summary.high, unit), unit),
        summary.highDay && (seasonal ? 'Around ' : 'On ') + fmt(summary.highDay),
      ],
      [
        ArrowDown,
        'Lowest temperature',
        deg(convert(summary.low, unit), unit),
        summary.lowDay && (seasonal ? 'Around ' : 'On ') + fmt(summary.lowDay),
      ],
      [
        CloudRain,
        'Total precipitation',
        ok(summary.rain) ? fixed(summary.rain) + ' mm' : '—',
        seasonal
          ? 'Ensemble mean'
          : plural(summary.rainDays, 'rain day') +
            (delta.rain ? ' · ' + delta.rain : ''),
      ],
    ]
    // Under 1 mm, naming a "wettest" day or week says more than the data does.
    const little = (v) => ok(v) && v < 1
    const wettestText = little(seasonal ? wettestRow?.rain : summary.wettest?.rain)
      ? forecast
        ? 'Little or no rain is expected.'
        : 'Little or no rain fell.'
      : seasonal
      ? wettestRow &&
        'The wettest week is ' +
          shortRange(wettestRow.start, wettestRow.end) +
          ' (' +
          fixed(wettestRow.rain) +
          ' mm).'
      : summary.wettest &&
        'The wettest day ' +
          (forecast ? 'is likely ' : 'was ') +
          fmt(summary.wettest.time, { weekday: 'long', day: 'numeric', month: 'short' }) +
          ' (' +
          fixed(summary.wettest.rain) +
          ' mm).'
    const caveat = seasonal
      ? 'Regional model averages for planning; rain and temperature in a village can differ.'
      : forecast
        ? 'Forecasts change, so check again closer to the day.'
        : 'These are model estimates; local station readings may differ.'
    body = (
      <>
        <div className="between reportTitle">
          <div>
            <h2>
              <FileText />
              {title}
            </h2>
            <p>
              {range(days[0].time, days.at(-1).time)} · {days.length} day
              {days.length === 1 ? '' : 's'} · WAT
            </p>
          </div>
          <div className="actions">
            <button className="secondary" onClick={exportCSV}>
              <Download />
              CSV
            </button>
            <button className="secondary" onClick={copySummary} ref={copyButton}>
              {copied === true ? <Check /> : <Copy />}
              {copied === true ? 'Copied' : 'Copy summary'}
            </button>
            {share && (
              <button className="secondary" onClick={shareSummary}>
                <Share2 />
                Share
              </button>
            )}
            <button className="primary" onClick={print}>
              <Printer />
              Print / PDF
            </button>
          </div>
        </div>
        <p className="srOnly" role="status">
          {copied === true ? 'Summary copied. Paste it into WhatsApp or a text message.' : ''}
        </p>
        <p className="exportNote" role="status">
          {saved ? (
            <>
              <Download size={15} aria-hidden="true" />
              <span>
                Downloading <b>{saved}</b>
              </span>
            </>
          ) : null}
        </p>
        {copied && copied !== true && (
          <div className="copyFallback">
            <label htmlFor="report-summary">
              Copying is not available in this browser. Select the text below and copy it.
            </label>
            <textarea id="report-summary" ref={manual} readOnly rows={7} value={copied} />
            <button
              className="secondary"
              onClick={() => {
                setCopied(null)
                copyButton.current?.focus()
              }}
            >
              Done
            </button>
          </div>
        )}
        {cached && (
          <p className="reportNotice">
            <TriangleAlert size={16} />
            Using cached data. Check the report dates before sharing.
          </p>
        )}
        {gaps > 0 && (
          <p className="reportNotice">
            <TriangleAlert size={16} />
            Incomplete data: {gaps} of {sel.count} days have missing values. Totals and extremes
            cover the available days only.
          </p>
        )}
        {lead && <p className="headline">{lead}</p>}
        <div className="reportStats">
          {tiles.map(([Icon, k, v, sub]) => (
            <div key={k}>
              <span>
                <Icon size={17} />
                {k}
              </span>
              <strong>{v}</strong>
              {sub && <small>{sub}</small>}
            </div>
          ))}
        </div>
        {change && (
          <p className="compare">
            <TrendingUp size={17} />
            <span>
              <b>Compared with {previousLabel}:</b> {change}.
            </span>
          </p>
        )}
        <p className="narrative">
          {wettestText && wettestText + ' '}
          <span className="caveat">{caveat}</span>
        </p>
        <TrendChart key={days[0].time + days.length} days={days} unit={unit} seasonal={seasonal} />
        <div className="tableWrap" role="region" tabIndex={0} aria-labelledby="report-caption">
          <table className={table.length > 14 ? 'long' : undefined}>
            <caption id="report-caption" className="srOnly">
              {title}, {range(days[0].time, days.at(-1).time)}.{' '}
              {seasonal ? 'Weekly summaries' : 'Daily values'} in {unit} and millimetres.
              {hottest && ' The highest temperature and the most rain are marked.'}
            </caption>
            <thead>
              <tr>
                <th scope="col">{seasonal ? 'Period' : 'Date'}</th>
                {['Mean ' + unit, 'Low ' + unit, 'High ' + unit, 'Rain (mm)'].map((h) => (
                  <th scope="col" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr
                  key={r.start}
                  className={r.missing ? 'missing' : undefined}
                  title={r.missing ? 'Some values are missing' : undefined}
                >
                  <th scope="row">
                    {seasonal ? (
                      <>
                        {shortRange(r.start, r.end)}
                        {r.days < 7 && (
                          <small>
                            {' '}
                            · {r.days} day{r.days === 1 ? '' : 's'}
                          </small>
                        )}
                      </>
                    ) : (
                      <>
                        <small>{weekday(r.start)} </small>
                        {fmt(r.start)}
                      </>
                    )}
                  </th>
                  <td>{fixed(r.mean)}</td>
                  <td>{fixed(r.low)}</td>
                  <Cell on={r === hottest} kind="hot" label="highest">
                    {fixed(r.high)}
                  </Cell>
                  <Cell on={r === wettest} kind="wet" label="most rain">
                    {fixed(r.rain)}
                  </Cell>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="source">
          {place.name} · {place.lat.toFixed(4)}°N, {place.lon.toFixed(4)}°E ·{' '}
          <a href="https://open-meteo.com/">{source}</a> · Generated {dateLabel(wat())} at{' '}
          {wat().slice(11)} WAT
        </p>
      </>
    )
  }

  return (
    <section className="reports card" aria-label="Weather reports">
      <div className="reportBar between">
        <div className="barGroup">
          <span className="barLabel" aria-hidden="true">
            Report type
          </span>
          <Tabs
            label="Report type"
            value={type}
            options={['History', 'Forecast']}
            onChange={changes(setType)}
          />
        </div>
        <div className="barGroup">
          <span className="barLabel" aria-hidden="true">
            Period
          </span>
          <Tabs
            label="Period"
            value={period}
            options={['Weekly', 'Monthly']}
            onChange={changes(setPeriod)}
          />
        </div>
        {forecast ? (
          <span>
            {cached
              ? 'Cached ' + rolling + '-day forecast'
              : seasonal
                ? days.length
                  ? '30 days from ' + fmt(days[0].time)
                  : '30-day outlook'
                : 'Next 7 days, including today'}
          </span>
        ) : (
          done.length > 0 && (
            <div className="barGroup dateRange">
              <label className="barLabel" htmlFor={dateId}>
                {calendar ? sel.count : rolling} days ending
              </label>
              <div className="rangeRow">
                <div className="stepper">
                  <button
                    className="icon step"
                    aria-label="Earlier period"
                    disabled={!can.earlier}
                    onClick={() => move(-1)}
                  >
                    <ChevronLeft />
                  </button>
                  <input
                    id={dateId}
                    type="date"
                    value={shown}
                    min={limits.min}
                    max={limits.max}
                    onChange={(e) => {
                      setEnd(e.target.value)
                      reset()
                    }}
                  />
                  <button
                    className="icon step"
                    aria-label="Later period"
                    disabled={!can.later}
                    onClick={() => move(1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <button
                  className="secondary previous"
                  aria-pressed={calendar}
                  onClick={() => {
                    setEnd(calendar ? '' : 'previous')
                    reset()
                  }}
                >
                  Last calendar {monthly ? 'month' : 'week'}
                </button>
              </div>
            </div>
          )
        )}
      </div>
      {body}
    </section>
  )
}

// A table cell that marks the report's extreme with weight, a tint and hidden text
function Cell({ on, kind, label, children }) {
  if (!on) return <td>{children}</td>
  return (
    <td className={'peak ' + kind} title={label[0].toUpperCase() + label.slice(1)}>
      {children}
      <span className="srOnly"> ({label})</span>
    </td>
  )
}
