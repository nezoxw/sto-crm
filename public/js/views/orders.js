// Экран списка заказ-нарядов. Набор вкладок и колонок зависит от роли пользователя:
//  • клиент — только свои заказы (активные / все);
//  • механик — назначенные на него (активные / все) и общая лента активных заказов;
//  • менеджер и владелец — все заказы с вкладками по статусам, поиском и фильтром по механику.
import { api, buildQuery } from '../api.js';
import { state, bus, navigate, isManagerLike } from '../store.js';
import {
  icon, esc, fmtMoney, fmtDateTime, fmtPhone, plural, debounce, statusBadge, toast,
} from '../ui.js';

export async function renderOrderList(container) {
  const user = state.user;
  const role = user.role;
  const isClient = role === 'client';
  const isMech = role === 'mechanic';
  const canCreate = isManagerLike(user);

  const TABS = isClient
    ? [
        { key: 'active', label: 'Активные', q: { active: 1 } },
        { key: 'all', label: 'Все заказы', q: {} },
      ]
    : isMech
      ? [
          { key: 'mine_active', label: 'Мои активные', q: { mechanic_id: 'me', active: 1 } },
          { key: 'mine', label: 'Мои все', q: { mechanic_id: 'me' } },
          { key: 'all_active', label: 'Все активные', q: { active: 1 } },
        ]
      : [
          { key: 'active', label: 'Активные', q: { active: 1 } },
          { key: 'in_progress', label: 'В работе', q: { status: 'in_progress' } },
          { key: 'waiting_parts', label: 'Ждут запчастей', q: { status: 'waiting_parts' } },
          { key: 'ready', label: 'Готовы', q: { status: 'ready' } },
          { key: 'completed', label: 'Выданные', q: { status: 'completed' } },
          { key: 'cancelled', label: 'Отменённые', q: { status: 'cancelled' } },
          { key: 'all', label: 'Все', q: {} },
        ];

  let tab = TABS[0].key;
  let search = '';
  let mechFilter = '';
  let mechanics = [];
  let orders = [];
  let seq = 0;

  // Менеджеру и владельцу нужен список механиков для фильтра
  if (!isClient && !isMech) {
    try {
      mechanics = (await api.get('/staff?role=mechanic')).staff;
    } catch {
      mechanics = [];
    }
  }
  if (!container.isConnected) return;

  container.innerHTML = `
    <div class="page-head">
      <div class="tabs" id="ol-tabs">
        ${TABS.map((t) => `<button type="button" class="tab ${t.key === tab ? 'active' : ''}" data-tab="${t.key}">${esc(t.label)}</button>`).join('')}
      </div>
      <div class="page-actions">
        ${canCreate ? `<button type="button" class="btn btn-primary" data-action="new-order">${icon('plus', 17)} Новый заказ-наряд</button>` : ''}
      </div>
    </div>
    ${!isClient ? `
      <div class="toolbar card card-pad">
        <div class="search-box">${icon('search', 17)}<input id="ol-search" class="input" placeholder="Поиск: номер, клиент, телефон, авто, госномер…" autocomplete="off"></div>
        ${!isMech ? `<select id="ol-mech" class="select" style="width:auto;min-width:190px" aria-label="Фильтр по механику"><option value="">Все механики</option>${mechanics.map((m) => `<option value="${m.id}">${esc(m.full_name)}</option>`).join('')}</select>` : ''}
        <span class="muted small" id="ol-count"></span>
      </div>` : ''}
    <div id="ol-region" class="card table-wrap"><div class="loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#ol-region');
  const countEl = container.querySelector('#ol-count');
  const tabsEl = container.querySelector('#ol-tabs');

  function currentQuery() {
    const t = TABS.find((x) => x.key === tab) || TABS[0];
    const q = { ...t.q, limit: 300 };
    if (!isClient && search) q.search = search;
    if (!isClient && !isMech && mechFilter) q.mechanic_id = mechFilter;
    return q;
  }

  function paintRows() {
    if (countEl) {
      countEl.textContent = orders.length
        ? `${orders.length} ${plural(orders.length, ['заказ', 'заказа', 'заказов'])}`
        : '';
    }
    if (orders.length === 0) {
      const isActiveTab = tab === 'active' || tab === 'mine_active';
      region.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('inbox', 26)}</div>
        <h3>${isActiveTab ? 'Активных заказов нет' : 'Заказов не найдено'}</h3>
        <p>${canCreate ? 'Создайте новый заказ-наряд или измените фильтры поиска.' : 'Попробуйте изменить вкладку или поиск.'}</p>
        ${canCreate ? `<button type="button" class="btn btn-primary" data-action="new-order">${icon('plus', 17)} Новый заказ-наряд</button>` : ''}
      </div>`;
      return;
    }

    region.innerHTML = `<table class="table">
      <thead>
        <tr>
          <th>Заказ-наряд</th>
          ${!isClient ? '<th>Клиент</th>' : ''}
          <th>Автомобиль</th>
          <th>Статус</th>
          <th>Механик</th>
          <th class="right">К оплате</th>
        </tr>
      </thead>
      <tbody>
        ${orders.map((o) => `
          <tr class="clickable ${o.status === 'ready' ? 'row-ready' : ''}" data-href="#/orders/${o.id}">
            <td>
              <div class="cell-main">${esc(o.number)}</div>
              <div class="cell-sub">${fmtDateTime(o.created_at)}</div>
            </td>
            ${!isClient ? `
              <td>
                <div class="cell-main">${esc(o.client.full_name)}</div>
                <div class="cell-sub">${fmtPhone(o.client.phone)}${o.client.registered ? '' : ' · без аккаунта'}</div>
              </td>` : ''}
            <td>
              <div class="cell-main">${esc(o.car.brand)} ${esc(o.car.model)}</div>
              <div class="cell-sub">${esc(o.car.year || '')}${o.car.plate ? ` · ${esc(o.car.plate)}` : ''}</div>
            </td>
            <td>${statusBadge(o.status, o.status_label)}</td>
            <td>${o.mechanic ? esc(o.mechanic.full_name) : '<span class="muted">не назначен</span>'}</td>
            <td class="right">
              <div class="cell-money">${fmtMoney(o.totals.total)}</div>
              ${o.totals.bonus_redeemed > 0 ? `<div class="cell-sub">бонусами −${fmtMoney(o.totals.bonus_redeemed)}</div>` : ''}
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/orders' + buildQuery(currentQuery()));
      if (mySeq !== seq || !container.isConnected) return;
      orders = data.orders;
      paintRows();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  // ─── обработчики ───
  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    tabsEl.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
    load();
  });

  container.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="new-order"]')) {
      navigate('#/orders/new');
      return;
    }
    const row = e.target.closest('tr[data-href]');
    if (row) navigate(row.dataset.href);
  });

  const searchInput = container.querySelector('#ol-search');
  if (searchInput) {
    const onSearch = debounce(() => {
      search = searchInput.value.trim();
      load();
    }, 300);
    searchInput.addEventListener('input', onSearch);
  }
  const mechSelect = container.querySelector('#ol-mech');
  if (mechSelect) {
    mechSelect.addEventListener('change', () => {
      mechFilter = mechSelect.value;
      load();
    });
  }

  await load();
  if (!container.isConnected) return;

  // Живое обновление списка по SSE: новый заказ или смена статуса
  const refresh = debounce(() => load(), 400);
  const offs = [
    bus.on('order_created', refresh),
    bus.on('order_updated', refresh),
  ];
  return () => {
    seq++;
    refresh.cancel();
    offs.forEach((off) => off());
  };
}
