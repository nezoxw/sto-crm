// SMS-журнал (владелец, менеджер): все сообщения, отправленные клиентам без личного кабинета
// (или зарегистрированным, если в настройках включена дублирующая SMS).
// Шлюз имитируется: сообщения сохраняются в таблицу sms_log и выводятся в консоль сервера.
import { api } from '../api.js';
import { state, bus } from '../store.js';
import { icon, esc, fmtDateTime, fmtPhone, debounce, toast } from '../ui.js';

export async function renderSms(container) {
  let items = [];
  let search = '';
  let seq = 0;
  const smsToRegistered = Boolean(state.settings?.sms_registered_clients);

  container.innerHTML = `
    <div class="hint-banner">${icon('info', 17)}<span>
      SMS отправляются клиентам <b>без личного кабинета</b>, когда заказ готов к выдаче, а также когда сотрудник пишет им сообщение в чате по заказу.
      ${smsToRegistered ? 'Сейчас в настройках включено дублирование SMS для зарегистрированных клиентов.' : 'Зарегистрированные клиенты получают уведомления в личном кабинете (SMS им не отправляются).'}
      Шлюз в учебном проекте имитируется: текст сообщения виден здесь и в консоли сервера.
    </span></div>
    <div class="toolbar card card-pad">
      <div class="search-box">${icon('search', 17)}<input id="sms-search" class="input" placeholder="Поиск по номеру, тексту или номеру заказа…" autocomplete="off"></div>
      <span class="muted small" id="sms-count"></span>
    </div>
    <div id="sms-region" class="card table-wrap"><div class="loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#sms-region');
  const countEl = container.querySelector('#sms-count');

  function paintRows() {
    const q = search.toLowerCase();
    const rows = q
      ? items.filter((s) => String(s.phone).includes(q.replace(/\D/g, '') || q) || (s.message || '').toLowerCase().includes(q) || (s.order_number || '').toLowerCase().includes(q))
      : items;
    countEl.textContent = rows.length ? `${rows.length} ${rows.length === 1 ? 'сообщение' : 'сообщений'}` : '';
    if (rows.length === 0) {
      region.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('chat', 26)}</div>
        <h3>${search ? 'Сообщения не найдены' : 'SMS ещё не отправлялись'}</h3>
        <p>${search ? 'Попробуйте изменить запрос.' : 'Как только заказ клиента без личного кабинета станет «Готов к выдаче», SMS появится здесь.'}</p>
      </div>`;
      return;
    }
    region.innerHTML = `<table class="table">
      <thead><tr><th>Дата</th><th>Получатель</th><th>Текст сообщения</th><th>Заказ</th></tr></thead>
      <tbody>
        ${rows.map((s) => `<tr>
          <td class="nowrap muted small">${fmtDateTime(s.created_at)}</td>
          <td class="nowrap">
            <div class="cell-main">${fmtPhone(s.phone)}</div>
            <div class="cell-sub">${esc(s.provider === 'simulated' ? 'имитация шлюза' : s.provider)}</div>
          </td>
          <td style="min-width:260px">${esc(s.message)}</td>
          <td class="nowrap">${s.order_id ? `<a href="#/orders/${s.order_id}">${esc(s.order_number || `#${s.order_id}`)}</a>` : '<span class="muted">—</span>'}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/sms');
      if (mySeq !== seq || !container.isConnected) return;
      items = data.items;
      paintRows();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  const searchInput = container.querySelector('#sms-search');
  searchInput.addEventListener('input', () => {
    search = searchInput.value.trim();
    paintRows();
  });

  await load();
  if (!container.isConnected) return;

  // Новое SMS приходит по SSE — обновляем журнал и показываем уведомление
  const refresh = debounce(() => load(), 250);
  const off = bus.on('sms_sent', (d) => {
    refresh();
    if (d.sms) toast(`Отправлено SMS на ${fmtPhone(d.sms.phone)}`, 'info');
  });
  return () => {
    seq++;
    refresh.cancel();
    off();
  };
}
