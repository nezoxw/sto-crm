// Аналитика владельца: выручка и количество выданных заказов, средний чек,
// распределение заказов по статусам, эффективность механиков, топ услуг и материалов.
// Период: конкретный месяц (по клику на столбец графика или через выбор месяца)
// либо произвольный диапазон дат. Выручка считается по выданным (completed) заказам.
import { api, buildQuery } from '../api.js';
import { bus } from '../store.js';
import {
  icon, esc, fmtMoney, fmtNum, fmtQty, fmtDate, monthLabel, monthShort, currentMonthKey, debounce, toast, plural,
} from '../ui.js';

export async function renderAnalytics(container) {
  let mode = 'month'; // 'month' | 'range'
  let month = currentMonthKey();
  let from = '';
  let to = '';
  let summary = null;
  let monthly = [];
  let seq = 0;
  let loading = false;

  container.innerHTML = '<div class="card loader-card">Загрузка…</div>';

  // ─────────────────────────── загрузка данных ───────────────────────────

  async function loadAll() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/analytics/monthly' + buildQuery({ months: 6 }));
      if (mySeq !== seq || !container.isConnected) return;
      monthly = data.months;
      // По умолчанию открываем последний месяц с выручкой, иначе текущий
      if (!summary) {
        const lastWithRevenue = [...monthly].reverse().find((m) => m.revenue > 0);
        if (mode === 'month' && lastWithRevenue) month = lastWithRevenue.month;
      }
      await loadSummary();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      container.innerHTML = `<div class="card empty-state"><h3>Не удалось загрузить аналитику</h3><p>${esc(err.message)}</p></div>`;
    }
  }

  async function loadSummary() {
    const mySeq = ++seq;
    loading = true;
    const query = mode === 'month' ? { month } : { from, to };
    try {
      const data = await api.get('/analytics/summary' + buildQuery(query));
      if (mySeq !== seq || !container.isConnected) return;
      summary = data;
      loading = false;
      paint();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      loading = false;
      toast(err.message, 'error');
    }
  }

  // ─────────────────────────── отрисовка ───────────────────────────

  function maxMonthlyRevenue() {
    return Math.max(1, ...monthly.map((m) => m.revenue));
  }

  function percent(part, total) {
    return total > 0 ? Math.round((part / total) * 100) : 0;
  }

  function paint() {
    const s = summary;
    const totalOrdersAll = s.status_counts.reduce((acc, x) => acc + x.count, 0);
    const maxRev = Math.max(1, ...s.by_mechanic.map((m) => m.revenue));
    const periodLabel = mode === 'month'
      ? monthLabel(month)
      : `${fmtDate(from)} — ${fmtDate(to)}`;
    const today = new Date();
    const maxDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const chartMax = maxMonthlyRevenue();
    const rangeReady = mode !== 'range' || (from && to);

    container.innerHTML = `
      <div class="page-head" style="margin-bottom:10px">
        <div>
          <div class="muted small">Период анализа</div>
          <div style="font-size:19px;font-weight:700;text-transform:capitalize">${esc(periodLabel)}</div>
        </div>
        <div class="page-actions">
          <div class="seg" id="an-mode">
            <button type="button" class="seg-btn ${mode === 'month' ? 'active' : ''}" data-mode="month">По месяцам</button>
            <button type="button" class="seg-btn ${mode === 'range' ? 'active' : ''}" data-mode="range">Произвольный период</button>
          </div>
          ${mode === 'month'
            ? `<input type="month" class="input" id="an-month" value="${esc(month)}" max="${esc(currentMonthKey())}" style="width:auto" aria-label="Месяц">`
            : `<input type="date" class="input" id="an-from" value="${esc(from)}" max="${esc(maxDate)}" style="width:auto" aria-label="Дата начала">
               <span class="muted">—</span>
               <input type="date" class="input" id="an-to" value="${esc(to)}" max="${esc(maxDate)}" style="width:auto" aria-label="Дата окончания">
               <button type="button" class="btn btn-primary btn-sm" data-action="apply-range">Показать</button>`}
        </div>
      </div>

      ${!rangeReady ? `<div class="hint-banner warn">${icon('alert', 17)}<span>Выберите дату начала и дату окончания периода, затем нажмите «Показать».</span></div>` : ''}

      <div class="kpi-grid">
        <div class="kpi kpi-primary">
          <div class="kpi-label">Выручка за период</div>
          <div class="kpi-value">${fmtMoney(s.revenue)}</div>
          <div class="kpi-sub">по выданным заказам · работ: ${fmtMoney(s.works_revenue)} · материалов: ${fmtMoney(s.materials_revenue)}</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Выдано заказов</div>
          <div class="kpi-value">${fmtNum(s.orders_count)}</div>
          <div class="kpi-sub">${esc(plural(s.orders_count, ['заказ-наряд', 'заказ-наряда', 'заказ-нарядов']))} закрыто в периоде</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Средний чек</div>
          <div class="kpi-value">${fmtMoney(s.avg_check)}</div>
          <div class="kpi-sub">выручка / количество выданных заказов</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">В работе сейчас</div>
          <div class="kpi-value">${fmtNum(s.active_orders)}</div>
          <div class="kpi-sub">${esc(plural(s.active_orders, ['активный заказ', 'активных заказа', 'активных заказов']))} в статусах до выдачи</div>
        </div>
      </div>

      <div class="card kpi-extra">
        <span>${icon('gift', 15)} Начислено бонусов: <b>${fmtNum(s.bonus_accrued)}</b></span>
        <span>${icon('gift', 15)} Оплачено бонусами: <b>${fmtMoney(s.bonus_redeemed)}</b></span>
        <span>${icon('box', 15)} Материалов мало: <b class="${s.low_stock_count > 0 ? 'stock-low' : ''}">${s.low_stock_count}</b>${s.low_stock_count > 0 ? ' <a href="#/warehouse" class="small">на склад →</a>' : ''}</span>
      </div>

      <div class="an-grid">
        <section class="card">
          <div class="card-head">
            <h2>Выручка по месяцам</h2>
            <span class="muted small">Нажмите на столбец, чтобы открыть месяц</span>
          </div>
          <div class="card-body">
            <div class="chart">
              ${monthly.map((m) => {
                const h = Math.round((m.revenue / chartMax) * 100);
                const active = mode === 'month' && m.month === month;
                return `<button type="button" class="bar-col ${active ? 'bar-active' : ''}" data-month="${esc(m.month)}" title="${esc(monthLabel(m.month))}: ${fmtMoney(m.revenue)}, ${m.orders_count} заказов">
                  <span class="bar-val">${m.revenue > 0 ? `${Math.round(m.revenue / 1000) > 0 ? `${fmtNum(Math.round(m.revenue / 1000))}к` : fmtNum(m.revenue)}` : '0'}</span>
                  <span class="bar-track"><span class="bar-fill" style="height:${Math.max(m.revenue > 0 ? 3 : 0, h)}%"></span></span>
                  <span class="bar-label">${esc(monthShort(m.month))}</span>
                  <span class="bar-sub">${m.orders_count} ${esc(plural(m.orders_count, ['заказ', 'заказа', 'заказов']))}</span>
                </button>`;
              }).join('')}
            </div>
            <div class="field-hint" style="margin-top:8px">Выручка = работы + материалы − оплачено бонусами. Учитываются только заказы со статусом «Выдан».</div>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Заказы по статусам</h2><span class="muted small">всего в системе: ${totalOrdersAll}</span></div>
          <div class="card-body status-list">
            ${s.status_counts.map((st) => {
              const pct = percent(st.count, totalOrdersAll);
              return `<div>
                <div class="status-row-top">
                  <span><span class="badge st-${esc(st.status)}">${esc(st.label)}</span></span>
                  <b>${st.count} <span class="muted small" style="font-weight:500">· ${pct}%</span></b>
                </div>
                <div class="meter"><div class="meter-fill st-bg-${esc(st.status)}" style="width:${pct}%"></div></div>
              </div>`;
            }).join('')}
          </div>
        </section>
      </div>

      <section class="card" style="margin-bottom:16px">
        <div class="card-head">
          <h2>Механики за период</h2>
          <span class="muted small">${esc(plural(s.by_mechanic.length, ['механик', 'механика', 'механиков']))} · выручка по выданным заказам</span>
        </div>
        <div class="table-wrap" style="margin-top:10px">
          <table class="table table-compact">
            <thead><tr><th>#</th><th>Механик</th><th class="center">Заказов</th><th class="right">Выручка</th><th class="right">Средний чек</th><th style="width:22%">Доля выручки</th></tr></thead>
            <tbody>
              ${s.by_mechanic.map((m, i) => `<tr>
                <td><span class="rank-badge ${i < 3 ? `rank-${i + 1}` : ''}">${i + 1}</span></td>
                <td class="cell-main">${esc(m.full_name)}${m.mechanic_id === null ? ' <span class="chip chip-xs">заказы без назначения</span>' : ''}</td>
                <td class="center">${m.orders_count}</td>
                <td class="right"><b class="cell-money">${fmtMoney(m.revenue)}</b></td>
                <td class="right">${fmtMoney(m.avg_check)}</td>
                <td>
                  <div class="meter"><div class="meter-fill" style="width:${percent(m.revenue, maxRev)}%"></div></div>
                </td>
              </tr>`).join('') || '<tr><td colspan="6" class="muted center">Механиков пока нет</td></tr>'}
            </tbody>
          </table>
        </div>
      </section>

      <div class="an-grid">
        <section class="card">
          <div class="card-head"><h2>Топ услуг за период</h2><span class="muted small">по выручке</span></div>
          <div class="card-body">
            ${s.top_services.length === 0
              ? '<div class="muted">За период нет выданных заказов с работами.</div>'
              : `<div class="top-list">
                  ${s.top_services.map((t, i) => `<div class="top-item">
                    <span class="top-num">${i + 1}</span>
                    <span class="top-name">${esc(t.name)}<div class="top-meta">${fmtNum(t.count)} ${esc(plural(t.count, ['разу', 'раза', 'раз']))}</div></span>
                    <span class="top-sum">${fmtMoney(t.revenue)}</span>
                  </div>`).join('')}
                </div>`}
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Топ материалов за период</h2><span class="muted small">по выручке</span></div>
          <div class="card-body">
            ${s.top_materials.length === 0
              ? '<div class="muted">За период нет выданных заказов с материалами.</div>'
              : `<div class="top-list">
                  ${s.top_materials.map((t, i) => `<div class="top-item">
                    <span class="top-num">${i + 1}</span>
                    <span class="top-name">${esc(t.name)}<div class="top-meta">${fmtQty(t.quantity, t.unit)}</div></span>
                    <span class="top-sum">${fmtMoney(t.revenue)}</span>
                  </div>`).join('')}
                </div>`}
          </div>
        </section>
      </div>`;
  }

  // ─────────────────────────── обработчики ───────────────────────────

  container.addEventListener('click', (e) => {
    const modeBtn = e.target.closest('#an-mode [data-mode]');
    if (modeBtn) {
      mode = modeBtn.dataset.mode;
      if (mode === 'range') {
        // При переходе к диапазону подставляем границы выбранного месяца
        if (!from || !to) {
          const [y, m] = month.split('-').map(Number);
          const lastDay = new Date(y, m, 0).getDate();
          from = `${month}-01`;
          to = `${month}-${String(lastDay).padStart(2, '0')}`;
        }
      }
      if (mode === 'month') {
        loadSummary();
      } else if (from && to) {
        loadSummary();
      } else {
        paint();
      }
      return;
    }

    const bar = e.target.closest('.bar-col[data-month]');
    if (bar) {
      mode = 'month';
      month = bar.dataset.month;
      loadSummary();
      return;
    }

    if (e.target.closest('[data-action="apply-range"]')) {
      const fromInput = container.querySelector('#an-from');
      const toInput = container.querySelector('#an-to');
      const f = fromInput?.value;
      const t = toInput?.value;
      if (!f || !t) return toast('Укажите обе даты периода', 'error');
      if (f > t) return toast('Дата начала не может быть позже даты окончания', 'error');
      from = f;
      to = t;
      loadSummary();
    }
  });

  container.addEventListener('change', (e) => {
    if (e.target.id === 'an-month') {
      if (!e.target.value) return;
      month = e.target.value;
      loadSummary();
    }
  });

  await loadAll();
  if (!container.isConnected) return;

  // Новые выданные заказы меняют аналитику — обновляем не чаще раза в секунду
  const refresh = debounce(async () => {
    try {
      const data = await api.get('/analytics/monthly' + buildQuery({ months: 6 }));
      if (!container.isConnected) return;
      monthly = data.months;
      await loadSummary();
    } catch {
      /* не критично */
    }
  }, 1200);
  const off = bus.on('order_updated', refresh);
  return () => {
    seq++;
    refresh.cancel();
    off();
  };
}
