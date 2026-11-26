let guideCounts = {};
function renderGuides() {
  $('guideGrid').replaceChildren(...MATERIALS.map(material => {
    const card = element('article', 'guide-card');
    const count = guideCounts[material];
    card.innerHTML = `<div class="guide-card-header">${materialIcon(material)}<span class="small-label">${count == null ? '' : t('guide.locations', {count})}</span></div><h2>${esc(cls(material))}</h2><p>${esc(guideSteps(material)[0])}</p><button class="text-link">${t('guide.detail')}${icon('arrow-up-right')}</button>`;
    card.querySelector('button').onclick = () => openGuide(material);
    return card;
  }));
}
document.addEventListener('langchange', renderGuides);
renderGuides();
getLocations().then(points => { guideCounts = materialCounts(points); renderGuides(); }).catch(() => {});
