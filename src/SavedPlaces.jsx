import React from 'react'
import {
  Bookmark,
  BookmarkPlus,
  Trash2,
  ArrowRight,
  Pencil,
  ChevronUp,
  ChevronDown,
  MapPin,
} from 'lucide-react'
import { keyOf, urlFor, condition, degree } from './data'
import { useResource, WeatherIcon } from './shared'

const chunk = 16 // most places per /api/nearby request

function SavedPlace({ p, reading, here, unit, choose, remove, edit, index, count, move }) {
  const { current: c, stale, error } = reading
  return (
    <article className={'card savedPlace' + (here ? ' isHere' : '')} data-key={keyOf(p)}>
      <div className="between">
        <h2>{p.name}</h2>
        <div className="actions">
          <button className="icon" title="Rename" aria-label={'Rename ' + p.name} onClick={edit}>
            <Pencil />
          </button>
          <button
            className="icon"
            title="Remove from saved"
            aria-label={'Remove ' + p.name + ' from saved'}
            onClick={remove}
          >
            <Trash2 />
          </button>
        </div>
      </div>
      <div className="between coords">
        <p>
          {p.lat.toFixed(4)}°N, {p.lon.toFixed(4)}°E
          {here && <em className="hereBadge">Showing now</em>}
        </p>
        {count > 1 && (
          <div className="actions">
            {[
              [-1, 'up', ChevronUp],
              [1, 'down', ChevronDown],
            ].map(([delta, dir, Icon]) => (
              <button
                key={dir}
                className="icon"
                data-move={keyOf(p) + dir}
                title={'Move ' + dir}
                aria-label={'Move ' + p.name + ' ' + dir}
                disabled={index + delta < 0 || index + delta >= count}
                onClick={() => move(delta)}
              >
                <Icon />
              </button>
            ))}
          </div>
        )}
      </div>
      <button className="between" onClick={() => choose(p)}>
        {c ? (
          <span>
            <WeatherIcon code={c.weather_code} day={c.is_day} />
            {degree(c.temperature_2m, unit, true)} · {condition(c.weather_code, c.is_day)}
            {stale ? ' (cached)' : ''}
          </span>
        ) : error ? (
          'Open location'
        ) : (
          'Loading…'
        )}
        <ArrowRight size={18} />
      </button>
    </article>
  )
}

// Up to 16 saved places share one request. The request lists them in a fixed (sorted) order, so
// reordering cards within a group reuses the same response.
function Group({ places, start, total, revision, here, actions, unit }) {
  const sorted = [...places].sort((a, b) => keyOf(a).localeCompare(keyOf(b)))
  const { data, stale, error } = useResource(urlFor('nearby', sorted), revision)
  const list = data === undefined ? [] : [data].flat()
  return places.map((p, i) => {
    const item = list[sorted.indexOf(p)]
    const reading = { current: item?.current, stale, error: error || (data && !item?.current) }
    return (
      <SavedPlace
        key={keyOf(p)}
        {...{ p, reading, unit }}
        here={keyOf(p) === here}
        index={start + i}
        count={total}
        choose={actions.choose}
        move={(delta) => actions.move(p, delta)}
        remove={() => actions.remove(p, true)}
        edit={() => actions.edit(p)}
      />
    )
  })
}

export default function SavedPlaces({ saved, place, unit, revision, actions }) {
  const here = keyOf(place)
  const isSaved = saved.some((p) => keyOf(p) === here)
  const groups = []
  for (let i = 0; i < saved.length; i += chunk) groups.push(saved.slice(i, i + chunk))
  if (!saved.length)
    return (
      <div className="savedGrid">
        <section className="empty card">
          <Bookmark size={36} />
          <h2>Keep your locations together</h2>
          <p>Save the places you check most and switch between them with one tap.</p>
          <div className="emptyActions">
            <button className="primary" onClick={actions.bookmark}>
              <BookmarkPlus size={18} aria-hidden="true" />
              Save {place.name}
            </button>
            <button className="secondary" onClick={() => actions.go(0)}>
              View {place.name}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    )
  return (
    <div className="savedGrid">
      {groups.map((places, g) => (
        <Group
          key={g}
          {...{ places, revision, here, actions, unit }}
          start={g * chunk}
          total={saved.length}
        />
      ))}
      {!isSaved && (
        <section className="card saveHere" aria-label="Current location">
          <MapPin aria-hidden="true" />
          <p>
            Showing <b>{place.name}</b>, which is not saved.
          </p>
          <button className="secondary" onClick={actions.bookmark}>
            <BookmarkPlus size={18} aria-hidden="true" />
            Save {place.name}
          </button>
        </section>
      )}
    </div>
  )
}
