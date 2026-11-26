const video = $('video');
const canvas = document.createElement('canvas');
const context = canvas.getContext('2d');
const MIN_FRAME_INTERVAL_MS = 180;
const REQUEST_TIMEOUT_MS = 8000;
let session = null, last = null, cameraError = '';
let lastAddedFrame = null;
const scoreRows = MATERIALS.map(material => {
  const row = element('div', 'score-row');
  row.dataset.material = material;
  row.innerHTML = `<div class="score-label"><span>${icon(MATERIAL_ICONS[material])}<span></span></span><output>—</output></div><div class="meter"><i></i></div>`;
  $('scores').append(row);
  return {material, row, name: row.querySelector('.score-label span span'), bar: row.querySelector('.meter i'), percent: row.querySelector('output')};
});
$('toggle').onclick = async () => {
  if (session) return stopCamera();
  const camera = {stream: null, request: null, timer: null, busy: true};
  session = camera; cameraError = ''; renderCamera();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera unavailable');
    camera.stream = await navigator.mediaDevices.getUserMedia({video: {width: {ideal: 640}, facingMode: 'environment'}, audio: false});
    if (session !== camera) { camera.stream.getTracks().forEach(track => track.stop()); return; }
    video.srcObject = camera.stream;
    await video.play();
    if (session === camera) {
      camera.busy = false; renderCamera(); captureFrame(camera);
      camera.stream.getVideoTracks()[0].addEventListener('ended', stopCamera, {once: true});
    }
  } catch (_) {
    if (session === camera) { stopCamera(); cameraError = 'live.denied'; renderCamera(); }
  }
};
function stopCamera() {
  const camera = session;
  session = null;
  clearTimeout(camera?.timer);
  camera?.request?.abort();
  camera?.stream?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  last = null; cameraError = ''; lastAddedFrame = null;
  renderCamera();
}
async function captureFrame(camera) {
  if (session !== camera) return;
  const start = performance.now();
  let interval = MIN_FRAME_INTERVAL_MS;
  const request = new AbortController();
  camera.request = request;
  const timeout = setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS);
  try {
    canvas.width = 320;
    canvas.height = Math.max(1, Math.round(320 * video.videoHeight / video.videoWidth));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .8));
    if (session !== camera) return;
    if (!blob) throw new Error('Capture unavailable');
    const form = new FormData(); form.append('file', blob, 'frame.jpg');
    const response = await fetch('/predict?live=1', {method: 'POST', body: form, signal: request.signal});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    if (session !== camera) return;
    last = {...result, ms: Math.round(performance.now() - start), frameId: start};
    cameraError = ''; renderCamera();
  } catch (_) {
    if (session !== camera) return;
    interval = 900; last = null; cameraError = 'live.error'; renderCamera();
  } finally {
    clearTimeout(timeout); camera.request = null;
    if (session === camera) camera.timer = setTimeout(() => captureFrame(camera), Math.max(0, interval - (performance.now() - start)));
  }
}
function renderCamera() {
  const top = last && !last.uncertain ? last.label : null;
  $('cameraOff').hidden = Boolean(session?.stream);
  $('cameraStatus').textContent = t(session ? 'live.on' : 'live.off');
  $('cameraStatus').classList.toggle('warning', !session);
  $('toggleLabel').textContent = t(session ? 'live.stop' : 'live.start');
  $('toggle').disabled = Boolean(session?.busy);
  const label = top ? cls(top) : t(last ? 'res.unsure' : session ? 'live.wait' : 'live.off');
  if ($('label').textContent !== label) $('label').textContent = label;
  $('resultIcon').innerHTML = icon(top ? MATERIAL_ICONS[top] : 'scan');
  $('resultIcon').dataset.material = top || '';
  $('topResult').classList.toggle('uncertain', Boolean(last?.uncertain));
  $('cameraMaterial').textContent = last ? label : '';
  $('timing').textContent = last ? `${last.ms} ms` : '';
  $('cameraError').hidden = !cameraError;
  $('cameraError').textContent = cameraError ? t(cameraError) : '';
  $('liveAdd').disabled = !top || lastAddedFrame === last?.frameId;
  $('freezeFrame').disabled = !session?.stream;
  for (const {material, row, name, bar, percent} of scoreRows) {
    const value = last ? Math.round((last.probs[material] || 0) * 100) : 0;
    row.classList.toggle('leading', material === top);
    name.textContent = cls(material); bar.style.width = `${value}%`; percent.textContent = last ? `${value}%` : '—';
  }
  $('liveGuide').hidden = !top;
  if (top) $('liveGuide').innerHTML = preparation(top);
}
$('liveAdd').onclick = () => {
  if (!last || last.uncertain || lastAddedFrame === last.frameId) return;
  if (addPlanItem(last.label)) { lastAddedFrame = last.frameId; renderCamera(); }
};
$('freezeFrame').onclick = () => {
  if (!session?.stream) return;
  try {
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    sessionStorage.setItem('trashscan.capture', canvas.toDataURL('image/jpeg', .9));
    stopCamera(); location.href = '/?capture=1';
  } catch (_) { toast(t('storage.error'), true); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });
document.addEventListener('langchange', renderCamera);
window.addEventListener('pagehide', stopCamera);
renderCamera();
