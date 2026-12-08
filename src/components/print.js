// Renders document models as HTML and prints them, or exports them to PDF via jsPDF.
import { esc } from '../utils/format.js';
import { loadScript } from '../utils/dom.js';
import { toast, handleError } from './ui.js';
import { t, td } from '../i18n/i18n.js';

const nl2br = (s) => esc(s).replace(/\n/g, '<br>');

/** The stamp text may already be translated by the document model. */
const isVoid = (doc) => doc.stamp === 'CANCELLED' || doc.stamp === td('CANCELLED');

// Row-number columns are hidden in the narrow on-screen preview (never in print/PDF).
const colClass = (c) => [c?.align === 'right' ? 'r' : '', c?.label === '#' ? 'doc-num' : ''].filter(Boolean).join(' ');

export function docHTML(doc) {
  const b = doc.business;
  return `<article class="doc ${doc.landscape ? 'doc-landscape' : ''}">
    <header class="doc-head">
      <div class="doc-biz">
        ${b.logo ? `<img class="doc-logo" src="${b.logo}" alt="">` : ''}
        <div><div class="doc-biz-name">${esc(b.name)}</div>${b.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
      </div>
      <div class="doc-title"><h1>${esc(doc.title)}</h1>${doc.number ? `<div class="doc-number">${esc(doc.number)}</div>` : ''}</div>
    </header>
    <section class="doc-info">
      ${doc.party ? `<div class="doc-party"><div class="doc-label">${esc(doc.party.heading)}</div>${doc.party.lines.map((l, i) => `<div class="${i === 0 ? 'strong' : ''}">${esc(l)}</div>`).join('')}</div>` : '<div></div>'}
      <table class="doc-meta">${doc.meta.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>
    </section>
    <table class="doc-table">
      <thead><tr>${doc.table.columns.map((c) => `<th class="${colClass(c)}">${esc(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${doc.table.rows.map((r) => `<tr>${r.map((cell, i) => `<td class="${colClass(doc.table.columns[i])}">${nl2br(cell)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${doc.table.columns.length}">${t('No records.')}</td></tr>`}</tbody>
    </table>
    ${doc.totals.length ? `<table class="doc-totals">${doc.totals.map(([k, v, o = {}]) => `<tr class="${o.bold ? 'strong' : ''} ${o.big ? 'big' : ''}"><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
    ${doc.stamp ? `<div class="doc-stamp ${isVoid(doc) ? 'void' : ''}">${esc(doc.stamp)}</div>` : ''}
    ${doc.sections.map((s) => `<section class="doc-section"><div class="doc-label">${esc(s.heading)}</div><p>${nl2br(s.text)}</p></section>`).join('')}
    ${doc.footer ? `<footer class="doc-footer">${nl2br(doc.footer)}</footer>` : ''}
  </article>`;
}

/** Print a document model (or raw HTML) using the browser print dialog. */
export function printDoc(docOrHtml) {
  const root = document.getElementById('print-root');
  root.innerHTML = typeof docOrHtml === 'string' ? docOrHtml : docHTML(docOrHtml);
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    root.innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  // Wait for images (logo) before printing.
  const imgs = [...root.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))).filter(Boolean);
  Promise.all(imgs).then(() => setTimeout(() => { window.print(); setTimeout(done, 1000); }, 50));
}

async function loadPdfLibs() {
  await loadScript('vendor/jspdf.umd.min.js');
  await loadScript('vendor/jspdf.plugin.autotable.min.js');
  return window.jspdf.jsPDF;
}

/** Convert characters Helvetica (WinAnsi) can't encode, so PDFs never show garbage. */
const pdfSafe = (s) => String(s ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/·/g, '-').replace(/×/g, 'x').replace(/[^\x00-\xFF]/g, '?');

/** Build a jsPDF document from a document model. */
export async function buildPdf(doc) {
  const JsPDF = await loadPdfLibs();
  const pdf = new JsPDF({ unit: 'mm', format: 'a4', orientation: doc.landscape ? 'landscape' : 'portrait' });
  const W = pdf.internal.pageSize.getWidth();
  const H = pdf.internal.pageSize.getHeight();
  const M = 15;
  const ink = [15, 23, 42], muted = [100, 116, 139], primary = [79, 70, 229], line = [226, 232, 240];
  let y = M;

  // Header: logo + business info (left), title (right)
  let textX = M;
  if (doc.business.logo) {
    try { pdf.addImage(doc.business.logo, 'PNG', M, y, 18, 18); textX = M + 22; } catch { /* ignore bad logo */ }
  }
  pdf.setTextColor(...ink).setFont('helvetica', 'bold').setFontSize(13).text(pdfSafe(doc.business.name), textX, y + 5);
  pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...muted);
  let by = y + 10;
  for (const l of doc.business.lines) { const wrapped = pdf.splitTextToSize(pdfSafe(l), W / 2 - 10); pdf.text(wrapped, textX, by); by += 4 * wrapped.length; }
  pdf.setFont('helvetica', 'bold').setFontSize(18).setTextColor(...primary).text(pdfSafe(doc.title), W - M, y + 6, { align: 'right' });
  if (doc.number) pdf.setFontSize(10).setTextColor(...ink).text(pdfSafe(doc.number), W - M, y + 12, { align: 'right' });
  y = Math.max(by, y + 20) + 4;
  pdf.setDrawColor(...line).line(M, y, W - M, y);
  y += 7;

  // Party (left) + meta (right)
  const top = y;
  if (doc.party) {
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...muted).text(pdfSafe(doc.party.heading.toUpperCase()), M, y);
    y += 5;
    doc.party.lines.forEach((l, i) => {
      pdf.setFont('helvetica', i === 0 ? 'bold' : 'normal').setFontSize(i === 0 ? 10.5 : 9).setTextColor(...ink);
      const wrapped = pdf.splitTextToSize(pdfSafe(l), W / 2 - 15);
      pdf.text(wrapped, M, y);
      y += 4.6 * wrapped.length;
    });
  }
  let my = top;
  for (const [k, v] of doc.meta) {
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...muted).text(pdfSafe(k), W - M - 62, my);
    pdf.setFont('helvetica', 'bold').setTextColor(...ink).text(pdfSafe(v), W - M, my, { align: 'right' });
    my += 5.2;
  }
  y = Math.max(y, my) + 4;

  // Items table
  const colStyles = {};
  doc.table.columns.forEach((c, i) => { colStyles[i] = { halign: c.align === 'right' ? 'right' : 'left', ...(typeof c.w === 'number' ? { cellWidth: c.w } : {}) }; });
  pdf.autoTable({
    startY: y, margin: { left: M, right: M },
    head: [doc.table.columns.map((c) => pdfSafe(c.label))],
    body: doc.table.rows.map((r) => r.map(pdfSafe)),
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.4, textColor: ink, lineColor: line, lineWidth: 0.1 },
    headStyles: { fillColor: [238, 242, 255], textColor: primary, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: colStyles,
  });
  y = pdf.lastAutoTable.finalY + 6;

  // Totals
  if (doc.totals.length) {
    if (y + doc.totals.length * 6 > H - 25) { pdf.addPage(); y = M; }
    for (const [k, v, o = {}] of doc.totals) {
      pdf.setFont('helvetica', o.bold ? 'bold' : 'normal').setFontSize(o.big ? 11 : 9.5).setTextColor(...(o.big ? primary : ink));
      pdf.text(pdfSafe(k), W - M - 70, y);
      pdf.text(pdfSafe(v), W - M, y, { align: 'right' });
      y += o.big ? 7 : 5.5;
    }
    y += 2;
  }

  if (doc.stamp) {
    pdf.setFont('helvetica', 'bold').setFontSize(22).setTextColor(...(isVoid(doc) ? [220, 38, 38] : [22, 163, 74]));
    pdf.text(pdfSafe(doc.stamp), M, y - 4);
  }

  // Sections
  for (const s of doc.sections) {
    const wrapped = pdf.splitTextToSize(pdfSafe(s.text), W - 2 * M);
    if (y + 8 + wrapped.length * 4.2 > H - 20) { pdf.addPage(); y = M; }
    pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...muted).text(pdfSafe(s.heading.toUpperCase()), M, y);
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...ink).text(wrapped, M, y + 5);
    y += 8 + wrapped.length * 4.2;
  }

  // Footer on every page
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...muted);
    if (doc.footer) pdf.text(pdf.splitTextToSize(pdfSafe(doc.footer), W - 2 * M - 30), M, H - 10);
    pdf.text(pdfSafe(t('Page {i} of {n}', { i, n: pages })), W - M, H - 10, { align: 'right' });
  }
  return pdf;
}

/** Export a document model as a downloaded PDF file. */
export async function exportPdf(doc) {
  const close = toast(t('Generating PDF…'), { type: 'info', duration: 0 });
  try {
    const pdf = await buildPdf(doc);
    pdf.save(doc.filename || 'document.pdf');
    close();
    toast(t('PDF downloaded'));
  } catch (e) {
    close();
    handleError(new Error(navigator.onLine ? t('Could not generate the PDF. ') : t('Could not generate the PDF. If this is the first use, connect once so the PDF library can be cached.')));
    console.error(e);
  }
}

/**
 * True when the browser can share files through the system share sheet
 * (Chrome on Android, Safari on iPhone/iPad, recent desktop Chrome/Edge/Safari).
 */
export function canSharePdf() {
  try {
    return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['%PDF'], 'test.pdf', { type: 'application/pdf' })] }));
  } catch {
    return false;
  }
}

/**
 * Build the PDF and open the system share sheet (WhatsApp, Telegram, e-mail, Drive…) with the
 * file attached. Browsers only allow sharing right after a tap; if building the PDF took too
 * long, a "Share now" button is shown so one more tap opens the share sheet.
 */
export async function sharePdf(doc, { text = '' } = {}) {
  const close = toast(t('Generating PDF…'), { type: 'info', duration: 0 });
  let file;
  try {
    const pdf = await buildPdf(doc);
    file = new File([pdf.output('blob')], doc.filename || 'document.pdf', { type: 'application/pdf' });
    close();
  } catch (e) {
    close();
    handleError(new Error(navigator.onLine ? t('Could not generate the PDF. ') : t('Could not generate the PDF. If this is the first use, connect once so the PDF library can be cached.')));
    console.error(e);
    return;
  }
  const data = { files: [file], title: file.name, ...(text ? { text } : {}) };
  const share = async () => {
    try {
      await navigator.share(data);
    } catch (e) {
      if (e?.name === 'AbortError') return; // the user closed the share sheet
      if (e?.name === 'NotAllowedError') {
        toast(t('PDF is ready.'), { type: 'info', duration: 15000, action: { label: t('Share now'), onClick: () => { navigator.share(data).catch((err) => { if (err?.name !== 'AbortError') handleError(new Error(t('Could not share the PDF. Use the PDF button to download it instead.'))); }); } } });
        return;
      }
      handleError(new Error(t('Could not share the PDF. Use the PDF button to download it instead.')));
    }
  };
  await share();
}
