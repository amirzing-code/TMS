import * as db from '../services/storage.js';
import { statCard, emptyState, badge } from '../components/ui.js';
import { orderStatusBadge, dueBadge } from '../components/badges.js';
import { renderChart } from '../components/charts.js';
import { icon } from '../utils/icons.js';
import { esc, money, fmtDate, fmtMonth, number, initials } from '../utils/format.js';
import { today, startOfMonth, endOfMonth, lastMonths, daysBetween } from '../utils/date.js';
import { summary, totalOutstanding, monthlySeries, orderFinance } from '../services/financial.js';
import { ACTIVE_STATUSES, IN_PRODUCTION, isOverdue, orderSummaryText } from '../services/order.js';
import { recentCustomers } from '../services/customer.js';
import { backupStatus } from '../services/backup.js';
import { t, td } from '../i18n/i18n.js';

const custName = (o) => db.getById('customers', o.customerId)?.name || o.customerSnapshot?.name || t('Unknown');

function orderRow(o, end = '') {
  return `<a class="list-item" href="#/orders/${o.id}">
    <div class="avatar">${esc(initials(custName(o)))}</div>
    <div class="list-main"><div class="list-title">${esc(o.number)} · ${esc(custName(o))}</div><div class="list-sub">${esc(orderSummaryText(o))}</div></div>
    <div class="list-end">${end}</div></a>`;
}

export async function render(el) {
  const orders = db.getAll('orders');
  const day = today();
  const month = summary(startOfMonth(day), endOfMonth(day));
  const active = orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const inProd = orders.filter((o) => IN_PRODUCTION.includes(o.status));
  const ready = orders.filter((o) => o.status === 'ready').sort((a, b) => (a.readyDate || a.dueDate || '').localeCompare(b.readyDate || b.dueDate || ''));
  const overdue = orders.filter((o) => isOverdue(o));
  const outstanding = totalOutstanding();
  const name = db.getSettings().business.name;
  const hour = new Date().getHours();
  const greet = hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening');

  // Deadlines: open orders with a due date within 7 days or overdue
  const open = orders.filter((o) => o.dueDate && !['ready', 'collected', 'cancelled'].includes(o.status));
  const groups = [
    { title: t('Overdue'), tone: 'danger', list: open.filter((o) => o.dueDate < day) },
    { title: t('Due today'), tone: 'warning', list: open.filter((o) => o.dueDate === day) },
    { title: t('Due tomorrow'), tone: 'warning', list: open.filter((o) => daysBetween(day, o.dueDate) === 1) },
    { title: t('Due within 7 days'), tone: 'info', list: open.filter((o) => { const d = daysBetween(day, o.dueDate); return d >= 2 && d <= 7; }) },
  ].filter((g) => g.list.length);
  groups.forEach((g) => g.list.sort((a, b) => a.dueDate.localeCompare(b.dueDate)));

  const recent = [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  const recentCust = recentCustomers().slice(0, 5);
  const bs = backupStatus();
  const isEmpty = !orders.length && !db.getAll('customers').length;

  el.innerHTML = `
    <div class="page-header">
      <div class="page-heading"><div><h1>${greet}</h1><p class="subtitle">${esc(td(name))} · ${fmtDate(day)}</p></div></div>
      <div class="page-actions">
        <a class="btn btn-secondary" href="#/customers?new=1">${icon('user-plus', 18)}<span>${t('New Customer')}</span></a>
        <a class="btn btn-primary" href="#/orders/new">${icon('plus', 18)}<span>${t('New Order')}</span></a>
      </div>
    </div>

    ${isEmpty ? `<div class="card card-pad mb-4"><div class="callout">${icon('sparkles', 20)}<div><p>${t('<strong>Welcome!</strong> Start by adding your shop details in <a href="#/settings">Settings</a>, review your <a href="#/catalog">Clothing Catalog</a> prices, then add your first customer and order.')}</p><p class="muted">${t('All data is stored on this device. Remember to back up regularly from <a href="#/backup">Backup &amp; Restore</a>.')}</p></div></div></div>` : ''}

    <div class="grid-cards">
      ${statCard({ label: t('Total Customers'), value: number(db.getAll('customers', { includeArchived: false }).length), iconName: 'users', tone: 'primary', href: '#/customers' })}
      ${statCard({ label: t('Active Orders'), value: number(active.length), iconName: 'clipboard-list', tone: 'info', href: '#/orders?status=active' })}
      ${statCard({ label: t('In Production'), value: number(inProd.length), iconName: 'scissors', tone: 'violet', href: '#/production' })}
      ${statCard({ label: t('Ready for Collection'), value: number(ready.length), iconName: 'package-check', tone: 'success', href: '#/orders?status=ready' })}
      ${statCard({ label: t('Overdue Orders'), value: number(overdue.length), iconName: 'triangle-alert', tone: overdue.length ? 'danger' : 'neutral', href: '#/orders?status=overdue' })}
      ${statCard({ label: t('Outstanding Payments'), value: money(outstanding), iconName: 'coins', tone: 'warning', href: '#/reports?r=outstanding' })}
      ${statCard({ label: t('Revenue This Month'), value: money(month.salesRevenue), iconName: 'trending-up', tone: 'primary', href: '#/reports?r=monthly', hint: t('Value of orders booked') })}
      ${statCard({ label: t('Received This Month'), value: money(month.paymentsReceived), iconName: 'wallet', tone: 'success', href: '#/payments', hint: t('Cash actually received') })}
    </div>

    ${ready.length ? `<div class="card ready-strip mt-4">
      <div class="card-header"><h2>${icon('package-check', 20)} ${t('Ready for Collection')} (${ready.length})</h2><a class="link" href="#/orders?status=ready">${t('View all')} ${icon('chevron-right', 16)}</a></div>
      <div class="list mt-2">${ready.slice(0, 5).map((o) => { const f = orderFinance(o); return orderRow(o, `${f.balance > 0 ? `<span class="strong text-danger">${t('{amount} due', { amount: money(f.balance) })}</span>` : badge(t('Paid'), 'success')}<span class="cell-sub">${t('Ready {date}', { date: fmtDate(o.readyDate || o.dueDate) })}</span>`); }).join('')}</div>
    </div>` : ''}

    <div class="grid-2col wide-left mt-4">
      <div class="card">
        <div class="card-header"><h2>${t('Recent Orders')}</h2><a class="link" href="#/orders">${t('View all')} ${icon('chevron-right', 16)}</a></div>
        ${recent.length ? `
          <div class="d-only"><div class="table-wrap mt-2"><table class="table">
            <thead><tr><th>${t('Order')}</th><th>${t('Customer')}</th><th>${t('Clothing')}</th><th>${t('Order Date')}</th><th>${t('Due')}</th><th class="r">${t('Total')}</th><th>${t('Status')}</th></tr></thead>
            <tbody>${recent.map((o) => `<tr class="clickable ${isOverdue(o) ? 'row-danger' : ''}" data-href="#/orders/${o.id}">
              <td class="cell-title">${esc(o.number)}</td><td>${esc(custName(o))}</td><td class="truncate" style="max-width:180px">${esc(orderSummaryText(o))}</td>
              <td class="nowrap">${fmtDate(o.orderDate)}</td><td class="nowrap">${fmtDate(o.dueDate)}</td><td class="r strong nowrap">${money(o.total)}</td><td>${orderStatusBadge(o.status)}</td></tr>`).join('')}</tbody>
          </table></div></div>
          <div class="m-only list mt-2">${recent.map((o) => orderRow(o, `<span class="strong">${money(o.total)}</span>${orderStatusBadge(o.status)}`)).join('')}</div>`
        : emptyState({ iconName: 'clipboard-list', title: t('No orders yet'), text: t('Create your first order to see it here.'), action: `<a class="btn btn-primary" href="#/orders/new">${t('New Order')}</a>` })}
      </div>

      <div class="card">
        <div class="card-header"><h2>${t('Upcoming Deadlines')}</h2><a class="link" href="#/production">${t('Production')} ${icon('chevron-right', 16)}</a></div>
        ${groups.length ? groups.map((g) => `<div class="deadline-group"><div class="dl-title text-${g.tone === 'info' ? 'muted' : g.tone}">${g.title} (${g.list.length})</div>
          <div class="list">${g.list.slice(0, 5).map((o) => orderRow(o, `${dueBadge(o)}<span class="cell-sub">${fmtDate(o.dueDate)}</span>`)).join('')}</div></div>`).join('')
        : emptyState({ iconName: 'calendar-clock', title: t('No upcoming deadlines'), text: t('Orders due in the next 7 days will appear here.') }).replace('class="empty"', 'class="empty sm"')}
      </div>
    </div>

    <div class="card mt-4">
      <div class="card-header"><h2>${t('Financial Overview')}</h2><a class="link" href="#/reports">${t('Reports')} ${icon('chevron-right', 16)}</a></div>
      <div class="card-body">
        <div class="fin-grid">
          <div class="fin-item"><span>${t('Revenue ({month})', { month: fmtMonth(day.slice(0, 7)) })}</span><strong>${money(month.salesRevenue)}</strong></div>
          <div class="fin-item"><span>${t('Payments Received')}</span><strong>${money(month.paymentsReceived)}</strong></div>
          <div class="fin-item"><span>${t('Outstanding (all)')}</span><strong class="text-warning">${money(outstanding)}</strong></div>
          <div class="fin-item"><span>${t('Expenses')}</span><strong>${money(month.expenses)}</strong></div>
          <div class="fin-item"><span>${t('Net Cash Flow')}</span><strong class="${month.netCashFlow < 0 ? 'text-danger' : 'text-success'}">${money(month.netCashFlow)}</strong></div>
        </div>
        <div class="chart-box mt-4"><canvas id="fin-chart" aria-label="${t('Monthly revenue, payments and expenses chart')}" role="img"></canvas></div>
      </div>
    </div>

    <div class="grid-2col mt-4">
      <div class="card">
        <div class="card-header"><h2>${t('Recently Viewed Customers')}</h2><a class="link" href="#/customers">${t('All customers')} ${icon('chevron-right', 16)}</a></div>
        ${recentCust.length ? `<div class="list mt-2">${recentCust.map((c) => `<a class="list-item" href="#/customers/${c.id}"><div class="avatar">${esc(initials(c.name))}</div><div class="list-main"><div class="list-title">${esc(c.name)}</div><div class="list-sub">${esc([c.code, c.phone].filter(Boolean).join(' · '))}</div></div>${icon('chevron-right', 18)}</a>`).join('')}</div>`
        : emptyState({ iconName: 'users', title: t('No recent customers'), text: t('Customers you open will be listed here for quick access.') }).replace('class="empty"', 'class="empty sm"')}
      </div>
      <div class="card">
        <div class="card-header"><h2>${t('Backup Status')}</h2><a class="link" href="#/backup">${esc(t('Backup & Restore'))} ${icon('chevron-right', 16)}</a></div>
        <div class="card-body">
          <div class="callout ${bs.level === 'ok' ? 'callout-success' : bs.level === 'none' ? 'callout-neutral' : bs.level === 'danger' ? 'callout-danger' : 'callout-warning'}">${icon(bs.level === 'ok' ? 'circle-check' : 'hard-drive', 20)}
            <div><p><strong>${bs.last ? t('Last backup: {date}', { date: fmtDate(bs.last) }) : t('No backup yet')}</strong></p>
            <p class="muted">${bs.last ? `${bs.days === 0 ? t('Today') : t('{n} day(s) ago', { n: bs.days })}. ` : ''}${t('Your data is stored only in this browser. Download a backup regularly and keep it somewhere safe.')}</p></div></div>
        </div>
      </div>
    </div>`;

  el.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-href]');
    if (tr) location.hash = tr.dataset.href;
  });

  const months = lastMonths(6);
  const s = monthlySeries(months);
  renderChart(el.querySelector('#fin-chart'), {
    type: 'bar', labels: months.map(fmtMonth),
    datasets: [
      { label: t('Revenue'), data: s.revenue },
      { label: t('Payments Received'), data: s.received, color: '#16A34A' },
      { label: t('Expenses'), data: s.expenses, color: '#F59E0B' },
      { label: t('Net Cash Flow'), data: s.net, type: 'line', color: '#0EA5E9' },
    ],
  });
}
