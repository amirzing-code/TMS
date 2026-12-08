import { NAV } from '../app/nav.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/format.js';
import { pageHeader, options } from '../components/ui.js';
import { t, getLang, LANGUAGES } from '../i18n/i18n.js';

const TONES = ['primary', 'info', 'violet', 'success', 'warning', 'cyan', 'primary', 'success', 'warning', 'info', 'neutral', 'neutral'];

export async function render(el) {
  el.innerHTML = `
    ${pageHeader({ title: t('More'), subtitle: t('All modules') })}
    <div class="more-grid">${NAV.map((n, i) => `<a class="more-tile" href="${n.href}"><span class="stat-icon tone-${TONES[i]}">${icon(n.icon, 20)}</span><span>${esc(t(n.label))}</span></a>`).join('')}</div>
    <div class="card card-pad mt-4 row-between" style="gap:12px;flex-wrap:wrap">
      <label class="label row" for="more-lang" style="margin:0">${icon('languages', 18)}<span>Language / Bahasa</span></label>
      <select id="more-lang" style="width:auto">${options(LANGUAGES, getLang())}</select>
    </div>`;
  el.querySelector('#more-lang').addEventListener('change', async (e) => {
    const { setLanguage } = await import('../app/main.js');
    setLanguage(e.target.value);
  });
}
