let statsData = null;
function drawBars(container, rows, percent = false) {
  container.replaceChildren();
  if (!rows.length) { container.append(element('p', 'muted', t('stats.empty'))); return; }
  const maximum = percent ? 100 : Math.max(1, ...rows.map(row => row.value));
  for (const {material, value, count} of rows) {
    const row = element('div'); row.dataset.material = material;
    const label = percent ? `${Math.round(value)}% · n=${count}` : value;
    row.innerHTML = `<div class="data-bar-label"><span>${icon(MATERIAL_ICONS[material])}${esc(cls(material))}</span><strong>${label}</strong></div><div class="meter"><i style="width:${value / maximum * 100}%"></i></div>`;
    container.append(row);
  }
}
function renderStats() {
  if (!statsData) return;
  const data = statsData;
  $('statTotal').textContent = data.total.toLocaleString(LANG);
  $('statUsers').textContent = data.users;
  $('statAgreement').textContent = data.accuracy == null ? '—' : Math.round(data.accuracy * 100) + '%';
  drawBars($('classChart'), Object.entries(data.by_class).filter(([material]) => MATERIALS.includes(material)).sort((a, b) => b[1] - a[1]).map(([material, value]) => ({material, value})));
  drawBars($('agreementChart'), Object.entries(data.acc_by_pred).filter(([material]) => MATERIALS.includes(material)).map(([material, value]) => ({material, value: value.acc * 100, count: value.n})), true);
  $('confusions').replaceChildren(...data.confusions.map(([pair, count]) => {
    const [predicted, actual] = pair.split('>');
    const row = element('div', 'confusion-row');
    row.innerHTML = `<span>${esc(cls(predicted))}${icon('arrow-right')}${esc(cls(actual))}</span><strong>${count}</strong>`;
    return row;
  }));
  if (!data.confusions.length) $('confusions').append(element('p', 'muted', t('stats.empty')));
  const days = Object.entries(data.daily).slice(-14);
  const maximum = Math.max(1, ...days.map(([, count]) => count));
  $('activityChart').replaceChildren(...days.map(([date, count]) => {
    const column = element('div', 'activity-column');
    const height = 160 * count / maximum;
    const label = new Intl.DateTimeFormat(LANG === 'ru' ? 'ru-RU' : 'en-GB', {day: '2-digit', month: '2-digit'}).format(new Date(date + 'T12:00:00'));
    column.innerHTML = `<span>${count}</span><i style="height:${height}px"></i><span>${label}</span>`;
    column.title = `${date} · ${count}`;
    return column;
  }));
  if (!days.length) $('activityChart').append(element('p', 'muted', t('stats.empty')));
}
async function loadStats() {
  $('refreshStats').disabled = true;
  $('statsError').hidden = true;
  try {
    const response = await fetch('/api/stats', {cache: 'no-cache'});
    if (!response.ok) throw new Error('Stats unavailable');
    statsData = await response.json(); renderStats();
  } catch (_) {
    $('statsError').textContent = t('network.error'); $('statsError').hidden = false;
  } finally { $('refreshStats').disabled = false; }
}
$('refreshStats').onclick = loadStats;
document.addEventListener('langchange', renderStats);
loadStats();
