# Generic Browser Bike Trainer

<img src="logo.svg" width="260" alt="Generic Browser Bike Trainer">

Controls a Bluetooth smart trainer from the browser: ride GPX courses with their real gradients, do ERG workouts, or just ride.
Plain JavaScript modules, three.js and MapLibre. No build step, no account, no server: courses, rides and settings stay in the browser.

**[About the app](https://level46.github.io/generic-browser-bike-trainer/)** · **[Ride](https://level46.github.io/generic-browser-bike-trainer/ride.html)**

## Start

```bash
npm start
```

Then open http://localhost:8040/ride.html for the app, or http://localhost:8040 for the page about it. This needs Python 3; `npm` only calls `python3 serve.py`. Any other web server will do as well, for example GitHub Pages. Browsers allow Bluetooth only on `localhost` and on pages with HTTPS.

No trainer at hand? The *demo trainer* pedals for you, on the sample course that is there from the start.

## Install

The app can be put on a phone or computer with its own icon and window, and then also starts offline. In Chrome and Edge, use the *Install* button on the page about the app or in *Settings*; it shows only while the browser offers to install and the app is not installed yet. On iPhone and iPad, *Share*, *Add to Home Screen* does it, but riding with a trainer still needs Bluefy.

## What there is

- **GPX courses**: the resistance follows the real gradient; *trainer difficulty* scales it. The start can be moved along the elevation profile.
- **ERG workouts**: the trainer holds the target power. Presets, a small text format (`3x(10m 90%, 4m 55%)`, percent of FTP or watts) and `.zwo` files.
- **Free ride** with a set gradient or power.
- **Three views**: *Ride*, a cyclist in a landscape made from real terrain, woods and houses; a 3D map; a flat map. Three looks: *Comic*, *Manga* and *Real*.
- **History** with power, heart rate, cadence and climbing; replay of a ride in 3D; TCX export for other training sites.
- **Backup**: *Settings*, *Save everything* writes courses, rides and settings to one file; *Load a backup* adds what is missing, also on another device.

## Devices

Web Bluetooth with the open FTMS profile, and heart rate straps. It works in Chrome and Edge on Android, Mac, Windows and ChromeOS. iPhone and iPad need the Bluefy browser. A trainer talks to one app at a time: close other training apps first.

The app changes the resistance of a real machine. Set *Max grade sent* to what your trainer and your legs can take, and check with your doctor if you are unsure about hard efforts. It comes without any warranty, see the licence.

## Your data

Rides are kept in this browser only. Clearing its data deletes them, so save a backup now and then. The backup holds your weight, FTP, heart rate and the places of your courses; treat the file accordingly.

There is no tracking. Maps are loaded from public services, which see the internet address of the device and which area it shows:

| Service | For | Terms |
|---|---|---|
| [OpenFreeMap](https://openfreemap.org) | woods, water, houses, drawn maps | free, no key |
| [OpenTopoMap](https://opentopomap.org) | map *Topo* | CC-BY-SA |
| [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/) | map *Streets* | tile usage policy: credit visible, no bulk download |
| [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) | heights | [sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| [MapTiler](https://www.maptiler.com) | map *Satellite* | only with your own key |

They give no guarantee. If you host a copy for many people, look at their terms or use your own map server (`js/map3d.js`, `js/rideland.js`).

## Files

| In `js/` | Task |
|---|---|
| `app.js` | the page: ride, controls, settings |
| `ble.js` | trainer, heart rate, demo trainer |
| `gpx.js`, `workout.js`, `tcx.js` | courses, workouts, export |
| `library.js`, `history.js`, `backup.js` | storage, history, backup file |
| `ride3d.js`, `rideland.js`, `cyclist.js`, `pace.js` | the ride view; the land is worked out in a web worker |
| `map3d.js`, `comicmap.js`, `replay.js` | maps and replay |

`index.html` is the page about the app, which opens first; its pictures are in `docs/marketing/img/`. The app itself is `ride.html`. `sw.js` keeps it for use offline; raise its version together with `APP_VERSION` in `js/app.js`. The `id` in `manifest.webmanifest` tells browsers which app this is, counted from the root of the address and not from this folder: if you host a copy under another name, put that name there, or two apps on one address count as the same. `tools/sample.py` made the sample course: an invented loop, no recorded ride. `tools/make_logo.py` draws the logo and the icons, `tools/make_font.py` the typeface; both are the ones of Generic Browser Racing Game.

`npm test` runs the tests (Node 26).

## Licence

MIT, see [LICENSE](LICENSE). In `vendor/`: three.js (MIT, [licence](vendor/LICENSE-three.txt)) and MapLibre GL JS (BSD 3-Clause, [licence](vendor/LICENSE-maplibre.txt)). Map data © OpenStreetMap contributors.

Not connected to any maker of trainers or training apps.
