'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ls = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};

/* ---------- Transporte ---------- */
const MODES = {
  walk:       {label: 'A pie',      g: 'walking',  dash: [0.6, 1.8]},
  metro:      {label: 'Metro',      g: 'transit',  dash: null},
  train:      {label: 'Tren',       g: 'transit',  dash: null},
  shinkansen: {label: 'Shinkansen', g: 'transit',  dash: null, weight: 6},
  bus:        {label: 'Autobús',    g: 'transit',  dash: [2.5, 1.5]},
  taxi:       {label: 'Taxi',       g: 'driving',  dash: [0.4, 1.6]},
  plane:      {label: 'Avión',      g: null,       dash: [3, 2]},
  other:      {label: 'Otro',       g: 'transit',  dash: [1.5, 1.5]}
};
const modeOptions = sel => Object.entries(MODES).map(([k, m]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${m.label}</option>`).join('');
$('fmode').innerHTML = modeOptions('walk');

const COLORS = ['#d7261e', '#1f5fbf', '#0f8a5f', '#c2410c', '#7c3aed', '#0e7490', '#b4237a', '#4d5b00', '#9a3412', '#334155'];

/* ---------- GitHub storage ---------- */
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

let data = ls.get('jp-data', {version: 1, stops: []}), sha = ls.get('jp-sha', null), queue = Promise.resolve(), pending = 0;

async function fetchRemote() {
  if (cfg.owner && cfg.repo) {
    const r = await fetch(api() + '?ref=' + BRANCH + '&t=' + Date.now(), {headers: headers(), cache: 'no-store'});
    if (r.ok) { const j = await r.json(); return {data: JSON.parse(b64dec(j.content)), sha: j.sha}; }
    if (r.status === 401) throw new Error('La clave de GitHub no es válida o ha caducado.');
    if (r.status !== 403 && r.status !== 404) throw new Error('GitHub respondió ' + r.status);
  }
  const r = await fetch(PATH + '?t=' + Date.now(), {cache: 'no-store'});
  if (!r.ok) throw new Error('No se encontró ' + PATH);
  return {data: await r.json(), sha: null};
}

function setData(d, s) {
  data = d; if (!Array.isArray(data.stops)) data.stops = [];
  if (s !== undefined) sha = s;
  ls.set('jp-data', data); ls.set('jp-sha', sha);
  render();
}

const status = (t, err) => { $('sync').textContent = t; $('sync').style.fontWeight = err ? 700 : 400; };

async function load() {
  try { const r = await fetchRemote(); setData(r.data, r.sha); status(cfg.token ? 'Sincronizado' : 'Solo lectura'); }
  catch (e) { status(data.stops.length ? 'Sin conexión: copia guardada' : e.message, true); render(); }
}

// Aplica un cambio y lo guarda en GitHub; si otro dispositivo guardó antes, recarga y lo vuelve a aplicar.
function change(mutate, okMsg) {
  if (!cfg.token || !cfg.owner || !cfg.repo) { openSettings('Para guardar cambios necesitas configurar tu clave de GitHub.'); return Promise.resolve(false); }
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
        const j = await r.json(); setData(data, j.content.sha);
        return true;
      } catch (e) {
        // TypeError = fallo de red: reintenta; cualquier otro error se muestra y se recarga lo guardado
        if (e instanceof TypeError && attempt < 2) { await new Promise(r => setTimeout(r, 1500)); continue; }
        status(e instanceof TypeError ? 'Sin conexión: no se guardó' : e.message, true);
        say('No se pudo guardar: ' + (e instanceof TypeError ? 'sin conexión.' : e.message));
        await load(); return false;
      }
    }
    status('Conflicto al guardar, recargado', true); await load(); return false;
  }).finally(() => { if (--pending === 0 && !/No se pudo|clave|GitHub|Conflicto/.test($('sync').textContent)) status('Sincronizado'); });
  return queue;
}

document.addEventListener('visibilitychange', () => { if (!document.hidden && !pending) load(); });

/* ---------- Settings ---------- */
function openSettings(note) {
  $('sowner').value = cfg.owner; $('srepo').value = cfg.repo; $('stoken').value = cfg.token;
  if (note) say(note);
  $('settings').showModal();
}
$('btnSettings').onclick = () => openSettings();
$('sform').addEventListener('submit', e => {
  if (e.submitter?.value !== 'save') return;
  cfg = {owner: $('sowner').value.trim(), repo: $('srepo').value.trim(), token: $('stoken').value.trim()};
  ls.set('jp-cfg', cfg); sha = null; load();
});

/* ---------- Helpers de días y orden ---------- */
const WD = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = s => { const d = pd(s); return WD[d.getDay()] + ' ' + d.getDate() + ' ' + MON[d.getMonth()]; };
const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function groups() {
  const g = new Map();
  [...data.stops].sort((a, b) => (a.day || '9999').localeCompare(b.day || '9999') || (a.order ?? 0) - (b.order ?? 0))
    .forEach(s => { const k = s.day || ''; if (!g.has(k)) g.set(k, []); g.get(k).push(s); });
  return g;
}
function dayInfo() {
  const keys = [...groups().keys()], dated = keys.filter(Boolean), first = dated[0];
  const info = {};
  keys.forEach((k, i) => info[k] = {num: k ? Math.round((pd(k) - pd(first)) / 864e5) + 1 : 0, color: COLORS[i % COLORS.length], label: k ? 'Día ' + (Math.round((pd(k) - pd(first)) / 864e5) + 1) : 'Sin fecha'});
  return info;
}
const nextOrder = (stops, day) => Math.max(0, ...stops.filter(s => (s.day || '') === (day || '')).map(s => s.order ?? 0)) + 1;

/* ---------- Google Maps ---------- */
const MAPS = 'https://www.google.com/maps/';
const gq = s => (s.query || '').trim() || s.name;
const placeUrl = s => MAPS + 'search/?api=1&query=' + encodeURIComponent(gq(s));
const legUrl = (a, b) => {
  const m = MODES[b.mode] || MODES.walk;
  const p = new URLSearchParams({api: '1', origin: gq(a), destination: gq(b)});
  if (m.g) p.set('travelmode', m.g);
  return MAPS + 'dir/?' + p;
};

// Ruta completa del día: Google Maps admite como mucho 9 paradas intermedias por enlace
// y no admite paradas intermedias en transporte público, así que la ruta del día va a pie
// (cada tramo concreto se abre con su transporte en "Cómo ir").
function dayUrls(day) {
  const pts = day.filter(s => !s.done);
  if (pts.length < 2) return [];
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 10) {
    const seg = pts.slice(i, i + 11), p = new URLSearchParams({api: '1', origin: gq(seg[0]), destination: gq(seg[seg.length - 1]), travelmode: 'walking'});
    if (seg.length > 2) p.set('waypoints', seg.slice(1, -1).map(gq).join('|'));
    out.push(MAPS + 'dir/?' + p);
  }
  return out;
}

/* ---------- Mapa (MapLibre + OpenFreeMap, sin clave) ---------- */
const map = new maplibregl.Map({
  container: 'map', style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [135.77, 35.0], zoom: 11, attributionControl: {compact: true}, cooperativeGestures: false
});
map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-right');
map.addControl(new maplibregl.GeolocateControl({positionOptions: {enableHighAccuracy: true}, trackUserLocation: true}), 'top-right');

// Etiquetas en español; si no hay traducción, en romaji; si no, el nombre original
const LABEL = ['coalesce', ['get', 'name:es'], ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']];
let mapReady = false;
map.on('load', () => {
  for (const l of map.getStyle().layers) {
    const tf = l.layout && l.layout['text-field'];
    if (tf && JSON.stringify(tf).includes('name')) map.setLayoutProperty(l.id, 'text-field', LABEL);
  }
  map.addSource('legs', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  map.addLayer({id: 'legs-casing', type: 'line', source: 'legs', layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': '#ffffff', 'line-width': 8, 'line-opacity': .9}});
  for (const [k, m] of Object.entries(MODES)) {
    const paint = {'line-color': ['get', 'color'], 'line-width': m.weight || 4.5};
    if (m.dash) paint['line-dasharray'] = m.dash;
    map.addLayer({id: 'leg-' + k, type: 'line', source: 'legs', filter: ['==', ['get', 'mode'], k], layout: {'line-cap': m.dash ? 'butt' : 'round', 'line-join': 'round'}, paint});
    map.on('click', 'leg-' + k, e => {
      if (picking) return;
      const f = e.features[0].properties;
      new maplibregl.Popup({offset: 8}).setLngLat(e.lngLat).setHTML(`<b>${esc(m.label)}</b>${f.notes ? '<br>' + esc(f.notes) : ''}<br><a href="${esc(f.url)}" target="_blank" rel="noopener">Cómo ir en Google Maps</a>`).addTo(map);
    });
    map.on('mouseenter', 'leg-' + k, () => map.getCanvas().style.cursor = 'pointer');
    map.on('mouseleave', 'leg-' + k, () => map.getCanvas().style.cursor = '');
  }
  mapReady = true; drawMap();
});

let tempMarker = null, markers = {}, fitted = false;
let selected = ls.get('jp-day', 'all');

function pinEl(color, text, cls) {
  const el = document.createElement('div');
  el.className = 'pin' + (cls ? ' ' + cls : '');
  if (color) el.style.background = color;
  const sp = document.createElement('span'); sp.textContent = text; el.appendChild(sp);
  return el;
}

function drawMap() {
  Object.values(markers).forEach(m => m.remove()); markers = {};
  const info = dayInfo(), features = [], bounds = new maplibregl.LngLatBounds();
  let routeDay = null;
  for (const [k, day] of groups()) {
    if (selected !== 'all' && selected !== k) continue;
    routeDay = routeDay === null ? day : false;
    const color = info[k].color;
    day.forEach((s, i) => {
      if (s.lat == null) return;
      const ll = [s.lng, s.lat]; bounds.extend(ll);
      const prev = day[i - 1];
      if (prev && prev.lat != null) features.push({type: 'Feature', properties: {color, mode: MODES[s.mode] ? s.mode : 'walk', notes: s.legNotes || '', url: legUrl(prev, s)}, geometry: {type: 'LineString', coordinates: [[prev.lng, prev.lat], ll]}});
      const popup = new maplibregl.Popup({offset: 22}).setHTML(
        `<b>${i + 1}. ${esc(s.name)}</b><br>${esc(info[k].label)}${s.time ? ' · ' + esc(s.time) : ''}${s.notes ? '<br>' + esc(s.notes) : ''}<br><a href="${esc(placeUrl(s))}" target="_blank" rel="noopener">Abrir en Google Maps</a>`);
      markers[s.id] = new maplibregl.Marker({element: pinEl(color, String(i + 1), s.done ? 'done' : ''), anchor: 'bottom', offset: [0, -4]}).setLngLat(ll).setPopup(popup).addTo(map);
    });
  }
  if (mapReady) map.getSource('legs').setData({type: 'FeatureCollection', features});

  // Botón flotante con la ruta del día (cuando se ve un solo día)
  const urls = routeDay ? dayUrls(routeDay) : [];
  $('maproute').innerHTML = urls.map((u, j) => `<a class="btn map" href="${esc(u)}" target="_blank" rel="noopener">Ruta del día en Google Maps${urls.length > 1 ? ' (' + (j + 1) + '/' + urls.length + ')' : ''}</a>`).join('')
    || (routeDay === false ? '<span class="btn ghost" style="font-weight:500">Elige un día arriba para ver su ruta</span>' : '');

  if (!bounds.isEmpty() && (!fitted || drawMap.refit)) {
    map.fitBounds(bounds, {padding: {top: 50, bottom: 90, left: 40, right: 60}, maxZoom: 15, duration: fitted ? 600 : 0});
    fitted = true; drawMap.refit = false;
  }
}

/* ---------- Lista ---------- */
let editing = null, armed = null, picked = null;

function renderDays() {
  const info = dayInfo(), keys = [...groups().keys()];
  $('days').innerHTML = `<button data-day="all" aria-pressed="${selected === 'all'}">Todo el viaje</button>` +
    keys.map(k => `<button data-day="${esc(k)}" aria-pressed="${selected === k}"><span class="dot" style="background:${info[k].color}"></span>${esc(info[k].label)}${k ? ' · ' + esc(fmt(k)) : ''}</button>`).join('');
}
$('days').addEventListener('click', e => {
  const b = e.target.closest('button[data-day]'); if (!b) return;
  selected = b.dataset.day; ls.set('jp-day', selected); drawMap.refit = true; render();
  if (selected && selected !== 'all') $('fday').value = selected;
});

function render() {
  if (selected !== 'all' && !groups().has(selected)) selected = 'all';
  renderDays(); drawMap();
  const info = dayInfo(), g = groups();
  if (!data.stops.length) { $('list').innerHTML = '<div class="empty">Aún no hay paradas. Busca un lugar o elígelo en el mapa para añadir la primera.</div>'; return; }
  let html = '';
  for (const [k, day] of g) {
    if (selected !== 'all' && selected !== k) continue;
    const urls = dayUrls(day);
    html += `<div class="day"><div class="dayh"><h3>${esc(info[k].label)}${k ? '<small>' + esc(fmt(k)) + '</small>' : ''}</h3></div>`;
    if (urls.length) html += `<div class="route">${urls.map((u, j) => `<a class="btn map" href="${esc(u)}" target="_blank" rel="noopener">Ruta del día en Google Maps${urls.length > 1 ? ' (' + (j + 1) + '/' + urls.length + ')' : ''}</a><button class="ghost" data-copy="${esc(u)}">Copiar enlace</button>`).join('')}</div>`;
    day.forEach((s, i) => {
      if (i > 0) {
        const m = MODES[s.mode] || MODES.walk;
        html += `<div class="leg"><select data-a="mode" data-id="${esc(s.id)}" aria-label="Transporte hasta ${esc(s.name)}">${modeOptions(s.mode || 'walk')}</select>${s.legNotes ? `<span>${esc(s.legNotes)}</span>` : ''}${m.g ? `<a class="btn ghost" href="${esc(legUrl(day[i - 1], s))}" target="_blank" rel="noopener">Cómo ir</a>` : ''}</div>`;
      }
      html += `<div class="stop${s.done ? ' done' : ''}"><span class="n" data-a="focus" data-id="${esc(s.id)}" style="background:${info[k].color}">${i + 1}</span><div>
        <div class="t" data-a="focus" data-id="${esc(s.id)}">${esc(s.name)}</div>
        ${s.time ? `<div class="meta">${esc(s.time)}</div>` : ''}
        ${s.notes ? `<div class="notes">${esc(s.notes)}</div>` : ''}
        <div class="acts">
          <button class="ghost" data-a="up" data-id="${esc(s.id)}" aria-label="Subir" ${i ? '' : 'disabled'}>↑</button>
          <button class="ghost" data-a="down" data-id="${esc(s.id)}" aria-label="Bajar" ${i < day.length - 1 ? '' : 'disabled'}>↓</button>
          <a class="btn ghost" href="${esc(placeUrl(s))}" target="_blank" rel="noopener">Google Maps</a>
          <button class="ghost" data-a="done" data-id="${esc(s.id)}">${s.done ? 'Desmarcar' : 'Visitado'}</button>
          <button class="ghost" data-a="edit" data-id="${esc(s.id)}">Editar</button>
          <button class="${armed === s.id ? 'confirm' : 'ghost'}" data-a="del" data-id="${esc(s.id)}">${armed === s.id ? '¿Borrar?' : 'Borrar'}</button>
        </div></div></div>`;
    });
    html += '</div>';
  }
  $('list').innerHTML = html;
}

$('list').addEventListener('change', e => {
  const el = e.target.closest('select[data-a="mode"]'); if (!el) return;
  const id = el.dataset.id, mode = el.value;
  change(d => { const s = d.stops.find(x => x.id === id); if (s) s.mode = mode; }, 'Cambiar transporte');
});

$('list').addEventListener('click', async e => {
  const c = e.target.closest('[data-copy]');
  if (c) {
    try { await navigator.clipboard.writeText(c.dataset.copy); c.textContent = 'Copiado'; }
    catch { c.textContent = 'No se pudo copiar'; }
    setTimeout(() => c.textContent = 'Copiar enlace', 2000);
    return;
  }
  const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'SELECT') return;
  const id = b.dataset.id, a = b.dataset.a, s = data.stops.find(x => x.id === id); if (!s) return;
  if (a !== 'del' && armed) { armed = null; render(); }
  if (a === 'focus') {
    const mk = markers[id];
    if (mk) { showView('map'); map.flyTo({center: mk.getLngLat(), zoom: Math.max(map.getZoom(), 15)}); if (!mk.getPopup().isOpen()) mk.togglePopup(); }
  } else if (a === 'edit') {
    editing = id; picked = {lat: s.lat, lng: s.lng, query: s.query};
    $('fname').value = s.name; $('fday').value = s.day || ''; $('ftime').value = s.time || '';
    $('fmode').value = s.mode || 'walk'; $('flegs').value = s.legNotes || ''; $('fnotes').value = s.notes || '';
    $('ftitle').textContent = 'Editar parada'; $('fsave').textContent = 'Guardar cambios'; $('fcancel').hidden = false;
    showPicked(); showView('add'); $('formbox').scrollIntoView({behavior: 'smooth'}); say('Puedes buscar otro lugar o elegirlo en el mapa para cambiar la ubicación.');
  } else if (a === 'done') {
    change(d => { const x = d.stops.find(y => y.id === id); if (x) x.done = !x.done; }, (s.done ? 'Desmarcar ' : 'Visitado ') + s.name);
  } else if (a === 'del') {
    if (armed !== id) { armed = id; render(); setTimeout(() => { if (armed === id) { armed = null; render(); } }, 4000); return; }
    armed = null; if (editing === id) resetForm();
    change(d => { d.stops = d.stops.filter(x => x.id !== id); }, 'Borrar ' + s.name);
  } else if (a === 'up' || a === 'down') {
    change(d => {
      const day = [...d.stops].filter(x => (x.day || '') === (s.day || '')).sort((p, q) => (p.order ?? 0) - (q.order ?? 0));
      day.forEach((x, i) => x.order = i + 1);
      const i = day.findIndex(x => x.id === id), j = a === 'up' ? i - 1 : i + 1;
      if (i < 0 || !day[j]) return;
      [day[i].order, day[j].order] = [day[j].order, day[i].order];
    }, 'Reordenar paradas');
  }
});

/* ---------- Búsqueda (OpenStreetMap Nominatim) ---------- */
const say = t => { $('msg').textContent = t; };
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
      : '<p class="meta">Sin resultados. Prueba en inglés o con la ciudad (por ejemplo "Kinkakuji Kyoto"), o elige el punto en el mapa.</p>';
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
  tempMarker = new maplibregl.Marker({element: pinEl(null, '+', 'new'), anchor: 'bottom', offset: [0, -4]}).setLngLat([lng, lat]).addTo(map);
  map.flyTo({center: [lng, lat], zoom: Math.max(map.getZoom(), 15)});
}
function showPicked() {
  $('picked').textContent = picked ? 'Lugar: ' + (picked.query || picked.lat.toFixed(5) + ', ' + picked.lng.toFixed(5)) : 'Ningún lugar elegido todavía.';
}

function resetForm() {
  editing = null; picked = null; $('f').reset(); $('fmode').value = 'walk';
  $('ftitle').textContent = 'Añadir parada'; $('fsave').textContent = 'Añadir parada'; $('fcancel').hidden = true;
  if (tempMarker) { tempMarker.remove(); tempMarker = null; }
  if (selected && selected !== 'all') $('fday').value = selected;
  showPicked();
}
$('fcancel').onclick = () => { resetForm(); say(''); };

$('f').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('fname').value.trim(); if (!name) return;
  if (!picked && !editing) { say('Primero busca el lugar o elígelo en el mapa.'); return; }
  const v = {name, day: $('fday').value, time: $('ftime').value, mode: $('fmode').value, legNotes: $('flegs').value.trim(), notes: $('fnotes').value.trim()};
  if (picked) Object.assign(v, {lat: picked.lat, lng: picked.lng, query: (picked.query && !/^-?\d/.test(picked.query)) ? picked.query : name});
  if (editing) {
    const id = editing;
    const ok = await change(d => { const s = d.stops.find(x => x.id === id); if (!s) return; if (s.day !== v.day) v.order = nextOrder(d.stops, v.day); Object.assign(s, v); }, 'Editar ' + name);
    if (ok !== false) { say('Cambios guardados.'); resetForm(); }
  } else {
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const ok = await change(d => { d.stops.push(Object.assign({id, done: false, order: nextOrder(d.stops, v.day)}, v)); }, 'Añadir ' + name);
    if (ok !== false) { say('Parada añadida.'); const day = v.day; resetForm(); $('fday').value = day; }
  }
});

/* ---------- Inicio ---------- */
/* ---------- Vistas en móvil: Mapa / Itinerario / Añadir ---------- */
function showView(v) {
  document.body.className = document.body.className.replace(/\bview-\w+/, '') + ' view-' + v;
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === v));
  if (v === 'map') requestAnimationFrame(() => map.resize());
  else $('panel').scrollTop = 0;
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button[data-view]'); if (b) { if (picking) setPicking(false); showView(b.dataset.view); } });
if (!$('fday').value && selected !== 'all') $('fday').value = selected;
render();
load();
}
