// Lazy Chart.js wrapper with theme-aware colours.
import { loadScript } from '../utils/dom.js';
import { money } from '../utils/format.js';
import { t } from '../i18n/i18n.js';

const live = new Set();
export const PALETTE = ['#4F46E5', '#16A34A', '#F59E0B', '#DC2626', '#0EA5E9', '#8B5CF6', '#EC4899', '#14B8A6', '#64748B', '#84CC16'];

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/**
 * Render a chart into a canvas. spec: { type, labels, datasets:[{label,data}], indexAxis, money }
 */
export async function renderChart(canvas, spec) {
  // Clean up charts whose canvases were removed by a page re-render.
  for (const c of live) if (!c.canvas || !c.canvas.isConnected) { c.destroy(); live.delete(c); }
  try {
    await loadScript('vendor/chart.umd.min.js');
  } catch {
    canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: t('Chart unavailable offline until the app has been loaded online once.') }));
    return null;
  }
  if (!canvas.isConnected) return null;
  const Chart = window.Chart;
  const text = cssVar('--text-secondary') || '#64748B';
  const grid = cssVar('--border') || '#E2E8F0';
  Chart.defaults.font.family = "'Plus Jakarta Sans', system-ui, sans-serif";
  Chart.defaults.color = text;
  const round = spec.type === 'doughnut' || spec.type === 'pie';
  const isMoney = spec.money !== false;
  const datasets = spec.datasets.map((d, i) => {
    const color = d.color || PALETTE[i % PALETTE.length];
    if (round) return { ...d, backgroundColor: PALETTE, borderWidth: 2, borderColor: cssVar('--surface') || '#fff' };
    if (spec.type === 'line' || d.type === 'line') return { ...d, borderColor: color, backgroundColor: color + '22', fill: d.fill ?? false, tension: 0.35, pointRadius: 3, borderWidth: 2 };
    return { ...d, backgroundColor: color, borderRadius: 6, maxBarThickness: 36 };
  });
  const chart = new Chart(canvas, {
    type: spec.type,
    data: { labels: spec.labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      indexAxis: spec.indexAxis || 'x',
      animation: { duration: 400 },
      plugins: {
        legend: { display: datasets.length > 1 || round, position: round ? 'right' : 'bottom', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true, padding: 14 } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label || ctx.label}: ${isMoney ? money(ctx.parsed?.y ?? ctx.parsed?.x ?? ctx.parsed) : (ctx.parsed?.y ?? ctx.parsed?.x ?? ctx.parsed)}` } },
      },
      scales: round ? {} : {
        x: { grid: { display: spec.indexAxis === 'y', color: grid }, ticks: { callback: spec.indexAxis === 'y' && isMoney ? (v) => money(v, { symbol: false }) : undefined, maxRotation: 0, autoSkip: true } },
        y: { grid: { color: grid, display: spec.indexAxis !== 'y' }, beginAtZero: true, ticks: { callback: spec.indexAxis !== 'y' && isMoney ? (v) => money(v, { symbol: false }) : undefined } },
      },
    },
  });
  live.add(chart);
  return chart;
}
