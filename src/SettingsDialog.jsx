import React, { useState } from 'react'
import { Check, Download, Trash2 } from 'lucide-react'
import { themes } from './data'
import { Modal, Tabs } from './shared'

export default function SettingsDialog(props) {
  const { close, theme, setTheme, unit, setUnit, auto, setAuto, install, clearWeather } = props
  const [cleared, setCleared] = useState(false)
  return (
    <Modal title="Settings" close={close}>
      <div className="settingGroup">
        <h3>Appearance</h3>
        <div className="setting between">
          Theme
          <Tabs value={theme} onChange={setTheme} options={themes} label="Theme" />
        </div>
      </div>
      <div className="settingGroup">
        <h3>Units</h3>
        <div className="setting between">
          Temperature
          <Tabs value={unit} onChange={setUnit} options={['°C', '°F']} label="Temperature unit" />
        </div>
      </div>
      <div className="settingGroup">
        <h3>Data</h3>
        <label className="setting between">
          Refresh every 15 minutes
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
        </label>
        <div className="setting between">
          <span>
            Offline weather
            <small role="status">
              {cleared
                ? 'Cleared. Fresh weather loads next.'
                : 'Kept for offline use. Places and settings stay'}
            </small>
          </span>
          <button
            className="secondary"
            onClick={() => {
              clearWeather()
              setCleared(true)
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
            Clear offline weather
          </button>
        </div>
        {install && (
          <div className="setting between">
            <span>
              Use without the browser
              <small>Opens from your home screen, works offline</small>
            </span>
            <button className="secondary" onClick={install}>
              <Download size={16} aria-hidden="true" />
              Install app
            </button>
          </div>
        )}
      </div>
      <p className="about">
        Free model estimates from <a href="https://open-meteo.com/en/docs">Open-Meteo</a>, place
        names from GeoNames. Everything stays in this browser.
        <span className="kbdHint"> Press <kbd>/</kbd> to search.</span>
      </p>
      <button className="primary wide" onClick={close}>
        <Check size={18} />
        Done
      </button>
    </Modal>
  )
}
