// Бонусный счёт клиента (раздел «Мои бонусы»): баланс, правила начисления и списания,
// история операций (начисления за выданные заказы, оплата бонусами, возвраты).
import { api } from '../api.js';
import { state, bus } from '../store.js';
import { icon, esc, fmtNum, fmtDateTime, toast, BONUS_REASON_LABELS, debounce } from '../ui.js';

export async function renderBonuses(container) {
  let balance = 0;
  let transactions = [];
  let seq = 0;

  container.innerHTML = '<div class="card loader-card">Загрузка…</div>';

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/bonus/transactions');
      if (mySeq !== seq || !container.isConnected) return;
      balance = data.balance;
      transactions = data.transactions;
      paint();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      container.innerHTML = `<div class="card empty-state"><h3>Не удалось загрузить бонусный счёт</h3><p>${esc(err.message)}</p></div>`;
    }
  }

  function paint() {
    const accr = state.settings?.bonus_accrual_percent ?? 5;
    const redeem = state.settings?.bonus_max_redeem_percent ?? 30;
    const totalAccrued = transactions.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
    const totalSpent = transactions.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);

    container.innerHTML = `
      <div class="hero-balance" style="margin-bottom:16px">
        <div>
          <div class="hero-label">Ваш бонусный счёт</div>
          <div class="hero-value">${fmtNum(balance)}<small>бонусов</small></div>
          <div style="margin-top:8px;font-size:13.5px;color:rgba(255,255,255,.85)">1 бонус = 1 ₽ при оплате работ и материалов</div>
        </div>
        <div class="hero-note">
          ${icon('gift', 16)} <b>Начисляем ${accr}%</b> от суммы каждого выданного заказа.
          Оплатить бонусами можно до <b>${redeem}%</b> суммы нового заказа.
        </div>
      </div>

      <div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="kpi">
          <div class="kpi-label">Доступно сейчас</div>
          <div class="kpi-value" style="color:#15803d">${fmtNum(balance)}</div>
          <div class="kpi-sub">можно списать при следующем заказе</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Всего начислено</div>
          <div class="kpi-value kpi-value-sm">${fmtNum(totalAccrued)}</div>
          <div class="kpi-sub">за выданные заказы и возвраты</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Оплачено бонусами</div>
          <div class="kpi-value kpi-value-sm">${fmtNum(totalSpent)}</div>
          <div class="kpi-sub">экономия на заказах</div>
        </div>
      </div>

      <section class="card">
        <div class="card-head"><h2>История операций</h2><span class="muted small">${transactions.length} ${transactions.length === 1 ? 'операция' : 'операций'}</span></div>
        <div class="table-wrap" style="margin-top:10px">
          ${transactions.length === 0
            ? `<div class="empty-state"><div class="empty-icon">${icon('gift', 26)}</div><h3>Операций пока нет</h3><p>Бонусы появятся после первого выданного заказа. Мы начислим ${accr}% от его суммы.</p><a class="btn btn-primary" href="#/orders">К моим заказам</a></div>`
            : `<table class="table">
                <thead><tr><th>Дата</th><th>Операция</th><th>Комментарий</th><th>Заказ</th><th class="right">Бонусы</th></tr></thead>
                <tbody>
                  ${transactions.map((t) => `<tr>
                    <td class="nowrap muted small">${fmtDateTime(t.created_at)}</td>
                    <td class="nowrap">
                      <span class="chip ${t.amount >= 0 ? 'chip-green' : 'chip-blue'}">${esc(BONUS_REASON_LABELS[t.reason] || t.reason)}</span>
                    </td>
                    <td>${esc(t.comment || '')}</td>
                    <td class="nowrap">${t.order_id ? `<a href="#/orders/${t.order_id}">${esc(t.order_number || `#${t.order_id}`)}</a>` : '<span class="muted">—</span>'}</td>
                    <td class="right nowrap"><b class="${t.amount >= 0 ? 'plus' : 'minus'}">${t.amount >= 0 ? '+' : '−'}${fmtNum(Math.abs(t.amount))}</b></td>
                  </tr>`).join('')}
                </tbody>
              </table>`}
        </div>
      </section>

      <div class="hint-banner" style="margin-top:16px">${icon('info', 17)}<span>Бонусы начисляются только за выданные заказы и только зарегистрированным клиентам. При отмене заказа списанные бонусы автоматически возвращаются на счёт.</span></div>`;
  }

  await load();
  if (!container.isConnected) return;

  const refresh = debounce(() => load(), 300);
  const offs = [bus.on('notification', refresh), bus.on('order_updated', refresh)];
  return () => {
    seq++;
    refresh.cancel();
    offs.forEach((off) => off());
  };
}
