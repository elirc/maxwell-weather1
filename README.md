# NaijaSky

A mobile-friendly weather dashboard for Nigerian towns, villages and individual coordinates. It uses React, Vite, Node.js, Express, Leaflet and Open-Meteo. It is free to run: no API keys, user accounts or database are required.

## Start the application

Use Node.js 24 with npm (22.12 or later also works). From the extracted project directory on Windows, run

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Visit [http://127.0.0.1:4173](http://127.0.0.1:4173). Keep that terminal running. On macOS or Linux use `npm` in place of `npm.cmd`. For development use `npm.cmd run dev` on port 5173. Both server modes include the API. Opening index.html directly will not work.

## Find and follow a location

- On the first visit a welcome strip above the Overview offers Detect my location and Search for a place. It does not block the page; dismiss it with the cross. It does not return once you have chosen a place or dismissed it.
- Search for a name such as Owo. Check the state, district and coordinates if several places have the same name. Press `/` anywhere to jump to the search box, then use the arrow keys and Enter to pick a result.
- Enter a decimal latitude and longitude such as `9.2489, 7.1234`, tap the location control to use GPS, or click the map and confirm the point. The coordinate check uses a rectangle around Nigeria including some cross-border areas. Verify your point on the map. A point shown by its coordinates (or as My location) gets a hint with the closest town in the built-in list: "Near Suleja" within 30 km, otherwise "85 km from Kano". Saving My location names it the same way, for example "Near Osogbo"; rename it in Saved. If the device cannot give a position, the reason appears under the search box.
- With the search box empty, your last three searched places are listed first. Use Clear recent searches to remove them.
- Use the bookmark beside the name. In Saved you can rename a point to a meaningful name such as a farm or clinic and move places up or down. After removing a place, select Undo in the message that appears. Saved places also appear as a row of buttons under the name on Overview, Weather map and Reports, so you can switch between them with one tap; the row scrolls sideways when it is long.
- The share button beside the name copies a link to the current place and page (on phones it opens the share sheet). Opening the link shows the same place. Links to points outside the Nigeria region are ignored.
- Select a map marker or change the map layer to compare nearby places. The legend shows the colour scale and the range on screen, and the crosshair button recentres the map on the selected place. The markers cover selected towns. Click a point to load a forecast elsewhere.
- Select an hour or a day to inspect the details. The hourly chart switches between temperature, rain and wind; swipe it sideways (or use the arrow buttons) for earlier or later hours. The hour details have previous and next buttons. Weather details include sunrise, sunset and daylight. WAT is UTC+1.
- Settings has the theme (System, Light or Dark), Celsius or Fahrenheit, automatic refresh every 15 minutes and Clear offline weather (places and settings stay). When the browser offers it, Settings also shows Install app, which adds NaijaSky to the home screen or desktop. On screens up to 820 px wide the pages are in a tab bar at the bottom.
- When something fails, the message says what went wrong: no connection, too many requests, a place outside the region or the weather service being unavailable.

## Advisories and air quality

Weather advisories flag thunderstorms (with hail), heavy rain and flood risk, heat, strong wind, very high UV, fog or poor visibility, very dry air and cold nights for today and the next three days. Each advisory is one line with its severity, title and days; select it to read the details and a safety tip. The first one starts open. When a Warning is active, a line under the place name (for example "2 warnings · Flood risk") jumps to the list. They are derived from the same model forecasts with fixed thresholds, so they can miss local storms or warn when nothing happens. **They are not official warnings.** For warnings in Nigeria see the Nigerian Meteorological Agency, [NiMet](https://nimet.gov.ng).

The air quality card shows the US AQI with its category, PM2.5, PM10 and dust, a note when Saharan dust (harmattan haze) dominates, and the trend for the next 48 hours. These are regional model estimates, not readings from a monitor near you. If the air quality service fails, the rest of the page still works and the card offers Try again.

## Reports

Open Reports and select History or Forecast, then Weekly or Monthly. Reports are generated on demand. History uses completed days only (up to yesterday, WAT) and offers rolling periods of 7 or 30 days within the last 92 days. The arrows beside the end date step one period earlier or later. Select the last calendar week (Monday to Sunday) or month to match reporting boundaries. If you choose an end date outside the data, Use latest period returns to the newest one. The weekly forecast starts today. The monthly outlook covers 30 days, summarised in four weeks and two remaining days.

Each report has a chart of daily highs, lows and rain. Hover over a day, or tap or click it, to see its values; with the chart focused, the arrow keys move between days and Escape clears the selection. History reports compare the mean temperature, rain and rain days with the previous period of the same length, or the previous calendar week or month, when that period has complete data. The summary tiles show the change from that period. Copy summary copies a short text for WhatsApp or SMS, without coordinates.

CSV exports include the place, coordinates, period, data source, summary, comparison and breakdown. Files are named after the place, report and dates. They start with a byte order mark so Excel reads them as UTF-8, every cell is quoted, and text starting with `=`, `+`, `-` or `@` gets a leading apostrophe so a spreadsheet does not run it as a formula. Print / PDF opens the browser's print dialog, always in light colours. Choose Save as PDF and A4. Check whether sharing the precise coordinates is appropriate before forwarding a report.

## Data and limitations

[Open-Meteo weather data](https://open-meteo.com/en/docs) supplies current conditions, 48 hourly samples, 14 daily forecasts and past model estimates. The first hourly sample shows the current conditions. These are gridded estimates, and local observations can differ. This tool is independent of government agencies and is not an official warning service.

The [seasonal API](https://open-meteo.com/en/docs/seasonal-forecast-api) supplies the ECMWF EC46 ensemble mean. Its approximately 36 km grid describes regional trends. The outlook summarises average temperature, lowest daily minimum, highest daily maximum and accumulated precipitation. It is unsuitable for predicting the exact time or location of storms. Incomplete periods are flagged.

The [Open-Meteo Air Quality API](https://open-meteo.com/en/docs/air-quality-api) supplies air quality from the Copernicus Atmosphere Monitoring Service (CAMS) global model, a coarse grid of roughly 40 km.

Place search uses [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) with GeoNames. The map uses [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The landscape is a decorative illustration of Zuma Rock. [Image generation prompt](output/imagegen/prompt.md).

## Free data, no keys

NaijaSky uses only the free public Open-Meteo services and OpenStreetMap tiles. There is no API key, account or sign-up anywhere, in the app or on the server. To stay well within the free service, the server:

- caches every response for all visitors: weather for 10 minutes, nearby towns for 15 minutes, air quality for an hour, history for 3 hours, the outlook for 6 hours and place searches for a day (forecast data also refreshes at midnight WAT);
- rounds coordinates to 0.01° (about 1 km, finer than the forecast grid) before caching, so nearby points share one entry;
- leaves Open-Meteo alone for a minute after it answers "too many requests" or fails three times in a row;
- answers with the last good copy (up to 6 hours old, 24 hours for history, outlook and search) when Open-Meteo is unavailable. The page then says "Could not update. Showing weather from …" with the time of that copy, and the cards are marked as cached.

The free Open-Meteo API is meant for non-commercial use; read the [Open-Meteo terms](https://open-meteo.com/en/terms) before running a public site.

## Hosting and privacy

- Deploy to a Node host with a persistent HTTP process. Build using `npm ci && npm run build`, start using `npm start`, set `HOST=0.0.0.0` for a container and supply `PORT` if needed. Use HTTPS for GPS, sharing and offline support outside localhost. The Express server must serve both the built frontend and /api routes. `DIST_DIR` serves a build from another folder (default `dist`).
- Vercel: `vercel.json` and `api/index.js` run the same Express app as one serverless function for `/api/*`, while Vercel serves the built frontend. Each function instance has its own short-lived cache and rate-limit counters, and the Express security headers apply to API responses only.
- API routes: `/api/weather`, `/api/nearby`, `/api/history`, `/api/outlook`, `/api/air` and `/api/search`. Invalid coordinates return 400 and unknown routes 404, both as JSON. A response served from an expired copy because Open-Meteo failed carries the header `X-Data-Stale` (seconds since that copy was fetched) and `Cache-Control: no-store`; fresh responses have no such header. The weather response includes wind gusts where Open-Meteo provides them.
- `/api/health` returns `{ "ok": true, "uptime", "cached", "upstream": { "calls", "errors", "stale", "lastError" } }` for uptime checks: Open-Meteo requests made, how many failed, how many old copies were served and the last failure reason (or `null`). It is not rate limited.
- The server limits each client address (IPv6: each /64 block) to `RATE_LIMIT` API requests a minute (default 120; `0` turns it off) and answers 429 beyond that. Behind a reverse proxy or load balancer set `TRUST_PROXY` (for example `1`, the number of proxies) so the limit applies per visitor rather than to the proxy.
- Responses carry security headers and a Content-Security-Policy that allows scripts, styles, connections and fonts only from the site itself and images from any HTTPS host. A custom `VITE_TILE_URL` therefore needs an HTTPS tile server; for anything else edit the `csp` list in server.js.
- Review the [Open-Meteo terms](https://open-meteo.com/en/terms) and the OpenStreetMap [tile policy](https://operations.osmfoundation.org/policies/tiles/) before increasing traffic. OpenStreetMap is the default map; another compatible tile URL template can be set with `VITE_TILE_URL` at build time. Update the attribution if you change providers.
- Search text and selected coordinates go through the Node server to Open-Meteo. Map requests go to OpenStreetMap. The server uses a bounded in-memory response cache. Avoid logging precise coordinates. Saved names and locations, recent searches, theme and unit preferences and recent responses stay in the local browser profile. Clear site data to erase them. Share links contain the coordinates and the place name or nickname.
- The web app manifest has PNG icons (`/icon-192.png`, `/icon-512.png` and a maskable `/icon-maskable-512.png`) plus `/apple-touch-icon.png` (180 px) for iPhone and iPad home screens, so the app can be installed.
- Production includes a service worker for offline reopening after a successful first visit. Cached weather and air quality are labelled and can be out of date. New locations, updates, geocoding and the map require a connection. Offline availability depends on browser storage.

## Verification

Run `npm test` for the unit tests in `tests/`: coordinates, links, storage and units (`data.test.js`), dashboard helpers (`dashboard.test.js`), advisories and air quality (`insights.test.js`), report periods, comparison and CSV (`reports.test.js`) and the API server, its cache and old-copy fallback (`server.test.js`). `npm run check` runs the unit tests and then the production build.

With the production server running and Chrome installed, run `npm run test:browser` in a second terminal for an end-to-end test against live data. It uses isolated profiles with simulated GPS and checks every page: the first-run welcome, search, recent searches and keyboard use, saved places and the saved-place switcher, the nearest-town hint, deep links and sharing, hourly swipe, reports with period steppers, chart selection, CSV and copy summary, the map, both themes and printing, layouts from 1366 to 320 px wide, text contrast, basic accessibility, API errors, security headers, health and app icons, fabricated severe weather with collapsed advisories and the warning line, a failing air quality service with its Try again button, an old copy flagged by `X-Data-Stale`, a refused location request, and offline reopening. Console errors and CSP violations fail the test. It takes two to three minutes, writes screenshots and an A4 report to `checks/`, and makes about 90 API requests, at most about 70 in any one minute. That is under the default limit of 120, but running it twice in a row exceeds it, so start the test server with `RATE_LIMIT=300` (or `0`) to avoid 429 errors. To test a different server, set `TEST_URL` first.

Not tested automatically: real phones (share sheet, touch swipes, notch insets, the Install app prompt, which headless Chrome does not offer), Firefox and Safari, and Node 22.
