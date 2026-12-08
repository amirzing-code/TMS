import { NAV } from '../app/nav.js';
import { icon } from '../utils/icons.js';
import { esc } from '../utils/format.js';
import { pageHeader } from '../components/ui.js';

const TONES = ['primary', 'info', 'violet', 'success', 'warning', 'cyan', 'primary', 'success', 'warning', 'info', 'neutral', 'neutral'];

export async function render(el) {
  el.innerHTML = `
    ${pageHeader({ title: 'More', subtitle: 'All modules' })}
    <div class="more-grid">${NAV.map((n, i) => `<a class="more-tile" href="${n.href}"><span class="stat-icon tone-${TONES[i]}">${icon(n.icon, 20)}</span><span>${esc(n.label)}</span></a>`).join('')}</div>`;
}
