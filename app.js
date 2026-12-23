'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const say = t => { $('msg').textContent = t; };
// Texto escapado con los enlaces https:// convertidos en enlaces pulsables
const linkify = t => {
  const links = [];
  const marked = String(t ?? '').replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<]+)/g, (m, txt, u1, u2) => { links.push([txt, u1 || u2]); return '\u0000' + (links.length - 1) + '\u0000'; });
  return esc(marked).replace(/\u0000(\d+)\u0000/g, (m, i) => {
    const [txt, u] = links[i];
    return `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(txt || (u.length > 44 ? u.slice(8, 44) + '…' : u.slice(8)))}</a>`;
  });
};

/* ---------- Transporte ---------- */
// kind: cómo se dibuja en el mapa. walk/road = ruta real por calles; rail/air = curva.
const MODES = {
  walk:       {label: 'A pie',      g: 'walking', kind: 'walk', profile: 'foot'},
  metro:      {label: 'Metro',      g: 'transit', kind: 'rail'},
  train:      {label: 'Tren',       g: 'transit', kind: 'rail'},
  shinkansen: {label: 'Shinkansen', g: 'transit', kind: 'rail'},
  bus:        {label: 'Autobús',    g: 'transit', kind: 'road', profile: 'car'},
  taxi:       {label: 'Taxi',       g: 'driving', kind: 'road', profile: 'car'},
  car:        {label: 'Coche',      g: 'driving', kind: 'road', profile: 'car'},
  cable:      {label: 'Teleférico', g: null,      kind: 'air'},
  plane:      {label: 'Avión',      g: null,      kind: 'air'},
  other:      {label: 'Otro',       g: 'transit', kind: 'road', profile: 'car'}
};
const modeOf = s => MODES[s.mode] ? s.mode : 'walk';
const modeOptions = sel => Object.entries(MODES).map(([k, m]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${m.label}</option>`).join('');
$('fmode').innerHTML = modeOptions('walk');

// Colores para días sin ciudad: shu, ai, matcha, fuji, kincha, asagi, sakura, sumi
const COLORS = ['#c8312b', '#26456e', '#5f7a2e', '#7b5ea7', '#b07d1f', '#2f8f9d', '#d1607a', '#3b3a36'];
// Ciudades: cada día tiene una y cada parada puede tener otra; de ahí sale su color
const DEFAULT_CITIES = {
  viaje: {name: 'Llegada y vuelta', color: '#1d1b18'}, kioto: {name: 'Kioto', color: '#e2728f'},
  nagano: {name: 'Nagano', color: '#c7cdd3'}, tokio: {name: 'Tokio', color: '#2456a6'},
  fuji: {name: 'Fuji', color: '#3f8a4f'}, osaka: {name: 'Osaka', color: '#d23a2f'}
};
const cities = () => data.cities || DEFAULT_CITIES;
const cityColor = id => (id && cities()[id]?.color) || null;
const isLight = c => { const n = parseInt(c.slice(1), 16); return ((n >> 16) * .299 + (n >> 8 & 255) * .587 + (n & 255) * .114) > 170; };
const inkOn = c => isLight(c) ? '#1d1b18' : '#ffffff';
const stopColor = (s, g) => cityColor(s.city) || g.color;
const cityOptions = (sel, empty) => `<option value="">${empty}</option>` + Object.entries(cities()).map(([k, c]) => `<option value="${esc(k)}"${k === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('');

/* ---------- Guardado en GitHub ---------- */
const guess = (() => {
  const h = location.hostname.match(/^([^.]+)\.github\.io$/i);
  const r = location.pathname.split('/').filter(Boolean)[0];
  return h ? {owner: h[1], repo: r || h[1] + '.github.io'} : {owner: '', repo: ''};
})();
let cfg = Object.assign({owner: guess.owner, repo: guess.repo, token: ''}, ls.get('jp-cfg', {}));
const PATH = 'data/viaje.json', BRANCH = 'main';
const api = () => `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${PATH}`;
const headers = () => Object.assign({Accept: 'application/vnd.github+json'}, cfg.token ? {Authorization: 'Bearer ' + cfg.token} : {});
const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), c => c.charCodeAt(0)));
const b64enc = s => { let b = ''; new TextEncoder().encode(s).forEach(x => b += String.fromCharCode(x)); return btoa(b); };

// Pasa datos antiguos (días por fecha) al formato con días con nombre
function migrate(d) {
  if (!Array.isArray(d.stops)) d.stops = [];
  if (!Array.isArray(d.days)) {
    const keys = [...new Set(d.stops.map(s => s.day || ''))].sort((a, b) => (a || '9999').localeCompare(b || '9999'));
    d.days = keys.map((k, i) => ({id: 'd' + (i + 1), title: k ? '' : 'Sin título', date: k}));
    d.stops.forEach(s => { s.day = 'd' + (keys.indexOf(s.day || '') + 1); });
    d.version = 2;
  }
  return d;
}

let data = migrate(ls.get('jp-data', {version: 2, days: [], stops: []})), sha = ls.get('jp-sha', null), queue = Promise.resolve(), pending = 0;

async function fetchRemote() {
  if (cfg.owner && cfg.repo) {
    const r = await fetch(api() + '?ref=' + BRANCH + '&t=' + Date.now(), {headers: headers(), cache: 'no-store'});
    if (r.ok) { const j = await r.json(); return {data: migrate(JSON.parse(b64dec(j.content))), sha: j.sha}; }
    if (r.status === 401) throw new Error('La clave de GitHub no es válida o ha caducado.');
    if (r.status !== 403 && r.status !== 404) throw new Error('GitHub respondió ' + r.status);
  }
  const r = await fetch(PATH + '?t=' + Date.now(), {cache: 'no-store'});
  if (!r.ok) throw new Error('No se encontró ' + PATH);
  return {data: migrate(await r.json()), sha: null};
}

function setData(d, s) {
  data = migrate(d);
  if (s !== undefined) sha = s;
  ls.set('jp-data', data); ls.set('jp-sha', sha);
  render();
}

const status = (t, err) => { $('sync').textContent = t; $('sync').classList.toggle('err', !!err); };

async function load() {
  try { const r = await fetchRemote(); setData(r.data, r.sha); status(cfg.token ? 'Sincronizado' : 'Solo lectura'); }
  catch (e) { status(data.stops.length ? 'Sin conexión · copia guardada' : e.message, true); render(); }
}

// Aplica un cambio y lo guarda en GitHub; si otro dispositivo guardó antes, recarga y lo vuelve a aplicar.
function change(mutate, okMsg) {
  if (!cfg.token || !cfg.owner || !cfg.repo) { openSettings(); say('Para guardar cambios configura tu clave de GitHub en Ajustes.'); render(); return Promise.resolve(false); }
  const local = structuredClone(data); mutate(local); setData(local);
  pending++; status('Guardando…');
  queue = queue.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (!sha || attempt > 0) { const r = await fetchRemote(); sha = r.sha; const fresh = r.data; mutate(fresh); data = fresh; }
        const body = {message: okMsg || 'Actualizar viaje', content: b64enc(JSON.stringify(data, null, 2) + '\n'), branch: BRANCH};
        if (sha) body.sha = sha;
        const r = await fetch(api(), {method: 'PUT', headers: Object.assign(headers(), {'Content-Type': 'application/json'}), body: JSON.stringify(body)});
        if (r.status === 409 || r.status === 422) continue;
        if (r.status === 401 || r.status === 403) throw new Error('La clave no tiene permiso de escritura en este repositorio.');
        if (!r.ok) throw new Error('GitHub respondió ' + r.status);
        const j = await r.json(); setData(data, j.content.sha); status('Sincronizado');
        return true;
      } catch (e) {
        if (e instanceof TypeError && attempt < 2) { await new Promise(r => setTimeout(r, 1500)); continue; }
        const m = e instanceof TypeError ? 'sin conexión.' : e.message;
        status('No se guardó', true); say('No se pudo guardar: ' + m);
        await load(); return false;
      }
    }
    status('Conflicto al guardar', true); await load(); return false;
  }).finally(() => { pending--; });
  return queue;
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && !pending) load(); });

/* ---------- Ajustes ---------- */
function openSettings() {
  $('sowner').value = cfg.owner; $('srepo').value = cfg.repo; $('stoken').value = cfg.token;
  if (!$('settings').open) $('settings').showModal();
}
$('btnSettings').onclick = openSettings;
$('sform').addEventListener('submit', e => {
  if (e.submitter?.value !== 'save') return;
  cfg = {owner: $('sowner').value.trim(), repo: $('srepo').value.trim(), token: $('stoken').value.trim()};
  ls.set('jp-cfg', cfg); sha = null; load();
});

/* ---------- Días ---------- */
const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = s => { const d = pd(s); return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()]; };
const byOrder = (a, b) => (a.order ?? 0) - (b.order ?? 0);

// Lista de días en orden, cada uno con sus paradas; las paradas sin día van al final
// Días con dos rutas según si se ve el Fuji. Cada parada tiene variant '' (las dos), 'visible' o 'cloudy'.
// La ruta elegida se guarda en el día (la ven todos los dispositivos) o, sin clave de GitHub, solo en este.
const VARIANTS = {visible: 'Fuji visible', cloudy: 'Fuji tapado'};
let localVariant = ls.get('jp-variant', {});
const dayVariant = d => (!cfg.token && localVariant[d.id]) || d.variant || 'visible';
function groups() {
  const out = data.days.map((d, i) => ({...d, num: i + 1, color: cityColor(d.city) || COLORS[i % COLORS.length], stops: [], hidden: 0, shown: d.variants ? dayVariant(d) : null}));
  const idx = new Map(out.map(d => [d.id, d]));
  let orphan = null;
  [...data.stops].sort(byOrder).forEach(s => {
    let g = idx.get(s.day);
    if (g && g.shown && s.variant && s.variant !== g.shown) { g.hidden++; return; }
    if (!g) { if (!orphan) orphan = {id: '', title: 'Sin día', date: '', num: 0, color: '#8a8478', stops: []}; g = orphan; }
    g.stops.push(s);
  });
  if (orphan) out.push(orphan);
  return out;
}
const dayLabel = g => g.num ? 'Día ' + g.num + (g.title ? ' · ' + g.title : '') : g.title;
const nextOrder = (stops, day) => Math.max(0, ...stops.filter(s => (s.day || '') === (day || '')).map(s => s.order ?? 0)) + 1;

/* ---------- Google Maps ---------- */
const MAPS = 'https://www.google.com/maps/';
const gq = s => (s.query || '').trim() || s.name;
const okUrl = u => /^https:\/\/\S+$/i.test((u || '').trim());
const placeUrl = s => okUrl(s.gmaps) ? s.gmaps.trim() : MAPS + 'search/?api=1&query=' + encodeURIComponent(gq(s));
// Saca las coordenadas (y el nombre, si lo trae) de un enlace largo de Google Maps.
// Los enlaces cortos (maps.app.goo.gl) no llevan coordenadas.
function parseGmaps(u) {
  let t = u; try { t = decodeURIComponent(u.replace(/\+/g, ' ')); } catch {}
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ||
    t.match(/[?&](?:q|query|ll|destination|center)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const n = t.match(/\/place\/([^/@?]+)/);
  return {lat, lng, name: n ? n[1].trim() : ''};
}
const legUrl = (a, b) => {
  const m = MODES[modeOf(b)];
  const p = new URLSearchParams({api: '1', origin: gq(a), destination: gq(b)});
  if (m.g) p.set('travelmode', m.g);
  return MAPS + 'dir/?' + p;
};
// Ruta completa del día. Google Maps admite 9 paradas intermedias por enlace y no admite
// paradas intermedias en transporte público, así que en los días de ciudad la ruta va a pie.
const distKm = (a, b) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
};
function dayUrls(stops) {
  const pts = stops.filter(s => !s.done);
  if (pts.length < 2) return [];
  // Día de viaje largo (más de 30 km): de la primera a la última parada en transporte público
  const total = pts.slice(1).reduce((t, s, i) => t + (s.lat != null && pts[i].lat != null ? distKm(pts[i], s) : 0), 0);
  const loop = gq(pts[0]) === gq(pts[pts.length - 1]);
  const byCar = pts.some(s => s.mode === 'car');
  if (total > 30 && !loop && !byCar) return [MAPS + 'dir/?' + new URLSearchParams({api: '1', origin: gq(pts[0]), destination: gq(pts[pts.length - 1]), travelmode: 'transit'})];
  // Día de ciudad: todas las paradas a pie. Día largo que vuelve al mismo sitio: todas las paradas y Google elige el modo.
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 10) {
    const seg = pts.slice(i, i + 11), p = new URLSearchParams({api: '1', origin: gq(seg[0]), destination: gq(seg[seg.length - 1])});
    if (byCar) p.set('travelmode', 'driving');
    else if (total <= 30) p.set('travelmode', 'walking');
    if (seg.length > 2) p.set('waypoints', seg.slice(1, -1).map(gq).join('|'));
    out.push(MAPS + 'dir/?' + p);
  }
  return out;
}

/* ---------- Recorridos reales (OSRM de OpenStreetMap, sin clave) ---------- */
let routes = ls.get('jp-routes', {});
const routeKey = (a, b, profile) => [profile, a.lat.toFixed(5), a.lng.toFixed(5), b.lat.toFixed(5), b.lng.toFixed(5)].join(',');
const wanted = new Set();
let routing = false;
async function pumpRoutes() {
  if (routing) return; routing = true;
  try {
    for (const key of wanted) {
      wanted.delete(key);
      if (routes[key]) continue;
      const [profile, la, lo, lb, lob] = key.split(',');
      try {
        const r = await fetch(`https://routing.openstreetmap.de/routed-${profile}/route/v1/driving/${lo},${la};${lob},${lb}?overview=full&geometries=geojson`);
        const j = await r.json();
        const rt = j.routes?.[0];
        routes[key] = rt ? {c: rt.geometry.coordinates.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]), d: Math.round(rt.distance), t: Math.round(rt.duration)} : {none: true};
      } catch { continue; }
      ls.set('jp-routes', routes);
      drawLegs(); renderLegInfo();
      await new Promise(r => setTimeout(r, 300));
    }
  } finally { routing = false; }
}
// Curva suave para trenes y aviones (no hay rutas ferroviarias públicas gratuitas)
function arc(a, b) {
  const [x1, y1] = [a.lng, a.lat], [x2, y2] = [b.lng, b.lat];
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2, dx = x2 - x1, dy = y2 - y1;
  const cx = mx - dy * .18, cy = my + dx * .18, pts = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32, u = 1 - t;
    pts.push([u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2]);
  }
  return pts;
}
function legGeometry(a, b) {
  const m = MODES[modeOf(b)];
  if (!m.profile) return {coords: arc(a, b)};
  const key = routeKey(a, b, m.profile), r = routes[key];
  if (r?.c) return {coords: r.c, dist: r.d, time: r.t};
  if (!r) { wanted.add(key); setTimeout(pumpRoutes, 0); }
  return {coords: [[a.lng, a.lat], [b.lng, b.lat]]};
}
const km = d => d >= 1000 ? (d / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(d / 10) * 10 + ' m';
const mins = t => t >= 3600 ? Math.floor(t / 3600) + ' h ' + Math.round(t % 3600 / 60) + ' min' : Math.max(1, Math.round(t / 60)) + ' min';
const legInfo = (a, b) => {
  const m = MODES[modeOf(b)];
  const r = a && a.lat != null && b.lat != null && m.profile ? routes[routeKey(a, b, m.profile)] : null;
  return r?.d ? km(r.d) + (m.kind === 'walk' ? ' · ' + mins(r.t) : '') : '';
};

/* ---------- Mapa (MapLibre + OpenFreeMap, sin clave) ---------- */
const map = new maplibregl.Map({
  container: 'map', style: 'https://tiles.openfreemap.org/styles/positron',
  center: [135.6, 34.85], zoom: 9, attributionControl: {compact: true}
});
map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');
map.addControl(new maplibregl.GeolocateControl({positionOptions: {enableHighAccuracy: true}, trackUserLocation: true}), 'top-right');

// Etiquetas en español; si no hay traducción, en romaji; si no, el nombre original
const LABEL = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']];
let mapReady = false;
map.once('style.load', () => {
  for (const l of map.getStyle().layers) {
    const tf = l.layout && l.layout['text-field'];
    if (tf && JSON.stringify(tf).includes('name')) map.setLayoutProperty(l.id, 'text-field', LABEL);
    // Tonos de papel washi, agua añil y parques verde musgo
    if (l.type === 'background') map.setPaintProperty(l.id, 'background-color', '#f4efe4');
    else if (l.type === 'fill' && /water/.test(l.id)) map.setPaintProperty(l.id, 'fill-color', '#c6d6df');
    else if (l.type === 'fill' && /park|wood|grass/.test(l.id)) map.setPaintProperty(l.id, 'fill-color', '#e2e6cf');
  }
  map.addSource('legs', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  const lay = (id, filter, paint, layout = {}) => map.addLayer({id, type: 'line', source: 'legs', ...(filter ? {filter} : {}), layout: Object.assign({'line-join': 'round'}, layout), paint});
  const k = v => ['==', ['get', 'kind'], v];
  lay('legs-casing', null, {'line-color': ['get', 'casing'], 'line-width': 9, 'line-opacity': ['get', 'co']}, {'line-cap': 'round'});
  lay('leg-road', k('road'), {'line-color': ['get', 'color'], 'line-width': 5}, {'line-cap': 'round'});
  lay('leg-walk', k('walk'), {'line-color': ['get', 'color'], 'line-width': 5, 'line-dasharray': [0, 1.6]}, {'line-cap': 'round'});
  lay('leg-rail', k('rail'), {'line-color': ['get', 'color'], 'line-width': 6});
  lay('leg-rail-ties', k('rail'), {'line-color': '#fffdf8', 'line-width': 2, 'line-dasharray': [2, 2]});
  lay('leg-air', k('air'), {'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [3, 2]});
  for (const id of ['leg-road', 'leg-walk', 'leg-rail', 'leg-air']) {
    map.on('click', id, e => {
      if (picking) return;
      const f = e.features[0].properties;
      new maplibregl.Popup({offset: 8}).setLngLat(e.lngLat).setHTML(`<b>${esc(f.label)}</b>${f.info ? ' · ' + esc(f.info) : ''}${f.notes ? '<br>' + esc(f.notes) : ''}<br><a href="${esc(f.url)}" target="_blank" rel="noopener">Cómo ir en Google Maps</a>`).addTo(map);
    });
    map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
  }
  mapReady = true; drawLegs();
});

let tempMarker = null, markers = {}, fitted = false;
let selected = ls.get('jp-day', 'all');
let hashDay = +(location.hash.match(/^#dia-(\d+)$/) || [])[1] || 0; // #dia-2 abre ese día
const visibleGroups = () => groups().filter(g => selected === 'all' || g.id === selected);

function pinEl(color, text, cls) {
  const el = document.createElement('div');
  el.className = 'pin' + (cls ? ' ' + cls : '');
  if (color) { el.style.setProperty('--c', color); el.style.color = inkOn(color); }
  el.textContent = text;
  return el;
}

function drawLegs() {
  if (!mapReady) return;
  const features = [];
  for (const g of visibleGroups()) {
    g.stops.forEach((s, i) => {
      const prev = g.stops[i - 1];
      if (!prev || prev.lat == null || s.lat == null) return;
      const m = MODES[modeOf(s)], geo = legGeometry(prev, s), color = stopColor(s, g), light = isLight(color);
      // Tramo del color de la ciudad de destino; los colores claros llevan borde oscuro para verse sobre el mapa
      features.push({type: 'Feature', properties: {color, casing: light ? '#6b655a' : '#fffdf8', co: m.kind === 'walk' && !light ? 0 : .95, kind: m.kind, label: m.label, notes: s.legNotes || '', info: legInfo(prev, s), url: legUrl(prev, s)}, geometry: {type: 'LineString', coordinates: geo.coords}});
    });
  }
  map.getSource('legs').setData({type: 'FeatureCollection', features});
}

function drawMap() {
  Object.values(markers).forEach(m => m.remove()); markers = {};
  const bounds = new maplibregl.LngLatBounds(), vis = visibleGroups();
  for (const g of vis) {
    g.stops.forEach((s, i) => {
      if (s.lat == null) return;
      const ll = [s.lng, s.lat]; bounds.extend(ll);
      const popup = new maplibregl.Popup({offset: 20}).setHTML(
        `<b>${i + 1}. ${esc(s.name)}</b><br><span class="pday">${esc(dayLabel(g))}${s.time ? ' · ' + esc(s.time) : ''}</span>${s.notes ? '<br>' + linkify(s.notes) : ''}<br><a href="${esc(placeUrl(s))}" target="_blank" rel="noopener">Abrir en Google Maps</a>`);
      markers[s.id] = new maplibregl.Marker({element: pinEl(stopColor(s, g), String(i + 1), s.done ? 'done' : '')}).setLngLat(ll).setPopup(popup).addTo(map);
    });
  }
  drawLegs();

  // Botón flotante con la ruta del día cuando se ve un solo día
  const one = vis.length === 1 ? vis[0] : null, urls = one ? dayUrls(one.stops) : [];
  $('mapvariant').innerHTML = one && one.shown ? variantSwitch(one) : '';
  $('maproute').innerHTML = urls.map((u, j) => `<a class="btn map" href="${esc(u)}" target="_blank" rel="noopener">Ruta del día en Google Maps${urls.length > 1 ? ' ' + (j + 1) + '/' + urls.length : ''}</a>`).join('')
    || (vis.length > 1 ? '<span class="hint">Elige un día arriba para abrir su ruta en Google Maps</span>' : '');

  if (!bounds.isEmpty() && (!fitted || drawMap.refit)) {
    map.fitBounds(bounds, {padding: {top: 60, bottom: 110, left: 40, right: 60}, maxZoom: 15, duration: fitted ? 700 : 0});
    fitted = true; drawMap.refit = false;
  }
}

/* ---------- Itinerario ---------- */
let editing = null, armed = null, picked = null, editDay = null;

function renderDays(gs) {
  $('days').innerHTML = `<button data-day="all" aria-pressed="${selected === 'all'}">Todo el viaje</button>` +
    gs.map(g => `<button data-day="${esc(g.id)}" aria-pressed="${selected === g.id}"><span class="dot" style="background:${g.color}"></span>${esc(g.num ? 'Día ' + g.num : g.title)}${g.title && g.num ? ' · ' + esc(g.title) : ''}</button>`).join('');
}
$('days').addEventListener('click', e => {
  const b = e.target.closest('button[data-day]'); if (!b) return;
  selected = b.dataset.day; ls.set('jp-day', selected); drawMap.refit = true; render();
  if (selected !== 'all') $('fday').value = selected;
});

function dayOptions(sel) {
  return data.days.map((d, i) => `<option value="${esc(d.id)}"${d.id === sel ? ' selected' : ''}>Día ${i + 1}${d.title ? ' · ' + esc(d.title) : ''}</option>`).join('') + `<option value=""${!sel ? ' selected' : ''}>Sin día</option>`;
}

// Actualiza solo las distancias de los tramos, sin redibujar la lista (no interrumpe un arrastre)
function renderLegInfo() {
  document.querySelectorAll('[data-leginfo]').forEach(el => {
    const [a, b] = el.dataset.leginfo.split('|').map(id => data.stops.find(s => s.id === id));
    if (a && b) el.textContent = legInfo(a, b);
  });
}

const sortables = [];
function render() {
  renderPass();
  if (hashDay && data.days[hashDay - 1]) { selected = data.days[hashDay - 1].id; hashDay = 0; drawMap.refit = true; }
  const gs = groups();
  if (selected !== 'all' && !gs.some(g => g.id === selected)) selected = 'all';
  renderDays(gs); drawMap();
  const cur = $('fday').value || (selected !== 'all' ? selected : data.days[0]?.id || '');
  $('fday').innerHTML = dayOptions(cur);
  const curCity = $('fcity').value; $('fcity').innerHTML = cityOptions(curCity, 'La del día');
  syncVariantField();

  let html = '';
  for (const g of gs) {
    if (selected !== 'all' && selected !== g.id) continue;
    const urls = dayUrls(g.stops);
    html += `<section class="day" style="--c:${g.color};--on:${inkOn(g.color)}">
      <div class="dayh"><span class="hanko">${g.num || '・'}</span><div class="dt"><h3>${esc(g.num ? 'Día ' + g.num : g.title)}${g.title && g.num ? `<span>${esc(g.title)}</span>` : ''}</h3>${g.date ? `<small>${esc(fmt(g.date))}</small>` : ''}</div>${g.id ? `<button class="ghost sm" data-day-edit="${esc(g.id)}">${editDay === g.id ? 'Cerrar' : 'Editar día'}</button>` : ''}</div>`;
    if (editDay === g.id) {
      html += `<form class="dayform" data-day-form="${esc(g.id)}"><div class="two"><label>Nombre<input name="title" value="${esc(g.title)}" placeholder="Kioto"></label><label>Fecha<input name="date" type="date" value="${esc(g.date)}"></label></div>
        <label>Ciudad (color)<select name="city">${cityOptions(g.city || '', 'Sin ciudad')}</select></label>
        <label>Notas del día<textarea name="notes" placeholder="Check-in, check-out, maletas…">${esc(g.notes || '')}</textarea></label>
        <label class="chk"><input type="checkbox" name="variants"${g.variants ? ' checked' : ''}> Día con dos rutas: Fuji visible / Fuji tapado</label>
        ${g.variants ? `<label>Notas solo con el Fuji visible<textarea name="visibleNotes">${esc(g.visibleNotes || '')}</textarea></label>
        <label>Notas solo con el Fuji tapado<textarea name="cloudyNotes">${esc(g.cloudyNotes || '')}</textarea></label>` : ''}
        <div class="row"><button>Guardar</button><button type="button" class="ghost" data-day-move="-1" ${g.num > 1 ? '' : 'disabled'}>Antes</button><button type="button" class="ghost" data-day-move="1" ${g.num < data.days.length ? '' : 'disabled'}>Después</button>
        <button type="button" class="${armed === 'day:' + g.id ? 'confirm' : 'ghost'}" data-day-del="${esc(g.id)}">${armed === 'day:' + g.id ? (g.stops.length ? '¿Borrar con ' + g.stops.length + ' paradas?' : '¿Borrar día?') : 'Borrar día'}</button></div></form>`;
    }
    if (g.shown) html += variantSwitch(g);
    if (g.notes) html += `<p class="daynotes">${linkify(g.notes)}</p>`;
    if (g.shown && g[g.shown + 'Notes']) html += `<p class="daynotes">${linkify(g[g.shown + 'Notes'])}</p>`;
    if (urls.length) html += `<div class="route">${urls.map((u, j) => `<a class="btn map" href="${esc(u)}" target="_blank" rel="noopener">Ruta del día en Google Maps${urls.length > 1 ? ' ' + (j + 1) + '/' + urls.length : ''}</a><button class="ghost" data-copy="${esc(u)}">Copiar enlace</button>`).join('')}</div>`;
    html += `<ol class="stops" data-day="${esc(g.id)}">`;
    g.stops.forEach((s, i) => {
      const m = MODES[modeOf(s)], prev = g.stops[i - 1];
      const sc = stopColor(s, g);
      html += `<li class="stop${s.done ? ' done' : ''}" data-id="${esc(s.id)}" style="--c:${sc};--on:${inkOn(sc)}">
        <div class="leg"><span class="mode m-${m.kind}"></span><select data-a="mode" data-id="${esc(s.id)}" aria-label="Transporte hasta ${esc(s.name)}">${modeOptions(modeOf(s))}</select>${prev ? `<span class="meta" data-leginfo="${esc(prev.id)}|${esc(s.id)}">${esc(legInfo(prev, s))}</span>` : ''}${s.legNotes ? `<span class="meta">${esc(s.legNotes)}</span>` : ''}${prev && m.g ? `<a class="btn ghost sm" href="${esc(legUrl(prev, s))}" target="_blank" rel="noopener">Cómo ir</a>` : ''}</div>
        <div class="card"><span class="grip" aria-label="Arrastrar para mover" title="Arrastrar para mover"><i></i><i></i><i></i></span>
        <span class="n" data-a="focus" data-id="${esc(s.id)}">${i + 1}</span>
        <div class="body"><div class="t" data-a="focus" data-id="${esc(s.id)}">${esc(s.name)}</div>
        ${s.time ? `<div class="meta">${esc(s.time)}</div>` : ''}${s.notes ? `<div class="notes">${linkify(s.notes)}</div>` : ''}
        <div class="acts">
          <a class="btn ghost sm" href="${esc(placeUrl(s))}" target="_blank" rel="noopener">Maps</a>
          <button class="ghost sm" data-a="done" data-id="${esc(s.id)}">${s.done ? 'Desmarcar' : 'Visitado'}</button>
          <button class="ghost sm" data-a="edit" data-id="${esc(s.id)}">Editar</button>
          <button class="${armed === s.id ? 'confirm' : 'ghost'} sm" data-a="del" data-id="${esc(s.id)}">${armed === s.id ? '¿Borrar?' : 'Borrar'}</button>
        </div></div></div></li>`;
    });
    html += `</ol>${g.stops.length ? '' : '<p class="meta emptyday">Sin paradas. Arrastra una aquí o añádela desde «Añadir».</p>'}</section>`;
  }
  html += `<button class="ghost wide" id="addDay">+ Añadir día</button>`;
  $('list').innerHTML = html;

  // Arrastrar paradas (por el asa) para reordenarlas o pasarlas a otro día
  sortables.splice(0).forEach(s => s.destroy());
  if (window.Sortable) document.querySelectorAll('ol.stops').forEach(ol => sortables.push(Sortable.create(ol, {
    group: 'stops', handle: '.grip', animation: 160, ghostClass: 'ghosting', chosenClass: 'chosen',
    onEnd: ev => {
      if (ev.from === ev.to && ev.oldIndex === ev.newIndex) return;
      const plan = [...document.querySelectorAll('ol.stops')].map(o => ({day: o.dataset.day, ids: [...o.children].map(li => li.dataset.id)}));
      change(d => plan.forEach(p => p.ids.forEach((id, i) => { const s = d.stops.find(x => x.id === id); if (s) { s.day = p.day; s.order = i + 1; } })), 'Reordenar paradas');
    }
  })));
}

$('list').addEventListener('change', e => {
  const el = e.target.closest('select[data-a="mode"]'); if (!el) return;
  const id = el.dataset.id, mode = el.value;
  change(d => { const s = d.stops.find(x => x.id === id); if (s) s.mode = mode; }, 'Cambiar transporte');
});

$('list').addEventListener('submit', e => {
  const f = e.target.closest('form[data-day-form]'); if (!f) return;
  e.preventDefault();
  const id = f.dataset.dayForm, title = f.elements.title.value.trim(), date = f.elements.date.value, city = f.elements.city.value, notes = f.elements.notes.value.trim(), variants = f.elements.variants.checked;
  const extra = f.elements.visibleNotes ? {visibleNotes: f.elements.visibleNotes.value.trim(), cloudyNotes: f.elements.cloudyNotes.value.trim()} : {};
  editDay = null;
  change(d => { const x = d.days.find(y => y.id === id); if (x) Object.assign(x, {title, date, city, notes, variants}, extra); }, 'Editar día');
});

$('list').addEventListener('click', async e => {
  const t = e.target;
  const c = t.closest('[data-copy]');
  if (c) {
    try { await navigator.clipboard.writeText(c.dataset.copy); c.textContent = 'Copiado'; } catch { c.textContent = 'No se pudo copiar'; }
    setTimeout(() => c.textContent = 'Copiar enlace', 2000); return;
  }
  if (t.closest('#addDay')) {
    const id = 'd' + Date.now().toString(36);
    editDay = id; change(d => d.days.push({id, title: '', date: ''}), 'Añadir día'); return;
  }
  const de = t.closest('[data-day-edit]');
  if (de) { editDay = editDay === de.dataset.dayEdit ? null : de.dataset.dayEdit; armed = null; render(); fitAll(); return; }
  const mv = t.closest('[data-day-move]');
  if (mv) {
    const id = mv.closest('form').dataset.dayForm, dir = +mv.dataset.dayMove;
    change(d => { const i = d.days.findIndex(x => x.id === id), j = i + dir; if (i >= 0 && d.days[j]) [d.days[i], d.days[j]] = [d.days[j], d.days[i]]; }, 'Mover día');
    return;
  }
  const dd = t.closest('[data-day-del]');
  if (dd) {
    const id = dd.dataset.dayDel;
    if (armed !== 'day:' + id) { armed = 'day:' + id; render(); return; }
    armed = null; editDay = null; if (selected === id) selected = 'all';
    change(d => { d.days = d.days.filter(x => x.id !== id); d.stops = d.stops.filter(x => x.day !== id); }, 'Borrar día');
    return;
  }
  const b = t.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
  const id = b.dataset.id, a = b.dataset.a, s = data.stops.find(x => x.id === id); if (!s) return;
  if (a !== 'del' && armed) { armed = null; render(); }
  if (a === 'focus') {
    const mk = markers[id];
    if (mk) { showView('map'); map.flyTo({center: mk.getLngLat(), zoom: Math.max(map.getZoom(), 15)}); if (!mk.getPopup().isOpen()) mk.togglePopup(); }
  } else if (a === 'edit') {
    editing = id; picked = {lat: s.lat, lng: s.lng, query: s.query};
    $('fname').value = s.name; $('fday').value = s.day || ''; $('ftime').value = s.time || '';
    $('fmode').value = modeOf(s); $('flegs').value = s.legNotes || ''; $('fgmaps').value = s.gmaps || ''; $('fnotes').value = s.notes || ''; fitAll(); $('fcity').value = s.city || ''; syncVariantField(); $('fvariant').value = s.variant || '';
    $('ftitle').textContent = 'Editar parada'; $('fsave').textContent = 'Guardar cambios'; $('fcancel').hidden = false;
    showPicked(); showView('add'); $('formbox').scrollIntoView({behavior: 'smooth'}); say('Puedes buscar otro lugar o elegirlo en el mapa para cambiar la ubicación.');
  } else if (a === 'done') {
    change(d => { const x = d.stops.find(y => y.id === id); if (x) x.done = !x.done; }, (s.done ? 'Desmarcar ' : 'Visitado ') + s.name);
  } else if (a === 'del') {
    if (armed !== id) { armed = id; render(); setTimeout(() => { if (armed === id) { armed = null; render(); } }, 4000); return; }
    armed = null; if (editing === id) resetForm();
    change(d => { d.stops = d.stops.filter(x => x.id !== id); }, 'Borrar ' + s.name);
  }
});

/* ---------- Pasaporte gastronómico ---------- */
// Los platos están en data.food. Con clave de GitHub el sello se guarda para todos; sin clave, en este dispositivo.
const FOOD_GROUPS = {main: 'Platos principales', street: 'Callejero e izakaya', sweet: 'Dulces', drink: 'Bebidas', local: 'Especialidades de una zona'};
const GROUP_ICON = {main: 'plato', street: 'yakitori', sweet: 'mochi', drink: 'amazake', local: 'plato'};
// Cada persona sella sus platos: data.people = ['Ana', …] y cada plato guarda by: {Ana: true}.
// Cada dispositivo recuerda quién es (jp-me). Sin clave de GitHub, los sellos se quedan en el dispositivo.
let localFood = ls.get('jp-food', {}), foodEdit = false, foodEditing = null, foodArmed = null, foodFormOpen = false, passMsg = '';
let me = ls.get('jp-me', '');
const people = () => Array.isArray(data.people) ? data.people : [];
const foodDone = (f, who = me) => !cfg.token ? !!localFood[f.id] : !!(who && f.by && f.by[who]);
// «Automático»: dibujo según palabras del nombre (en español, romaji o japonés)
const ICON_WORDS = [
  ['bento', /bent[oō]|弁当|ekiben/], ['ramen', /ramen|ラーメン|拉麺/], ['tsukemen', /tsukemen|つけ麺/], ['udon', /udon|うどん/],
  ['soba', /soba|そば|蕎麦/], ['kaitenzushi', /kaiten|回転/], ['sushi', /sushi|寿司|鮨|nigiri|sashimi|刺身|maki/], ['tempura', /tempura|天ぷら|天丼|tendon/],
  ['tonkatsu', /katsu|カツ/], ['kare', /kar[eē]|curry|カレー/], ['gyudon', /don\b|donburi|丼|oyako/], ['okonomiyaki', /okonomi|monja|お好み|もんじゃ/],
  ['yakiniku', /yakiniku|焼肉|wagy[uū]|carne|barbacoa/], ['sukiyaki', /sukiyaki|shabu|nabe|鍋|oden|おでん|olla/], ['gyoza', /gyoza|gyōza|餃子|dumpling/],
  ['omurice', /omu|オム|tortilla/], ['takoyaki', /takoyaki|たこ焼/], ['yakitori', /yakitori|焼き鳥|kushiyaki|brocheta/], ['kushikatsu', /kushikatsu|串カツ/],
  ['karaage', /karaage|唐揚|frito|chicken|pollo/], ['onigiri', /onigiri|omusubi|おにぎり/], ['nikuman', /nikuman|butaman|肉まん|bao|vapor/],
  ['taiyaki', /taiyaki|たい焼|imagawa/], ['mochi', /mochi|dango|daifuku|餅|団子|大福|wagashi|和菓子/], ['matcha', /matcha|抹茶|t[eé] verde/],
  ['melonpan', /pan\b|パン|bollo|bread/], ['crepe', /crep|クレープ|helado|ice|soft/], ['cheesecake', /tarta|cake|ケーキ|pastel|pudin|pudding|プリン/],
  ['kitkat', /kit ?kat|chocolat|チョコ/], ['izakaya', /sake|酒|cerveza|beer|ビール|whisk|highball|chu-?hai/], ['vending', /lata|m[aá]quina|自販機/],
  ['amazake', /amazake|甘酒|caf[eé]|coffee|t[eé]\b|tea|leche/], ['kurotamago', /kuro/], ['onsentamago', /tamago|huevo|egg|卵|玉子/],
];
function foodIcon(f) {
  if (f.icon && FOOD_ICONS[f.icon]) return f.icon;
  if (FOOD_ICONS[f.id]) return f.id;
  const t = ((f.name || '') + ' ' + (f.jp || '')).toLowerCase();
  const hit = ICON_WORDS.find(([, re]) => re.test(t));
  return hit ? hit[0] : GROUP_ICON[f.group] || 'plato';
}
function foodForm() {
  const f = foodEditing ? (data.food || []).find(x => x.id === foodEditing) || {} : {};
  const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
  return `<form id="foodform" autocomplete="off"><h3>${foodEditing ? 'Editar plato' : 'Nuevo plato'}</h3>
    <label>Nombre<input name="name" required value="${esc(f.name || '')}" placeholder="Karē pan"></label>
    <div class="two"><label>En japonés (opcional)<input name="jp" lang="ja" value="${esc(f.jp || '')}" placeholder="カレーパン"></label>
    <label>Precio aprox. (opcional)<input name="price" value="${esc(f.price || '')}" placeholder="200–300 ¥"></label></div>
    <label>Qué es (opcional)<textarea name="desc" placeholder="Bollo frito relleno de curry.">${esc(f.desc || '')}</textarea></label>
    <div class="two"><label>Grupo<select name="group">${opt(FOOD_GROUPS, f.group || 'main')}</select></label>
    <label>Dibujo<select name="icon"><option value="">Automático</option>${opt(FOOD_ICON_NAMES, f.icon || '')}</select></label></div>
    <div class="row"><button>${foodEditing ? 'Guardar cambios' : 'Añadir plato'}</button><button type="button" class="ghost" data-food-a="cancel">Cancelar</button></div></form>`;
}
function renderPass() {
  const food = Array.isArray(data.food) ? data.food : [];
  const ppl = people();
  const meOk = ppl.includes(me); // si los datos aún no han llegado, no se olvida quién es
  const n = food.filter(f => foodDone(f)).length;
  let who = '';
  if (cfg.token) {
    who = `<div class="who" role="group" aria-label="Quién sella"><span>¿Quién sella?</span>${ppl.map(p => `<button type="button" data-food-a="me" data-p="${esc(p)}" aria-pressed="${p === me}">${esc(p)} <small>${food.filter(f => foodDone(f, p)).length}</small></button>${foodEdit ? `<button type="button" class="${foodArmed === 'p:' + p ? 'confirm' : 'ghost'} x" data-food-a="delperson" data-p="${esc(p)}" aria-label="Quitar a ${esc(p)}">${foodArmed === 'p:' + p ? '¿Quitar?' : '×'}</button>` : ''}`).join('')}
      <button type="button" class="ghost add" data-food-a="person">+ Persona</button></div>`;
    if (!meOk) who += `<p class="passmsg">${ppl.length ? 'Elegimos arriba quién somos para sellar nuestros platos.' : 'Añadimos a cada persona con «+ Persona» y elegimos quién somos para sellar.'}</p>`;
  } else who = '<p class="passmsg">Sin clave de GitHub, los sellos se guardan solo en este dispositivo.</p>';
  if (passMsg) { who += `<p class="passmsg err">${esc(passMsg)}</p>`; passMsg = ''; }
  let html = `<div class="pass-head"><h2><span lang="ja">食べ歩き</span>Pasaporte gastronómico</h2>
    <p>Tocamos el dibujo de cada plato al probarlo para sellarlo. Cada uno tiene sus sellos.</p>${who}
    <div class="prog">${cfg.token && meOk ? esc(me) + ':' : ''}<b>${n}</b>/${food.length} probados<div class="bar"><i style="width:${food.length ? Math.round(n / food.length * 100) : 0}%"></i></div></div>
    <div class="pass-tools"><button type="button" data-food-a="new">+ Añadir plato</button>
    <button type="button" class="ghost" data-food-a="edit" aria-pressed="${foodEdit}">${foodEdit ? 'Terminar de editar' : 'Editar lista'}</button></div></div>`;
  if (foodFormOpen) html += foodForm();
  for (const [g, label] of Object.entries(FOOD_GROUPS)) {
    const items = food.filter(f => (f.group || 'main') === g);
    if (!items.length) continue;
    html += `<h3 class="pg">${label}<span>${items.filter(f => foodDone(f)).length}/${items.length}</span></h3><ul class="dishes">`;
    for (const f of items) {
      const done = foodDone(f);
      const others = cfg.token ? ppl.filter(p => p !== me && foodDone(f, p)) : [];
      html += `<li class="dish${done ? ' done' : ''}">
        <button type="button" class="pic" data-food="${esc(f.id)}" aria-pressed="${done}" aria-label="${done ? 'Quitar el sello de ' : 'Sellar '}${esc(f.name)}">${foodSvg(foodIcon(f), f.name)}<span class="seal" lang="ja" aria-hidden="true">食</span></button>
        <div class="dbody"><div class="dn">${esc(f.name)}${f.jp ? `<span lang="ja">${esc(f.jp)}</span>` : ''}${others.length ? `<span class="dots" title="También lo han probado: ${esc(others.join(', '))}">${others.map(p => `<i>${esc(p.slice(0, 1).toUpperCase())}</i>`).join('')}</span>` : ''}</div>
        <div class="meta">${esc(f.desc || '')}${f.price ? `${f.desc ? ' · ' : ''}<span class="price">${esc(f.price)}</span>` : ''}</div>
        <div class="acts"><a class="btn ghost sm" href="${esc(MAPS + 'search/?api=1&query=' + encodeURIComponent(f.q || f.jp || f.name))}" target="_blank" rel="noopener">Dónde</a>${foodEdit ? `
          <button type="button" class="ghost sm" data-food-a="change" data-id="${esc(f.id)}">Editar</button>
          <button type="button" class="${foodArmed === f.id ? 'confirm' : 'ghost'} sm" data-food-a="del" data-id="${esc(f.id)}">${foodArmed === f.id ? '¿Borrar?' : 'Borrar'}</button>` : ''}</div></div></li>`;
    }
    html += '</ul>';
  }
  $('pass').innerHTML = html;
  if (foodFormOpen) fitAll();
}
function closeFoodForm() { foodFormOpen = false; foodEditing = null; renderPass(); }
$('pass').addEventListener('click', e => {
  const b = e.target.closest('button[data-food]');
  if (b) {
    const id = b.dataset.food, f = (data.food || []).find(x => x.id === id); if (!f) return;
    if (cfg.token && !people().includes(me)) { passMsg = 'Primero elegimos arriba quién somos.'; renderPass(); $('passpage').scrollTop = 0; return; }
    const v = !foodDone(f), who = me;
    if (cfg.token) change(d => { const x = (d.food || []).find(y => y.id === id); if (!x) return; x.by = x.by || {}; if (v) x.by[who] = true; else delete x.by[who]; delete x.done; }, who + (v ? ' probó: ' : ' quitó el sello: ') + f.name);
    else { localFood[id] = v; ls.set('jp-food', localFood); renderPass(); }
    return;
  }
  const t = e.target.closest('[data-food-a]'); if (!t) return;
  const a = t.dataset.foodA, id = t.dataset.id;
  if (a === 'new') { foodFormOpen = true; foodEditing = null; renderPass(); $('foodform').scrollIntoView({behavior: 'smooth', block: 'center'}); $('foodform').elements.name.focus(); }
  else if (a === 'cancel') closeFoodForm();
  else if (a === 'me') { me = t.dataset.p; ls.set('jp-me', me); renderPass(); }
  else if (a === 'person') {
    const name = (prompt('Nombre de la persona (solo el nombre de pila):') || '').trim().slice(0, 20); if (!name) return;
    me = name; ls.set('jp-me', me);
    if (people().includes(name)) { renderPass(); return; }
    change(d => { d.people = d.people || []; if (!d.people.includes(name)) d.people.push(name); }, 'Añadir persona: ' + name);
  }
  else if (a === 'delperson') {
    const p = t.dataset.p;
    if (foodArmed !== 'p:' + p) { foodArmed = 'p:' + p; renderPass(); return; }
    foodArmed = null; if (me === p) { me = ''; ls.set('jp-me', ''); }
    change(d => { d.people = (d.people || []).filter(x => x !== p); (d.food || []).forEach(x => { if (x.by) delete x.by[p]; }); }, 'Quitar persona: ' + p);
  }
  else if (a === 'edit') { foodEdit = !foodEdit; foodArmed = null; renderPass(); }
  else if (a === 'change') { foodFormOpen = true; foodEditing = id; renderPass(); $('foodform').scrollIntoView({behavior: 'smooth', block: 'center'}); }
  else if (a === 'del') {
    if (foodArmed !== id) { foodArmed = id; renderPass(); return; }
    const f = (data.food || []).find(x => x.id === id); foodArmed = null;
    change(d => { d.food = (d.food || []).filter(x => x.id !== id); }, 'Borrar plato: ' + (f ? f.name : id));
  }
});
$('pass').addEventListener('submit', e => {
  if (e.target.id !== 'foodform') return;
  e.preventDefault();
  const el = e.target.elements, v = {};
  ['name', 'jp', 'price', 'desc', 'group', 'icon'].forEach(k => v[k] = el[k].value.trim());
  if (!v.name) return;
  const id = foodEditing;
  closeFoodForm();
  if (id) change(d => { const x = (d.food || []).find(y => y.id === id); if (x) Object.assign(x, v); }, 'Editar plato: ' + v.name);
  else change(d => { (d.food = d.food || []).push(Object.assign({id: 'f' + Date.now().toString(36)}, v, {by: {}})); }, 'Añadir plato: ' + v.name);
});
$('btnPass').onclick = () => showView(document.body.classList.contains('view-pass') ? 'map' : 'pass');

/* ---------- Fuji visible / Fuji tapado ---------- */
function variantSwitch(g) {
  return `<div class="variant" role="group" aria-label="Ruta según el Fuji">${Object.entries(VARIANTS).map(([k, label]) =>
    `<button type="button" class="${k}" data-variant="${k}" data-day="${esc(g.id)}" aria-pressed="${g.shown === k}"><i></i>${label}</button>`).join('')}</div>`;
}
function setVariant(dayId, v) {
  if (cfg.token) change(d => { const x = d.days.find(y => y.id === dayId); if (x) x.variant = v; }, 'Ruta ' + VARIANTS[v]);
  else { localVariant[dayId] = v; ls.set('jp-variant', localVariant); render(); }
  drawMap.refit = true;
}
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-variant]');
  if (b && b.getAttribute('aria-pressed') !== 'true') setVariant(b.dataset.day, b.dataset.variant);
});
// El campo «Ruta» del formulario solo aparece si el día elegido tiene dos rutas
function syncVariantField() {
  const d = data.days.find(x => x.id === $('fday').value);
  $('fvariantbox').hidden = !d?.variants;
  if (d?.variants && !editing) $('fvariant').value = dayVariant(d);
}
$('fday').addEventListener('change', syncVariantField);

/* ---------- Búsqueda (OpenStreetMap Nominatim) ---------- */
const shortQuery = r => {
  const a = r.address || {}, city = a.city || a.town || a.village || a.county || a.state || '';
  const name = r.name || (r.display_name || '').split(',')[0];
  return [name, city].filter(Boolean).filter((x, i, arr) => arr.indexOf(x) === i).join(', ');
};
let results = [];
$('search').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (!q) return;
  $('results').innerHTML = '<p class="meta">Buscando…</p>';
  try {
    const c = map.getCenter();
    const u = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({q, format: 'jsonv2', addressdetails: '1', countrycodes: 'jp', 'accept-language': 'es,en', limit: '6', viewbox: [c.lng - 1, c.lat + 1, c.lng + 1, c.lat - 1].join(',')});
    results = await (await fetch(u)).json();
    $('results').innerHTML = results.length ? results.map((r, i) => `<button type="button" data-i="${i}">${esc(r.name || r.display_name.split(',')[0])}<small>${esc(r.display_name)}</small></button>`).join('')
      : '<p class="meta">Sin resultados. Prueba en inglés o con la ciudad (por ejemplo «Kinkakuji Kyoto»), o elige el punto en el mapa.</p>';
  } catch { $('results').innerHTML = '<p class="meta">No se pudo buscar. Revisa la conexión o elige el punto en el mapa.</p>'; }
});
$('results').addEventListener('click', e => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  const r = results[+b.dataset.i];
  setPicked(+r.lat, +r.lon, shortQuery(r), r.name || r.display_name.split(',')[0]);
  $('results').innerHTML = ''; $('q').value = '';
});

let picking = false;
function setPicking(on) {
  picking = on; document.body.classList.toggle('picking', on); $('pickbar').hidden = !on;
  if (on) showView('map');
}
$('pick').onclick = () => setPicking(true);
$('pickcancel').onclick = () => { setPicking(false); showView('add'); };
map.on('click', async e => {
  if (!picking) return;
  setPicking(false); showView('add');
  const {lat, lng} = e.lngLat;
  setPicked(lat, lng, lat.toFixed(6) + ',' + lng.toFixed(6), '');
  try {
    const r = await (await fetch('https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({lat, lon: lng, format: 'jsonv2', addressdetails: '1', 'accept-language': 'es,en', zoom: '18'}))).json();
    if (r && !r.error) setPicked(lat, lng, shortQuery(r), r.name || '');
  } catch {}
});

function setPicked(lat, lng, query, name) {
  picked = {lat, lng, query};
  if (name && (!$('fname').value || !editing)) $('fname').value = name;
  showPicked();
  if (tempMarker) tempMarker.remove();
  tempMarker = new maplibregl.Marker({element: pinEl(null, '+', 'new')}).setLngLat([lng, lat]).addTo(map);
  map.flyTo({center: [lng, lat], zoom: Math.max(map.getZoom(), 15)});
}
$('fgmaps').addEventListener('change', () => {
  const u = $('fgmaps').value.trim();
  if (!u) return;
  if (!okUrl(u)) { say('El enlace tiene que empezar por https://'); return; }
  const p = parseGmaps(u);
  if (p) { setPicked(p.lat, p.lng, p.name || p.lat.toFixed(6) + ',' + p.lng.toFixed(6), p.name); say('Lugar tomado del enlace de Google Maps.'); }
  else if (!picked) say('Este enlace no trae coordenadas (los cortos maps.app.goo.gl no las llevan): busca el lugar o elígelo en el mapa. El enlace se guardará igual.');
});
function showPicked() {
  $('picked').textContent = picked ? 'Lugar: ' + (picked.query || picked.lat.toFixed(5) + ', ' + picked.lng.toFixed(5)) : 'Ningún lugar elegido todavía.';
}

function resetForm() {
  const day = $('fday').value;
  editing = null; picked = null; $('f').reset(); $('fmode').value = 'walk'; $('fday').value = day;
  $('ftitle').textContent = 'Añadir parada'; $('fsave').textContent = 'Añadir parada'; $('fcancel').hidden = true;
  if (tempMarker) { tempMarker.remove(); tempMarker = null; }
  showPicked();
  fitAll();
}
$('fcancel').onclick = () => { resetForm(); say(''); };

$('f').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('fname').value.trim(); if (!name) return;
  const gmaps = $('fgmaps').value.trim();
  if (gmaps && !okUrl(gmaps)) { say('El enlace de Google Maps tiene que empezar por https://'); return; }
  if (!picked && !editing) { say(gmaps ? 'Ese enlace no trae coordenadas: busca también el lugar o elígelo en el mapa para situarlo.' : 'Primero busca el lugar o elígelo en el mapa.'); return; }
  const v = {name, gmaps, day: $('fday').value, city: $('fcity').value, variant: $('fvariantbox').hidden ? '' : $('fvariant').value, time: $('ftime').value, mode: $('fmode').value, legNotes: $('flegs').value.trim(), notes: $('fnotes').value.trim()};
  if (picked) Object.assign(v, {lat: picked.lat, lng: picked.lng, query: (picked.query && !/^-?\d/.test(picked.query)) ? picked.query : name});
  if (editing) {
    const id = editing;
    const ok = await change(d => { const s = d.stops.find(x => x.id === id); if (!s) return; if (s.day !== v.day) v.order = nextOrder(d.stops, v.day); Object.assign(s, v); }, 'Editar ' + name);
    if (ok !== false) { say('Cambios guardados.'); resetForm(); }
  } else {
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const ok = await change(d => { d.stops.push(Object.assign({id, done: false, order: nextOrder(d.stops, v.day)}, v)); }, 'Añadir ' + name);
    if (ok !== false) { say('Parada añadida.'); resetForm(); }
  }
});

/* ---------- Cuadros de texto que crecen con el contenido ---------- */
function fit(t) { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
function fitAll() { requestAnimationFrame(() => document.querySelectorAll('textarea').forEach(fit)); }
document.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') fit(e.target); });

/* ---------- Vistas en móvil: Mapa / Itinerario / Añadir ---------- */
function showView(v) {
  ['map', 'list', 'add', 'pass'].forEach(x => document.body.classList.toggle('view-' + x, x === v));
  $('btnPass').querySelector('b').textContent = v === 'pass' ? 'Volver al viaje' : 'Pasaporte';
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v));
  if (v === 'map') requestAnimationFrame(() => map.resize());
  else if (v === 'pass') $('passpage').scrollTop = 0;
  else $('panel').scrollTop = 0;
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b) { if (picking) setPicking(false); showView(b.dataset.view); } });

/* ---------- Inicio ---------- */
render();
load();
if (location.hash === '#itinerario') showView('list');
else if (location.hash === '#anadir') showView('add');
else if (location.hash === '#pasaporte') showView('pass');
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
