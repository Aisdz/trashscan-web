let points = null;
let planLoadFailed = false;
let recommended = [];

function recommendStops(materials) {
  const index = new Map(materials.map((material, i) => [material, i]));
  const favoriteIds = favorites();
  const candidates = points.filter(point => !point.needs_review).slice().sort((a, b) => {
    return Number(favoriteIds.has(b.id)) - Number(favoriteIds.has(a.id)) || a.name.localeCompare(b.name, LANG);
  });
  const best = new Map([[0, []]]);
  let covered = 0;
  for (const point of candidates) {
    let mask = 0;
    for (const type of point.types) {
      if (index.has(type)) mask |= 1 << index.get(type);
    }
    if (!mask) continue;
    covered |= mask;
    for (const [previous, stops] of [...best]) {
      const combined = previous | mask;
      if (!best.has(combined) || stops.length + 1 < best.get(combined).length) {
        best.set(combined, [...stops, point]);
      }
    }
  }
  return {stops: best.get(covered) || [], missing: materials.filter((_, i) => !(covered & (1 << i)))};
}
function updateItem(id, change) {
  const items = readPlan();
  return savePlan(items.map(item => item.id === id ? {...item, ...change} : item));
}
function renderItems() {
  const items = readPlan();
  const total = items.reduce((sum, item) => sum + item.quantity, 0);
  const done = items.filter(item => item.done).reduce((sum, item) => sum + item.quantity, 0);
  $('planProgress').textContent = t('plan.progress', {done, total});
  $('planEmpty').hidden = Boolean(items.length);
  $('exportPlan').disabled = !items.length;
  $('clearCompleted').disabled = !done;
  $('planMaterial').innerHTML = materialOptions($('planMaterial').value);
  $('planItems').replaceChildren(...items.map(item => {
    const row = element('div', 'plan-item' + (item.done ? ' completed' : ''));
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox'; checkbox.checked = item.done; checkbox.id = 'item-' + item.id;
    checkbox.onchange = () => { updateItem(item.id, {done: checkbox.checked}); document.getElementById('item-' + item.id)?.focus(); };
    const label = element('label', '', cls(item.material));
    label.htmlFor = checkbox.id;
    const visual = element('span'); visual.innerHTML = materialIcon(item.material);
    const quantity = element('div', 'quantity-control');
    const less = element('button'); less.innerHTML = icon('minus'); less.disabled = item.quantity <= 1;
    less.setAttribute('aria-label', `${t('action.less')} · ${cls(item.material)}`);
    less.onclick = () => updateItem(item.id, {quantity: item.quantity - 1});
    const more = element('button'); more.innerHTML = icon('plus'); more.disabled = item.quantity >= 99;
    more.setAttribute('aria-label', `${t('action.more')} · ${cls(item.material)}`);
    more.onclick = () => updateItem(item.id, {quantity: item.quantity + 1});
    quantity.append(less, element('span', '', item.quantity), more);
    const remove = element('button', 'icon-button'); remove.innerHTML = icon('trash');
    remove.setAttribute('aria-label', `${t('action.remove')} · ${cls(item.material)}`);
    remove.onclick = () => savePlan(items.filter(entry => entry.id !== item.id));
    row.append(checkbox, visual, label, quantity, remove);
    return row;
  }));
}
function renderRecommendations() {
  const needed = [...new Set(readPlan().filter(item => !item.done).map(item => item.material))];
  const result = $('recommendations');
  result.replaceChildren();
  $('stopCount').textContent = '0';
  recommended = [];
  if (!needed.length) {
    result.innerHTML = `<div class="panel empty-state"><span>${icon(readPlan().length ? 'check' : 'route')}</span><p>${t(readPlan().length ? 'plan.done' : 'plan.wait')}</p></div>`;
    return;
  }
  if (!points) {
    result.innerHTML = `<div class="notice ${planLoadFailed ? 'error' : ''}">${t(planLoadFailed ? 'network.error' : 'map.loading')}</div>`;
    if (planLoadFailed) {
      const retry = element('button', 'button secondary', t('action.retry')); retry.onclick = loadPlanLocations; result.append(retry);
    }
    return;
  }
  const {stops, missing} = recommendStops(needed);
  recommended = stops;
  $('stopCount').textContent = stops.length;
  const remaining = new Set(needed);
  stops.forEach((point, index) => {
    const section = element('div', 'recommended-stop');
    section.append(element('span', 'stop-number', index + 1));
    const covered = point.types.filter(type => remaining.delete(type));
    const card = pointCard(point, {covered});
    const showOnMap = element('a', 'text-link', t('map.onMap'));
    showOnMap.href = '/map?point=' + encodeURIComponent(point.id);
    card.querySelector('.location-actions').append(showOnMap);
    section.append(card); result.append(section);
  });
  if (missing.length) result.append(element('p', 'notice', `${t('plan.missing')} · ${missing.map(cls).join(', ')}`));
  result.append(element('p', 'page-footnote', t('plan.confirm')));
}
function renderPlan() { renderItems(); renderRecommendations(); }
$('planForm').onsubmit = event => {
  event.preventDefault();
  if (!MATERIALS.includes($('planMaterial').value)) {
    toast(t('plan.choose'), true); $('planMaterial').focus(); return;
  }
  if (addPlanItem($('planMaterial').value)) $('planMaterial').value = '';
  $('planMaterial').focus();
};
$('clearCompleted').onclick = () => savePlan(readPlan().filter(item => !item.done));
$('exportPlan').onclick = () => {
  const items = readPlan();
  if (!items.length) return;
  const columns = LANG === 'ru'
    ? ['Материал', 'Количество', 'Сдано', 'Пункт', 'Адрес', 'Широта', 'Долгота', 'Карточка 2ГИС']
    : ['Material', 'Quantity', 'Dropped off', 'Location', 'Address', 'Latitude', 'Longitude', '2GIS listing'];
  const rows = items.map(item => {
    const stop = recommended.find(point => point.types.includes(item.material));
    return [cls(item.material), item.quantity, item.done ? 1 : 0, stop?.name || '', stop?.address || '', stop?.lat ?? '', stop?.lon ?? '', stop?.url || ''];
  });
  const csvCell = value => {
    let text = String(value);
    if (/^[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const csv = '\uFEFF' + [columns, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a'); link.href = url; link.download = 'TrashScan-plan.csv'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
async function loadPlanLocations() {
  planLoadFailed = false;
  renderRecommendations();
  try { points = await getLocations(); }
  catch (_) { planLoadFailed = true; }
  renderRecommendations();
}
document.addEventListener('planchange', renderPlan);
document.addEventListener('langchange', renderPlan);
document.addEventListener('favoriteschange', renderRecommendations);
window.addEventListener('pageshow', renderPlan);
renderPlan();
loadPlanLocations();
