// Клиенты: список с поиском и карточка клиента (автомобили, заказы, бонусный счёт).
// Просматривать могут все сотрудники; создавать и редактировать — менеджер и владелец.
import { api, buildQuery } from '../api.js';
import { state, bus, isManagerLike } from '../store.js';
import {
  icon, esc, fmtMoney, fmtNum, fmtDateTime, fmtPhone, initials, plural, debounce, statusBadge,
  regChip, carTitle, toast, openModal, field, emptyCard, BONUS_REASON_LABELS, monthLabel, currentMonthKey,
} from '../ui.js';

// ════════════════════════════════════════════════════════════════════════════
//  СПИСОК КЛИЕНТОВ
// ════════════════════════════════════════════════════════════════════════════

export async function renderClients(container) {
  const canEdit = isManagerLike(state.user);
  let search = '';
  let clients = [];
  let seq = 0;

  container.innerHTML = `
    <div class="toolbar card card-pad">
      <div class="search-box">${icon('search', 17)}<input id="cl-search" class="input" placeholder="Поиск по ФИО или телефону…" autocomplete="off"></div>
      ${canEdit ? `<button type="button" class="btn btn-primary" data-action="new-client">${icon('plus', 17)} Новый клиент</button>` : ''}
      <span class="muted small" id="cl-count"></span>
    </div>
    <div id="cl-region" class="card table-wrap"><div class="loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#cl-region');
  const countEl = container.querySelector('#cl-count');

  function paintRows() {
    countEl.textContent = clients.length ? `${clients.length} ${plural(clients.length, ['клиент', 'клиента', 'клиентов'])}` : '';
    if (clients.length === 0) {
      region.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('users', 26)}</div>
        <h3>Клиенты не найдены</h3>
        <p>${search ? 'Попробуйте изменить запрос.' : 'Добавьте первого клиента, чтобы оформлять заказ-наряды.'}</p>
        ${canEdit ? `<button type="button" class="btn btn-primary" data-action="new-client">${icon('plus', 17)} Новый клиент</button>` : ''}
      </div>`;
      return;
    }
    region.innerHTML = `<table class="table">
      <thead><tr><th>Клиент</th><th>Телефон</th><th class="center">Авто</th><th class="center">Заказов</th><th class="right">Бонусы</th><th>Статус</th></tr></thead>
      <tbody>
        ${clients.map((c) => `
          <tr class="clickable" data-href="#/clients/${c.id}">
            <td>
              <div class="cell-stack">
                <div class="avatar avatar-sm">${initials(c.full_name)}</div>
                <div class="cell-main">${esc(c.full_name)}</div>
              </div>
            </td>
            <td class="nowrap">${fmtPhone(c.phone)}</td>
            <td class="center">${c.cars_count}</td>
            <td class="center">${c.orders_count}</td>
            <td class="right">${c.registered ? `<b>${fmtNum(c.bonus_balance)}</b>` : '<span class="muted">—</span>'}</td>
            <td>${regChip(c.registered)}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/clients' + buildQuery({ search }));
      if (mySeq !== seq || !container.isConnected) return;
      clients = data.clients;
      paintRows();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  const searchInput = container.querySelector('#cl-search');
  const onSearch = debounce(() => {
    search = searchInput.value.trim();
    load();
  }, 300);
  searchInput.addEventListener('input', onSearch);

  container.addEventListener('click', (e) => {
    const newBtn = e.target.closest('[data-action="new-client"]');
    if (newBtn) return openNewClientModal();
    const row = e.target.closest('tr[data-href]');
    if (row) location.hash = row.dataset.href;
  });

  function openNewClientModal() {
    openModal({
      title: 'Новый клиент',
      submitLabel: 'Создать клиента',
      body: `${field('ФИО клиента', '<input class="input" name="full_name" placeholder="Иван Иванов" maxlength="120">')}
        ${field('Телефон', '<input class="input" name="phone" type="tel" placeholder="+7 900 123-45-67">', 'Телефон станет логином клиента в личном кабинете. Если клиент зарегистрируется сам с этим номером, карточка и история заказов сохранятся.')}`,
      onSubmit: async (data) => {
        await api.post('/clients', { full_name: data.full_name, phone: data.phone });
        toast('Клиент создан');
        await load();
      },
    });
  }

  await load();
  return () => {
    seq++;
    onSearch.cancel();
  };
}

// ════════════════════════════════════════════════════════════════════════════
//  КАРТОЧКА КЛИЕНТА
// ════════════════════════════════════════════════════════════════════════════

export async function renderClientDetail(container, params) {
  const id = Number(params[0]);
  const canEdit = isManagerLike(state.user);
  let client = null;

  async function load() {
    try {
      const data = await api.get(`/clients/${id}`);
      client = data.client;
    } catch (err) {
      if (!container.isConnected) return false;
      container.innerHTML = emptyCard({
        iconName: 'users',
        title: 'Клиент не найден',
        text: err.message,
        actionHtml: '<a class="btn btn-primary" href="#/clients">К списку клиентов</a>',
      });
      return false;
    }
    if (!container.isConnected) return false;
    paint();
    return true;
  }

  function paint() {
    const c = client;
    const settings = state.settings || {};
    const pct = settings.bonus_max_redeem_percent ?? 30;
    const accr = settings.bonus_accrual_percent ?? 5;
    const activeOrders = c.orders.filter((o) => ['accepted', 'in_progress', 'waiting_parts', 'ready'].includes(o.status)).length;

    container.innerHTML = `
      <a class="back-link" href="#/clients">← К списку клиентов</a>
      <div class="order-head card">
        <div class="order-head-top">
          <div class="person">
            <div class="avatar avatar-lg">${initials(c.full_name)}</div>
            <div>
              <div class="order-title-row">
                <h2 class="order-number" style="font-size:22px">${esc(c.full_name)}</h2>
                ${regChip(c.registered)}
              </div>
              <div class="order-sub">${fmtPhone(c.phone)} · в базе с ${fmtDateTime(c.created_at)}</div>
            </div>
          </div>
          ${canEdit ? `<div class="order-actions">
            <button type="button" class="btn btn-outline" data-action="edit-client">${icon('edit', 16)} Редактировать</button>
            <button type="button" class="btn btn-primary" data-action="add-car">${icon('plus', 16)} Автомобиль</button>
          </div>` : ''}
        </div>
      </div>

      <div class="detail-grid">
        <div class="stack">
          <section class="card">
            <div class="card-head"><h2>Автомобили</h2><span class="muted small">${c.cars.length} ${plural(c.cars.length, ['автомобиль', 'автомобиля', 'автомобилей'])}</span></div>
            <div class="card-body history-list">
              ${c.cars.map((car) => `
                <div class="history-item" style="cursor:default">
                  <div>
                    <div class="cell-main">${esc(carTitle(car))}</div>
                    <div class="cell-sub">${car.plate ? `Госномер ${esc(car.plate)}` : 'без госномера'}${car.vin ? ` · VIN ${esc(car.vin)}` : ''}</div>
                  </div>
                  ${canEdit ? `<button type="button" class="btn btn-ghost btn-sm" data-action="edit-car" data-id="${car.id}">${icon('edit', 15)} Изменить</button>` : ''}
                </div>`).join('') || '<div class="muted">Автомобилей пока нет. Добавьте автомобиль, чтобы оформлять заказ-наряды.</div>'}
            </div>
          </section>

          <section class="card">
            <div class="card-head">
              <h2>Заказы клиента</h2>
              <span class="muted small">${c.orders.length} ${plural(c.orders.length, ['заказ', 'заказа', 'заказов'])}${activeOrders ? ` · активных: ${activeOrders}` : ''}</span>
            </div>
            <div class="table-wrap" style="margin-top:10px">
              ${c.orders.length === 0
                ? '<div class="empty-state" style="padding:26px"><p style="margin:0">Заказов пока нет.</p></div>'
                : `<table class="table table-compact">
                    <thead><tr><th>Заказ-наряд</th><th>Автомобиль</th><th>Статус</th><th>Механик</th><th class="right">К оплате</th></tr></thead>
                    <tbody>
                      ${c.orders.map((o) => `
                        <tr class="clickable ${o.status === 'ready' ? 'row-ready' : ''}" data-href="#/orders/${o.id}">
                          <td><div class="cell-main">${esc(o.number)}</div><div class="cell-sub">${fmtDateTime(o.completed_at || o.created_at)}</div></td>
                          <td><div class="cell-main">${esc(o.car.brand)} ${esc(o.car.model)}</div><div class="cell-sub">${esc(o.car.plate || '')}</div></td>
                          <td>${statusBadge(o.status, o.status_label)}</td>
                          <td>${o.mechanic ? esc(o.mechanic.full_name) : '<span class="muted">не назначен</span>'}</td>
                          <td class="right"><b>${fmtMoney(o.totals.total)}</b></td>
                        </tr>`).join('')}
                    </tbody>
                  </table>`}
            </div>
          </section>
        </div>

        <aside class="stack">
          <section class="card">
            <div class="card-head"><h2>Бонусный счёт</h2></div>
            <div class="card-body">
              ${c.registered
                ? `<div class="kpi-value" style="color:#15803d">${fmtNum(c.bonus_balance)} <span style="font-size:15px;color:var(--muted);font-weight:600">бонусов</span></div>
                   <div class="field-hint" style="margin-top:6px">Начисление: ${accr}% от суммы выданного заказа. Оплата бонусами: до ${pct}% суммы заказа.</div>`
                : `<div class="muted" style="margin-bottom:10px">Клиент не зарегистрирован в личном кабинете — бонусы не начисляются и недоступны для оплаты. Уведомления о готовности приходят по SMS.</div>`}
              ${c.bonus_transactions.length ? `
                <div class="history-list" style="margin-top:14px">
                  ${c.bonus_transactions.slice(0, 12).map((t) => `
                    <div class="history-item" style="cursor:default;align-items:flex-start">
                      <div>
                        <div class="cell-main" style="font-size:13.5px">${esc(BONUS_REASON_LABELS[t.reason] || t.reason)}${t.order_number ? ` · ${esc(t.order_number)}` : ''}</div>
                        <div class="cell-sub">${fmtDateTime(t.created_at)}</div>
                      </div>
                      <div class="${t.amount >= 0 ? 'plus' : 'minus'} nowrap">${t.amount >= 0 ? '+' : '−'}${fmtNum(Math.abs(t.amount))}</div>
                    </div>`).join('')}
                </div>
                ${c.bonus_transactions.length > 12 ? `<div class="field-hint" style="margin-top:10px">Показаны последние 12 операций из ${c.bonus_transactions.length}.</div>` : ''}`
                : ''}
            </div>
          </section>
        </aside>
      </div>`;
  }

  // ─── модальные окна ───

  function openEditClientModal() {
    openModal({
      title: 'Редактирование клиента',
      submitLabel: 'Сохранить',
      body: `${field('ФИО клиента', `<input class="input" name="full_name" value="${esc(client.full_name)}" maxlength="120">`)}
        ${client.registered
          ? `<div class="modal-note">Клиент зарегистрирован: телефон является его логином для входа, поэтому изменить его может только сам клиент.</div>`
          : field('Телефон', `<input class="input" name="phone" type="tel" value="${esc(client.phone)}">`)}`,
      onSubmit: async (data) => {
        const payload = { full_name: data.full_name };
        if (!client.registered) payload.phone = data.phone;
        await api.patch(`/clients/${id}`, payload);
        toast('Данные клиента сохранены');
        await load();
      },
    });
  }

  function openCarModal(car = null) {
    openModal({
      title: car ? 'Редактирование автомобиля' : 'Новый автомобиль',
      submitLabel: car ? 'Сохранить' : 'Добавить',
      body: `<div class="form-grid">
          ${field('Марка', `<input class="input" name="brand" value="${esc(car?.brand || '')}" placeholder="Toyota" maxlength="60">`)}
          ${field('Модель', `<input class="input" name="model" value="${esc(car?.model || '')}" placeholder="Camry" maxlength="60">`)}
        </div>
        <div class="form-grid">
          ${field('Год выпуска', `<input class="input" name="year" type="number" min="1900" max="2100" value="${esc(car?.year ?? '')}" placeholder="2019">`)}
          ${field('Госномер', `<input class="input" name="plate" value="${esc(car?.plate || '')}" placeholder="А123ВС77" maxlength="20">`)}
        </div>
        ${field('VIN (необязательно)', `<input class="input" name="vin" value="${esc(car?.vin || '')}" placeholder="XW7BF4FK…" maxlength="40">`)}`,
      onSubmit: async (data) => {
        const payload = {
          brand: data.brand,
          model: data.model,
          year: data.year || undefined,
          plate: data.plate || undefined,
          vin: data.vin || undefined,
        };
        // Для существующего авто пустые год/номер/VIN означают «очистить поле»
        if (car) {
          if (data.year === '') payload.year = null;
          if (data.plate === '') payload.plate = '';
          if (data.vin === '') payload.vin = '';
        }
        if (car) await api.patch(`/cars/${car.id}`, payload);
        else await api.post(`/clients/${id}/cars`, payload);
        toast(car ? 'Автомобиль обновлён' : 'Автомобиль добавлен');
        await load();
      },
    });
  }

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (btn) {
      const action = btn.dataset.action;
      if (action === 'edit-client') return openEditClientModal();
      if (action === 'add-car') return openCarModal(null);
      if (action === 'edit-car') {
        const car = client.cars.find((c) => c.id === Number(btn.dataset.id));
        if (car) return openCarModal(car);
      }
    }
    const row = e.target.closest('tr[data-href]');
    if (row) location.hash = row.dataset.href;
  });

  const ok = await load();
  if (!ok) return;

  // Живое обновление: заказы и бонусы клиента могли измениться
  const refresh = debounce(() => load(), 400);
  const offs = [bus.on('order_created', refresh), bus.on('order_updated', refresh)];
  return () => {
    refresh.cancel();
    offs.forEach((off) => off());
  };
}
