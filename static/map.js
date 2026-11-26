if (location.hash === '#plan') location.replace('/plan');
const params = new URLSearchParams(location.search);
let materialFilter = MATERIALS.includes(params.get('type')) ? params.get('type') : 'all';
let savedOnly = params.get('saved') === '1';
let points = [], visible = [], pageSize = 16, selectedId = params.get('point');
let map = null, layers = null, tiles = null, originMarker = null;
let markerById = new Map();
let searchTimer;
let loadError = false;
let tileFailures = 0;
let pickingOrigin = false;
let locationAttempt = 0;
let geoMessageKey = '';
let geoFailed = false;

function setupMap() {
  if (!window.L) { $('mapOffline').hidden = false; return; }
  map = L.map('map', {zoomControl: false}).setView([43.238, 76.89], 11);
  L.control.zoom({position: 'bottomright'}).addTo(map);
  tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  layers = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 38,
    removeOutsideVisibleBounds: false,
    iconCreateFunction: cluster => {
      const count = cluster.getAllChildMarkers().reduce((sum, marker) => sum + marker.options.locationCount, 0);
      return L.divIcon({className: 'map-cluster', html: `<span>${count}</span>`, iconSize: [38, 38]});
    }
  }).addTo(map);
  tiles.on('tileerror', () => { tileFailures += 1; if (tileFailures >= 3) $('mapOffline').hidden = false; });
  tiles.on('tileload', () => { tileFailures = 0; $('mapOffline').hidden = true; });
  map.on('click', event => {
    if (pickingOrigin) setOrigin({lat: event.latlng.lat, lon: event.latlng.lng, source: 'manual'});
  });
}
function validPoint(point) { return Number.isFinite(point.lat) && Number.isFinite(point.lon); }
function renderFilters() {
  const counts = materialCounts(points);
  $('mapFilters').replaceChildren(...['all', ...MATERIALS].map(material => {
    const button = element('button', 'filter-pill' + (material === materialFilter ? ' active' : ''));
    button.type = 'button';
    button.setAttribute('aria-pressed', material === materialFilter);
    button.innerHTML = `${icon(material === 'all' ? 'map' : MATERIAL_ICONS[material])}<span>${material === 'all' ? t('map.all') : esc(cls(material))}</span><span>${material === 'all' ? points.length : counts[material]}</span>`;
    button.onclick = () => {
      materialFilter = material;
      selectedId = null;
      pageSize = 16;
      refresh(true);
      const index = ['all', ...MATERIALS].indexOf(material);
      $('mapFilters').children[index].focus();
    };
    return button;
  }));
  $('favoritesOnly').setAttribute('aria-pressed', savedOnly);
}
function normalized(value) { return String(value || '').toLocaleLowerCase().replaceAll('ё', 'е'); }
function selectPoint(point) {
  selectedId = point.id;
  if (map && validPoint(point)) {
    const marker = markerById.get(point.id);
    if (marker) layers.zoomToShowLayer(marker, () => marker.openPopup());
  }
  document.querySelectorAll('#locationCards .location-card').forEach(card => card.classList.toggle('selected', card.dataset.pointId === point.id));
}
function renderCards() {
  const shown = visible.slice(0, pageSize);
  const selected = visible.find(point => point.id === selectedId);
  if (selected && !shown.includes(selected)) shown.unshift(selected);
  $('locationCards').replaceChildren(...shown.map(point => {
    const card = pointCard(point, {onSelect: selectPoint});
    card.classList.toggle('selected', point.id === selectedId);
    return card;
  }));
  $('loadMore').hidden = !loadError && visible.length <= pageSize;
  $('loadMore').textContent = t(loadError ? 'action.retry' : 'map.more');
  $('directoryEmpty').hidden = visible.length > 0 || loadError;
  $('locationStatus').textContent = loadError ? t('network.error') : t('map.found', {count: visible.length});
}
function drawMarkers(fit) {
  if (!map) return;
  layers.clearLayers();
  markerById = new Map();
  const groups = new Map();
  for (const point of visible.filter(validPoint)) {
    const key = `${point.lat},${point.lon}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  for (const group of groups.values()) {
    const point = group[0];
    const grouped = group.length > 1;
    const selected = group.some(item => item.id === selectedId);
    const marker = L.marker([point.lat, point.lon], {
      icon: L.divIcon({className: `map-pin ${grouped ? 'group' : ''} ${selected ? 'selected' : ''}`, html: `<span>${grouped ? group.length : ''}</span>`, iconSize: [grouped ? 28 : 22, grouped ? 28 : 22]}),
      locationCount: group.length,
      title: group.map(item => item.name).join(' · ')
    });
    marker.bindPopup(() => {
      const wrapper = element('div');
      for (const item of group) wrapper.append(pointCard(item));
      return wrapper;
    }, {maxHeight: 350});
    marker.on('click', () => {
      selectedId = point.id;
      renderCards();
      document.querySelector(`#locationCards [data-point-id="${CSS.escape(point.id)}"]`)?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    });
    marker.addTo(layers);
    group.forEach(item => markerById.set(item.id, marker));
  }
  if (fit && groups.size) {
    map.fitBounds([...groups.values()].map(group => [group[0].lat, group[0].lon]), {padding: [35, 35], maxZoom: 14});
  }
}
function refresh(fit = false) {
  const query = normalized($('locationSearch').value).trim();
  const favoriteIds = favorites();
  visible = points.filter(point => {
    const materialMatch = materialFilter === 'all' || point.types.includes(materialFilter);
    const savedMatch = !savedOnly || favoriteIds.has(point.id);
    const searchText = [point.name, point.address, point.lat, point.lon, point.rubrics, ...point.types.map(cls)].join(' ');
    return materialMatch && savedMatch && normalized(searchText).includes(query);
  });
  const origin = getOrigin();
  const sort = $('locationSort').value;
  visible.sort((a, b) => {
    if (sort === 'rating') return (b.rating ?? -1) - (a.rating ?? -1) || a.name.localeCompare(b.name, LANG);
    if (sort === 'distance' && origin) return distanceKm(a, origin) - distanceKm(b, origin);
    return a.name.localeCompare(b.name, LANG);
  });
  renderFilters(); renderCards(); drawMarkers(fit);
  const url = new URL(location.href);
  if (materialFilter === 'all') url.searchParams.delete('type');
  else url.searchParams.set('type', materialFilter);
  if (savedOnly) url.searchParams.set('saved', '1');
  else url.searchParams.delete('saved');
  history.replaceState({}, '', url);
}
$('locationSearch').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { pageSize = 16; refresh(true); }, 160); };
$('locationSort').onchange = () => {
  if ($('locationSort').value === 'distance' && !getOrigin()) {
    $('locationSort').value = 'name'; startPickingOrigin(); return;
  }
  refresh();
};
$('favoritesOnly').onclick = () => { savedOnly = !savedOnly; pageSize = 16; refresh(true); };
$('resetFilters').onclick = () => {
  materialFilter = 'all'; savedOnly = false; pageSize = 16; selectedId = null;
  $('locationSearch').value = ''; $('locationSort').value = 'name'; refresh(true);
};
$('loadMore').onclick = () => {
  if (loadError) { loadDirectory(); return; }
  pageSize += 16; renderCards();
};
function renderOriginStatus() {
  $('geoStatus').hidden = !geoMessageKey;
  $('geoStatus').classList.toggle('warning', geoFailed);
  $('geoMessage').textContent = geoMessageKey ? t(geoMessageKey) : '';
  $('geoRetry').hidden = !geoFailed;
  $('clearOrigin').hidden = !getOrigin();
  $('pickOriginBtn').setAttribute('aria-pressed', pickingOrigin);
  $('map').classList.toggle('picking-origin', pickingOrigin);
}
function setOrigin(origin) {
  if (!Number.isFinite(origin.lat) || !Number.isFinite(origin.lon) || Math.abs(origin.lat) > 90 || Math.abs(origin.lon) > 180) return;
  locationAttempt += 1;
  pickingOrigin = false;
  geoFailed = false;
  saveOrigin(origin);
  $('locateBtn').disabled = false;
  $('locationSort').value = 'distance';
  geoMessageKey = origin.source === 'manual' ? 'map.manualOrigin' : 'map.deviceOrigin';
  if (map) {
    originMarker?.remove();
    originMarker = L.circleMarker([origin.lat, origin.lon], {radius: 8, color: '#fff', fillColor: '#3d73bb', fillOpacity: 1, weight: 3}).addTo(map);
    map.setView([origin.lat, origin.lon], Math.max(map.getZoom(), 12));
  }
  renderOriginStatus();
  refresh();
}
function startPickingOrigin() {
  if (!map) { toast(t('map.unavailable'), true); return; }
  locationAttempt += 1;
  $('locateBtn').disabled = false;
  pickingOrigin = !pickingOrigin;
  geoFailed = false;
  geoMessageKey = pickingOrigin ? 'map.pickHint' : getOrigin() ? (getOrigin().source === 'manual' ? 'map.manualOrigin' : 'map.deviceOrigin') : '';
  renderOriginStatus();
}
function requestPosition(options) {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
}
async function locate() {
  const attempt = ++locationAttempt;
  pickingOrigin = false;
  geoFailed = false;
  geoMessageKey = 'map.locating';
  $('locateBtn').disabled = true;
  renderOriginStatus();
  try {
    if (!window.isSecureContext || !navigator.geolocation) {
      geoMessageKey = 'map.geoContext'; geoFailed = true; return;
    }
    let position;
    try {
      position = await requestPosition({enableHighAccuracy: false, timeout: 12000, maximumAge: 300000});
    } catch (error) {
      if (attempt !== locationAttempt) return;
      if (error.code === 1) throw error;
      position = await requestPosition({enableHighAccuracy: true, timeout: 20000, maximumAge: 0});
    }
    if (!Number.isFinite(position.coords.latitude) || !Number.isFinite(position.coords.longitude) || Math.abs(position.coords.latitude) > 90 || Math.abs(position.coords.longitude) > 180) {
      throw {code: 2};
    }
    if (attempt === locationAttempt) setOrigin({lat: position.coords.latitude, lon: position.coords.longitude, source: 'device'});
  } catch (error) {
    if (attempt !== locationAttempt) return;
    const messages = {1: 'map.geoDenied', 2: 'map.geoUnavailable', 3: 'map.geoTimeout'};
    geoMessageKey = messages[error.code] || 'map.geoUnavailable';
    geoFailed = true;
  } finally {
    if (attempt === locationAttempt) {
      $('locateBtn').disabled = false;
      renderOriginStatus();
    }
  }
}
$('locateBtn').onclick = locate;
$('geoRetry').onclick = locate;
$('pickOriginBtn').onclick = startPickingOrigin;
$('clearOrigin').onclick = () => {
  locationAttempt += 1; pickingOrigin = false; geoFailed = false; geoMessageKey = '';
  saveOrigin(null); originMarker?.remove(); originMarker = null;
  $('locateBtn').disabled = false; $('locationSort').value = 'name';
  renderOriginStatus(); refresh();
};
$('mapRetry').onclick = () => { tileFailures = 0; $('mapOffline').hidden = true; tiles?.redraw(); if (loadError) loadDirectory(); };
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable="true"]')) {
    event.preventDefault(); $('locationSearch').focus();
  }
});
document.addEventListener('favoriteschange', () => refresh());
document.addEventListener('langchange', () => { renderOriginStatus(); refresh(); });
async function loadDirectory() {
  $('loadMore').disabled = true;
  $('locationStatus').textContent = t('map.loading');
  try {
    points = await getLocations(); loadError = false;
    refresh(true);
    const requested = points.find(point => point.id === selectedId);
    if (requested) selectPoint(requested);
  } catch (_) { loadError = true; renderCards(); toast(t('network.error'), true); }
  finally { $('loadMore').disabled = false; }
}
setupMap();
renderFilters();
const savedOrigin = getOrigin();
if (savedOrigin) setOrigin(savedOrigin);
loadDirectory();
