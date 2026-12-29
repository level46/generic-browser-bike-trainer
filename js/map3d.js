// 3D terrain map (MapLibre GL) with a chase camera that follows the rider.
// The library is big, so it is loaded only once a map is shown.
import { PREFIX } from './scope.js';
import { PAINT, GLYPHS, CREDIT, readLook, drawnLayers, drawnNames, inkLayer } from './comicmap.js';

// MapLibre GL 5.24.2, the unchanged files of the npm package, from our own site
const LIB = new URL('../vendor/', import.meta.url).href;
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
// Buildings: OpenStreetMap buildings from OpenFreeMap's free
// vector tiles (layer "building", with render_height), raised to their height on the terrain.
const BUILDINGS = 'https://tiles.openfreemap.org/planet';
const BUILDINGS_KEY = PREFIX + 'buildings';
export const buildingsOn = () => { try { return localStorage.getItem(BUILDINGS_KEY) !== 'off'; } catch { return true; } };

export const BASEMAPS = {
  topo: {
    label: 'Topo',
    tiles: () => ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    tileSize: 256, maxzoom: 17,
    attribution: `${OSM} · © <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
  },
  osm: {
    label: 'Streets',
    tiles: () => ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    tileSize: 256, maxzoom: 19,
    attribution: OSM,
  },
  satellite: {
    label: 'Satellite',
    needsKey: true,
    tiles: (key) => [`https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=${encodeURIComponent(key)}`],
    tileSize: 512, maxzoom: 20,
    attribution: `© <a href="https://www.maptiler.com/copyright/">MapTiler</a> ${OSM}`,
  },
};

let libPromise = null;
function loadLib() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  return (libPromise ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LIB + 'maplibre-gl.css';
    document.head.append(css);
    const s = document.createElement('script');
    s.src = LIB + 'maplibre-gl.js';
    s.onload = () => resolve(window.maplibregl);
    s.onerror = () => { libPromise = null; s.remove(); reject(new Error('Could not load the 3D map (are you offline?).')); };
    document.head.append(s);
  }));
}

function bearingBetween(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

export class Map3D extends EventTarget {
  ready = false;
  follow = false;
  /** Glide the rider toward new positions (live riding). Off for replays, which set exact positions. */
  smooth = true;
  /** Where on the route the ridden part begins (metres). */
  from = 0;
  #map = null;
  #ml = null;
  #route = null;
  #rider = null;
  #finish = null;
  #bearing = null;
  #zoom = 15.2;
  #pitch = 55;
  #coords = [];
  #ridden = { at: 0, dist: -1 };
  #userZooming = false;
  #pendingFit = false;

  /** mini: the little overview in the ride view – no controls, drawn only when the rider has moved. */
  constructor(el, { mini = false } = {}) {
    super();
    this.el = el;
    this.mini = mini;
    if (mini) { this.smooth = false; this.#zoom = 12.9; this.#pitch = 45; }
  }

  get map() { return this.#map; }

  /** 'real', 'manga' or 'comic' (comicmap.js). A drawn look brings its own map; the chosen basemap comes back with 'real'. */
  look = readLook();
  #base = ['topo', ''];
  setLook(look) {
    if (look === this.look) return;
    this.look = look;
    if (!this.ready) return;
    this.#map.setPixelRatio(this.#grain());
    this.setBasemap(...this.#base);
    if (this.buildings) { this.setBuildings(false, false); this.setBuildings(true, false); }
    this.#dressRoute();
  }

  // pixels of the picture to one of the page: a drawn look goes over every pixel twice, and its thick lines need no more
  #grain() { return Math.min(devicePixelRatio || 1, this.mini || this.look !== 'real' ? 1.5 : 4); }

  #sky() {
    // seen very flat, the land ends before the sky begins: the haze stands there, not the dark page
    this.el.style.background = PAINT[this.look]?.sky['horizon-color'] ?? '#dceaf6';
    try {
      this.#map.setSky({
        'sky-color': '#79b4e8', 'horizon-color': '#dceaf6', 'fog-color': '#e8eff6',
        'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.9, 'atmosphere-blend': 0.7,
        ...PAINT[this.look]?.sky,
      });
    } catch { /* older engine without sky support */ }
  }

  #undraw() {
    const map = this.#map;
    for (const l of map.getStyle().layers) if (l.id.startsWith('drawn-')) map.removeLayer(l.id);
    if (map.getLayer('drawn-ink')) map.removeLayer('drawn-ink'); // a custom layer is not in getStyle()
  }

  #vector() {
    if (!this.#map.getSource('buildings')) this.#map.addSource('buildings', { type: 'vector', url: BUILDINGS, attribution: CREDIT });
  }

  #draw() {
    const map = this.#map, top = ['buildings', 'route-casing'].find((id) => map.getLayer(id));
    this.#vector();
    if (!map.getSource('shade')) map.addSource('shade', { type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
    for (const l of drawnLayers(this.look, 'buildings', 'shade')) map.addLayer(l, top);
    map.addLayer(inkLayer(this.look));
    if (!this.mini) for (const l of drawnNames('buildings')) map.addLayer(l);
  }

  // the route's own colours; in a drawn look with an ink edge
  #dressRoute() {
    if (!this.#map.getLayer('route-casing')) return;
    this.#map.setPaintProperty('route-casing', 'line-color', this.look === 'real' ? '#ffffff' : '#17151a');
    this.#map.setPaintProperty('route-casing', 'line-opacity', this.look === 'real' ? 0.9 : 1);
  }

  async init({ basemap = 'topo', key = '', exaggeration = 1.4 } = {}) {
    const ml = (this.#ml = await loadLib());
    const map = (this.#map = new ml.Map({
      container: this.el,
      style: { version: 8, glyphs: GLYPHS, sources: {}, layers: [] },
      center: [10, 47], zoom: 4, pitch: 0, maxPitch: 85,
      attributionControl: this.mini ? false : { compact: true }, // mini: the caption below it
      interactive: !this.mini,
      pixelRatio: this.#grain(),
    }));
    await new Promise((resolve, reject) => {
      map.once('load', resolve);
      map.once('error', (e) => reject(e.error || new Error('Map failed to start')));
    });

    map.addSource('dem', {
      type: 'raster-dem', tiles: [DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15,
      attribution: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a>',
    });
    map.setTerrain({ source: 'dem', exaggeration });
    this.setBasemap(basemap, key);
    if (buildingsOn() && !this.mini) this.setBuildings(true, false);
    // Bottom-right: the ride HUD covers the top of the map.
    if (!this.mini) map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'bottom-right');

    // Panning or rotating hands the camera to the user. Zooming and tilting keep
    // follow mode and are remembered as the preferred chase-cam view.
    for (const ev of ['dragstart', 'rotatestart']) {
      map.on(ev, (e) => { if (e.originalEvent) this.setFollow(false); });
    }
    for (const kind of ['zoom', 'pitch']) {
      map.on(kind + 'start', (e) => { if (e.originalEvent) this.#userZooming = true; });
      map.on(kind + 'end', () => {
        if (!this.#userZooming) return;
        this.#userZooming = false;
        this.#zoom = map.getZoom();
        this.#pitch = map.getPitch();
        try { localStorage.setItem(PREFIX + 'chaseCam', JSON.stringify({ zoom: this.#zoom, pitch: this.#pitch })); } catch { /* ignore */ }
      });
    }
    if (!this.mini) try {
      const cam = JSON.parse(localStorage.getItem(PREFIX + 'chaseCam'));
      if (cam) { this.#zoom = cam.zoom; this.#pitch = cam.pitch; }
    } catch { /* ignore */ }

    map.on('idle', () => {
      // hills that loaded late have moved the ground under the markers, and MapLibre places those only when the map moves
      if (this.#coords.length) for (const m of [this.#rider, this.#finish]) m.setLngLat(m.getLngLat());
      this.#settle();
    });

    const rider = document.createElement('div');
    rider.className = 'rider-dot';
    this.#rider = new ml.Marker({ element: rider, ...(this.mini && { opacityWhenCovered: '1' }) });
    const flag = document.createElement('div');
    flag.className = 'finish-flag';
    flag.textContent = '🏁';
    this.#finish = new ml.Marker({ element: flag, anchor: 'bottom', ...(this.mini && { opacityWhenCovered: '1' }) });
    // MapLibre asks the graphics card after every picture whether a hill hides a marker, and waits for the answer until all
    // drawing is done, the ride view's too: up to a tenth of a second, several times a second. Here they always show.
    if (this.mini) for (const m of [this.#rider, this.#finish]) m._updateOpacity = () => {};

    new ResizeObserver(() => {
      map.resize();
      if ((this.#pendingFit || this.mini) && !this.follow && this.el.clientWidth) this.overview(false);
    }).observe(this.el);
    this.ready = true;
    if (this.#route) this.setRoute(this.#route);
  }

  get buildings() { return !!this.#map?.getLayer('buildings'); }

  /** Show or hide the 3D buildings (remembered on this device unless save is false). */
  setBuildings(on, save = true) {
    const map = this.#map;
    if (save) { try { localStorage.setItem(BUILDINGS_KEY, on ? 'on' : 'off'); } catch { /* ignore */ } }
    if (!map) return;
    if (!on) { if (map.getLayer('buildings')) map.removeLayer('buildings'); return; }
    if (map.getLayer('buildings')) return;
    this.#vector();
    const [low, mid, high] = PAINT[this.look]?.houses ?? ['#e4ddd0', '#cfc6b8', '#b8b3ad'];
    // under the route and the rider; from zoom 14, where single houses start to matter
    map.addLayer({
      id: 'buildings', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'building', minzoom: 14,
      paint: {
        'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], 0, low, 30, mid, 80, high],
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 14.6, this.look === 'real' ? 0.85 : 1],
      },
    }, ['route-casing', 'drawn-ink'].find((id) => map.getLayer(id)));
  }

  /** What the map shown now is made of, for a caption. */
  get credit() { return this.look === 'real' ? null : CREDIT; }

  setBasemap(id, key) {
    const map = this.#map;
    if (!map) return;
    let b = BASEMAPS[id];
    if (!b || (b.needsKey && !key)) b = BASEMAPS.topo;
    if (map.getLayer('base')) map.removeLayer('base');
    if (map.getSource('base')) map.removeSource('base');
    this.#base = [id, key];
    this.#undraw();
    this.#sky();
    this.#watchBasemap(null);
    if (this.look !== 'real') { this.#draw(); return; }
    map.addSource('base', { type: 'raster', tiles: b.tiles(key), tileSize: b.tileSize, maxzoom: b.maxzoom, attribution: b.attribution });
    map.addLayer({ id: 'base', type: 'raster', source: 'base' },
      map.getLayer('buildings') ? 'buildings' : map.getLayer('route-casing') ? 'route-casing' : undefined);
    this.#watchBasemap(b === BASEMAPS.topo ? 'topo' : null);
  }

  // OpenTopoMap is a volunteer server and sometimes down for hours. If none of
  // its tiles arrive, switch to Streets for now (the saved choice stays Topo).
  #baseWatch = null;
  #watchBasemap(id) {
    const map = this.#map;
    if (this.#baseWatch) { map.off('error', this.#baseWatch.onError); map.off('sourcedata', this.#baseWatch.onData); clearTimeout(this.#baseWatch.timer); }
    this.#baseWatch = null;
    if (id !== 'topo') return;
    const w = (this.#baseWatch = { fails: 0, timer: 0 });
    const give = () => {
      if (this.#baseWatch !== w) return;
      this.setBasemap('osm');
      this.dispatchEvent(new CustomEvent('basemapfallback', { detail: { from: 'topo', to: 'osm' } }));
    };
    w.onError = (e) => { if (e.sourceId === 'base' && ++w.fails >= 4) give(); };
    w.onData = (e) => { if (e.sourceId === 'base' && e.tile) this.#watchBasemap(null); }; // a tile arrived: it works
    map.on('error', w.onError);
    map.on('sourcedata', w.onData);
    w.timer = setTimeout(give, 12000); // nothing at all after 12 s (requests hanging)
  }

  setRoute(route) {
    this.#route = route;
    this.#bearing = null;
    this.#shownDist = null;
    this.#ridden = { at: 0, dist: -1 };
    const map = this.#map;
    if (!this.ready || !route) return;
    const coords = (this.#coords = []);
    for (let i = 0; i < route.lat.length; i++) coords.push([route.lon[i], route.lat[i]]);
    const data = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
    if (map.getSource('route')) {
      map.getSource('route').setData(data);
      this.#setRidden(0);
    } else {
      map.addSource('route', { type: 'geojson', data });
      map.addSource('ridden', { type: 'geojson', data: this.#riddenData(0) });
      map.addLayer({
        id: 'route-casing', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 16], 'line-opacity': 0.9 },
      }, map.getLayer('drawn-ink') ? 'drawn-ink' : undefined);
      map.addLayer({
        id: 'route-line', type: 'line', source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 10], 'line-color': '#1f8fff' },
      }, map.getLayer('drawn-ink') ? 'drawn-ink' : undefined);
      // The ridden part is its own line that ends exactly at the rider (a line-gradient
      // is drawn from a low-resolution texture and lagged tens of metres behind).
      map.addLayer({
        id: 'route-ridden', type: 'line', source: 'ridden',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 10], 'line-color': '#ff7a1a' },
      }, map.getLayer('drawn-ink') ? 'drawn-ink' : undefined);
    }
    this.#dressRoute();
    this.#finish.setLngLat(coords.at(-1)).addTo(map);
    this.#rider.setLngLat(coords[0]).addTo(map);
    this.overview(false);
  }

  /** Route points from the start up to `dist`, ending at the exact interpolated position. */
  #riddenData(dist) {
    const r = this.#route, x = r.x;
    let lo = 0, hi = x.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (x[m] <= dist) lo = m; else hi = m - 1; }
    const p = r.posAt(Math.max(0, Math.min(dist, r.total)));
    const f = Math.max(0, Math.min(this.from, dist));
    let k = 0;
    while (f > 0 && k < x.length && x[k] <= f) k++;
    const coords = this.#coords.slice(k, lo + 1);
    if (f > 0) { const q = r.posAt(f); coords.unshift([q.lon, q.lat]); }
    coords.push([p.lon, p.lat]);
    if (coords.length < 2) coords.push(coords[0]);
    return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } };
  }

  #setRidden(dist, t = performance.now()) {
    this.#map.getSource('ridden')?.setData(this.#riddenData(dist));
    this.#ridden = { at: t, dist };
  }

  /** Remove the map and free its WebGL context. */
  destroy() {
    cancelAnimationFrame(this.#raf);
    this.#raf = 0;
    this.ready = false;
    this.#map?.remove();
    this.#map = null;
  }

  overview(animate = true) {
    const r = this.#route;
    if (!this.ready || !r) return;
    this.setFollow(false);
    // A hidden map has no size to fit into; redo the fit once it becomes visible.
    this.#pendingFit = !this.el.clientWidth || !this.el.clientHeight;
    if (this.#pendingFit) return;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (let i = 0; i < r.lat.length; i++) {
      w = Math.min(w, r.lon[i]); e = Math.max(e, r.lon[i]);
      s = Math.min(s, r.lat[i]); n = Math.max(n, r.lat[i]);
    }
    const bounds = [[w, s], [e, n]];
    // Extra top padding keeps the route out from under the ride HUD.
    const hud = this.el.parentElement?.querySelector('.hud')?.offsetHeight || 0;
    const opts = { padding: this.mini ? { top: 24, bottom: 10, left: 14, right: 14 } : { top: hud + 30, bottom: 60, left: 40, right: 40 }, pitch: 50, bearing: 0 };
    if (this.mini) this.#map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); // following leaves its own behind
    // fitBounds with duration 0 leaves MapLibre's terrain elevation frozen, so jump instead.
    if (animate && !this.mini) this.#map.fitBounds(bounds, { ...opts, duration: 1200 });
    else this.#jump({ ...this.#map.cameraForBounds(bounds, opts), pitch: 50 });
  }

  // jumpTo with the height of the ground. By itself MapLibre 5 looks it up with the zoom as it is (12.9), which gives a wrong
  // one. It corrects that when it draws, but the markers are already placed by then: the rider floated far above the route.
  #jump(camera) {
    this.#map.jumpTo({ ...camera, elevation: this.#map.queryTerrainElevation(camera.center) ?? 0 });
  }

  setFollow(on) {
    if (this.follow === on) return;
    this.follow = on;
    if (on) { this.#bearing = null; this.update(this.#targetDist); }
    this.dispatchEvent(new Event('followchange'));
  }

  /** Set the rider's position (metres along the route); call whenever it changes. */
  update(dist) {
    this.#targetDist = dist;
    if (!this.#raf && this.ready && this.#route) {
      this.#lastFrame = 0; // first frame of a new loop: use a nominal time step
      this.#raf = requestAnimationFrame((t) => this.#frame(t));
    }
  }

  #targetDist = 0;
  #shownDist = null;
  #raf = 0;
  #lastFrame = 0;
  #turning = 0;
  #ground = null; // height of the ground at the rider when the camera was last placed

  // After a jump the hills there load late, and the camera was placed for the old height: place it again.
  #settle() {
    if (!this.follow || this.#raf || this.#shownDist == null || !this.#route) return;
    const p = this.#route.posAt(this.#shownDist);
    const h = this.#map.queryTerrainElevation([p.lon, p.lat]);
    if ((h != null && Math.abs(h - (this.#ground ?? 0)) > 3) || (this.mini && this.#turning > 3)) this.update(this.#targetDist);
  }

  // Runs every animation frame and glides the rider/camera toward the latest
  // position. jumpTo (not easeTo) lets MapLibre keep the camera above the terrain.
  #frame(t) {
    this.#raf = 0;
    const r = this.#route;
    if (!this.ready || !r || this.el.offsetParent === null) return;
    const map = this.#map;
    // rAF timestamps can be earlier than the moment the loop was started; a negative
    // step would push the camera away from its target (it ended up facing backwards).
    const dt = this.#lastFrame ? Math.min(0.5, Math.max(0, (t - this.#lastFrame) / 1000)) : 1 / 60;
    this.#lastFrame = t;

    const target = this.#targetDist;
    const jumped = this.#shownDist == null || Math.abs(target - this.#shownDist) > 300;
    if (!this.smooth || jumped) this.#shownDist = target;
    else this.#shownDist += (target - this.#shownDist) * Math.min(1, dt * 5);
    const dist = this.#shownDist;
    const p = r.posAt(dist);
    this.#rider.setLngLat([p.lon, p.lat]);

    const settledNow = Math.abs(target - dist) < 0.05;
    // Several updates a second keep the orange line glued to the dot; always draw the final position.
    if (Math.abs(dist - this.#ridden.dist) > 0.3 && (t - this.#ridden.at > 120 || settledNow)) this.#setRidden(dist, t);

    if (this.follow && !this.#userZooming) {
      // Look ~80 m ahead so the camera doesn't twitch on every GPS wiggle.
      const ahead = dist + 80 <= r.total ? r.posAt(dist + 80) : null;
      const want = ahead ? bearingBetween(p, ahead) : bearingBetween(r.posAt(Math.max(0, dist - 80)), p);
      const diff = (((want - (this.#bearing ?? want)) % 360) + 540) % 360 - 180;
      if (this.#bearing == null || jumped) this.#bearing = want;
      else this.#bearing += diff * (this.mini ? 0.25 : Math.min(1, dt * 1.5));
      this.#bearing = ((this.#bearing % 360) + 360) % 360;
      this.#turning = jumped ? 0 : Math.abs(diff);
      this.#ground = map.queryTerrainElevation([p.lon, p.lat]);
      this.#jump({
        center: [p.lon, p.lat],
        bearing: this.#bearing,
        pitch: this.#pitch,
        zoom: this.#zoom,
        // Push the rider below the HUD, into the lower part of the view.
        padding: { top: this.el.clientHeight * 0.4, bottom: 0, left: 0, right: 0 },
      });
    }

    // Keep running until the camera has turned to the direction of travel too.
    if (!settledNow || (this.follow && !this.mini && this.#turning > 0.2)) {
      this.#raf = requestAnimationFrame((t2) => this.#frame(t2));
    }
  }
}
