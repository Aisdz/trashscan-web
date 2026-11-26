let selectedFile = null;
let previewUrl = null;
let request = null;
let generation = 0;
let result = null;
let feedbackUid = null;
let feedbackKey = '';
let feedbackBusy = false;
let errorKey = '';
let counts = {};
let previewUnavailable = false;

function showError(key) {
  errorKey = key;
  $('scanError').hidden = !key;
  $('scanError').textContent = key ? t(key) : '';
}
function resetResult() {
  result = null;
  feedbackUid = null;
  feedbackKey = '';
  feedbackBusy = false;
  $('results').hidden = true;
  $('resultEmpty').hidden = false;
  $('scanLoading').hidden = true;
  $('feedbackActions').hidden = false;
  $('feedbackPicker').hidden = true;
  $('feedbackNotice').textContent = '';
  $('feedbackCorrect').disabled = $('feedbackWrong').disabled = false;
}
function chooseFile(file) {
  if (!file) return;
  const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|heic|heif|gif)$/i.test(file.name);
  if (!isImage) return showError('scan.invalid');
  if (file.size > 10 * 1024 * 1024) return showError('scan.tooLarge');
  generation += 1;
  request?.abort();
  request = null;
  selectedFile = file;
  previewUnavailable = false;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $('preview').src = previewUrl;
  $('preview').hidden = false;
  $('preview').alt = file.name;
  $('uploadEmpty').hidden = true;
  $('previewTag').hidden = false;
  $('previewName').textContent = file.name;
  $('clearFile').hidden = false;
  $('analyzeBtn').disabled = false;
  $('fileHint').textContent = `${(file.size / 1024 / 1024).toFixed(2)} MB · ${t('scan.photoHint')}`;
  showError('');
  resetResult();
}
$('preview').onerror = () => {
  previewUnavailable = true;
  $('preview').hidden = true;
  $('uploadEmpty').hidden = false;
  $('fileHint').textContent = t('scan.noPreview');
};
$('dropZone').onclick = () => $('fileInput').click();
$('dropZone').onkeydown = event => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); $('fileInput').click(); }
};
$('fileInput').onchange = event => { chooseFile(event.target.files[0]); event.target.value = ''; };
$('dropZone').ondragover = event => { event.preventDefault(); $('dropZone').classList.add('dragover'); };
$('dropZone').ondragleave = () => $('dropZone').classList.remove('dragover');
$('dropZone').ondrop = event => {
  event.preventDefault();
  $('dropZone').classList.remove('dragover');
  chooseFile(event.dataTransfer.files[0]);
};
document.addEventListener('paste', event => {
  if (event.target.closest('input,textarea,[contenteditable="true"]')) return;
  const image = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'));
  if (image) { event.preventDefault(); chooseFile(image.getAsFile()); }
});
$('clearFile').onclick = () => {
  generation += 1;
  request?.abort();
  request = selectedFile = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  $('preview').removeAttribute('src');
  $('preview').hidden = true;
  $('uploadEmpty').hidden = false;
  $('previewTag').hidden = $('clearFile').hidden = true;
  $('analyzeBtn').disabled = true;
  $('fileHint').textContent = t('scan.photoHint');
  showError(''); resetResult();
};

$('analyzeBtn').onclick = async () => {
  if (!selectedFile || request) return;
  const current = generation;
  const controller = new AbortController();
  request = controller;
  const timeout = setTimeout(() => controller.abort(), 120000);
  resetResult();
  $('resultEmpty').hidden = true;
  $('scanLoading').hidden = false;
  $('analyzeBtn').disabled = true;
  showError('');
  const form = new FormData();
  form.append('file', selectedFile);
  try {
    const response = await fetch('/predict', {method: 'POST', body: form, signal: controller.signal});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (current !== generation) return;
    result = data;
    feedbackUid = data.uid;
    $('planMaterial').innerHTML = materialOptions(data.uncertain ? '' : data.label);
    renderResult();
    const history = readStorage(HISTORY_KEY, []);
    const records = Array.isArray(history) ? history : [];
    persist(HISTORY_KEY, [{id: createLocalId(), material: data.label, confidence: data.confidence, uncertain: data.uncertain, time: Date.now()}, ...records].slice(0, 8));
    renderHistory();
  } catch (error) {
    if (current !== generation) return;
    showError(error.name === 'AbortError' ? 'scan.timeout' : 'scan.failed');
    $('resultEmpty').hidden = false;
  } finally {
    clearTimeout(timeout);
    if (current === generation) {
      request = null;
      $('scanLoading').hidden = true;
      $('analyzeBtn').disabled = !selectedFile;
    }
  }
};
function renderSelectedMaterial() {
  const material = $('planMaterial').value;
  $('scanGuide').hidden = !material;
  $('scanGuide').innerHTML = material ? preparation(material) : '';
  $('resultLocations').href = material ? `/map?type=${material}` : '/map';
}
function renderResult() {
  if (!result) return;
  const uncertain = Boolean(result.uncertain);
  $('results').hidden = false;
  $('resultEmpty').hidden = true;
  $('scanLoading').hidden = true;
  $('resultBadge').classList.toggle('warning', uncertain);
  $('resultBadge').textContent = t(uncertain ? 'scan.uncertain' : 'scan.detected');
  $('resultIcon').dataset.material = result.label;
  $('resultIcon').innerHTML = icon(uncertain ? 'search' : MATERIAL_ICONS[result.label]);
  $('resultLabel').textContent = uncertain ? t('res.unsure') : cls(result.label);
  const score = Math.round(result.confidence * 100);
  $('confPct').textContent = `${score}%`;
  $('confBar').style.width = `${score}%`;
  $('resultNote').hidden = !uncertain;
  $('resultNote').textContent = t('scan.uncertainText');
  $('topScores').innerHTML = (result.top3 || []).map(([material, probability]) => `<span class="top-score">${esc(cls(material))} · ${Math.round(probability * 100)}%</span>`).join('');
  renderSelectedMaterial();
  $('feedback').hidden = !result.uid;
  $('feedbackNotice').textContent = feedbackKey ? t(feedbackKey) : '';
}
$('planMaterial').onchange = renderSelectedMaterial;
$('addToPlan').onsubmit = event => {
  event.preventDefault();
  if (!MATERIALS.includes($('planMaterial').value)) {
    toast(t('plan.choose'), true); $('planMaterial').focus(); return;
  }
  addPlanItem($('planMaterial').value);
};
$('feedbackCorrect').onclick = () => submitFeedback({correct: true});
$('feedbackWrong').onclick = renderFeedbackPicker;
function renderFeedbackPicker() {
  $('feedbackActions').hidden = true;
  $('feedbackPicker').hidden = false;
  $('feedbackPicker').replaceChildren(...MATERIALS.map(material => {
    const button = element('button', '', cls(material));
    button.onclick = () => submitFeedback({label: material});
    button.disabled = feedbackBusy;
    return button;
  }));
  const skip = element('button', '', t('fb.skip'));
  skip.onclick = () => submitFeedback({skip: true});
  skip.disabled = feedbackBusy;
  $('feedbackPicker').append(skip);
}
async function submitFeedback(payload) {
  if (!feedbackUid || feedbackBusy) return;
  const current = generation;
  const uid = feedbackUid;
  feedbackBusy = true;
  document.querySelectorAll('#feedback button').forEach(button => { button.disabled = true; });
  try {
    const response = await fetch('/feedback', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({uid, ...payload})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (current !== generation) return;
    feedbackUid = null;
    feedbackKey = payload.skip ? 'fb.skipped' : 'fb.thanks';
    $('feedbackActions').hidden = $('feedbackPicker').hidden = true;
    if (payload.label) { $('planMaterial').value = payload.label; renderSelectedMaterial(); }
  } catch (_) {
    if (current !== generation) return;
    feedbackKey = 'fb.failed';
    document.querySelectorAll('#feedback button').forEach(button => { button.disabled = false; });
  } finally {
    if (current === generation) {
      feedbackBusy = false;
      $('feedbackNotice').textContent = t(feedbackKey);
    }
  }
}
function renderHistory() {
  const records = readStorage(HISTORY_KEY, []);
  const history = (Array.isArray(records) ? records : []).filter(item => MATERIALS.includes(item.material));
  $('recentSection').hidden = !history.length;
  $('recentScans').replaceChildren(...history.slice(0, 4).map(record => {
    const row = element('article', 'recent-card');
    const date = new Intl.DateTimeFormat(LANG === 'ru' ? 'ru-RU' : 'en-GB', {day: 'numeric', month: 'short'}).format(new Date(record.time));
    row.innerHTML = `${materialIcon(record.material)}<div><strong>${esc(record.uncertain ? t('res.unsure') : cls(record.material))}</strong><small>${date} · ${Math.round(record.confidence * 100)}%</small></div>`;
    if (!record.uncertain) {
      const button = element('button', 'icon-button');
      button.innerHTML = icon('plus');
      button.setAttribute('aria-label', `${t('plan.add')} · ${cls(record.material)}`);
      button.onclick = () => addPlanItem(record.material);
      row.append(button);
    }
    return row;
  }));
}
$('clearHistory').onclick = () => { if (persist(HISTORY_KEY, [])) renderHistory(); };
document.addEventListener('langchange', () => {
  $('planMaterial').innerHTML = materialOptions($('planMaterial').value);
  if (!$('feedbackPicker').hidden) renderFeedbackPicker();
  renderResult(); renderHistory(); renderMaterialCards($('materialCards'), counts);
  if (errorKey) showError(errorKey);
  if (previewUnavailable) $('fileHint').textContent = t('scan.noPreview');
});
renderHistory();
renderMaterialCards($('materialCards'));
getLocations().then(points => { counts = materialCounts(points); renderMaterialCards($('materialCards'), counts); }).catch(() => {});
if (new URLSearchParams(location.search).has('capture')) {
  try {
    const captured = sessionStorage.getItem('trashscan.capture');
    sessionStorage.removeItem('trashscan.capture');
    if (captured) {
      const [header, encoded] = captured.split(',');
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      chooseFile(new File([bytes], 'camera.jpg', {type: header.match(/:(.*?);/)[1]}));
    }
  } catch (_) { showError('scan.failed'); }
}
window.addEventListener('pagehide', () => { request?.abort(); if (previewUrl) URL.revokeObjectURL(previewUrl); });
