// Экран создания нового заказ-наряда (менеджер или владелец).
// Слева — выбор клиента и автомобиля (с поиском и созданием нового), описание и механик.
// Справа — работы из прайса и произвольные работы, оплата бонусами и итог.
import { api, buildQuery } from '../api.js';
import { state, navigate } from '../store.js';
import {
  icon, esc, fmtMoney, fmtNum, fmtPhone, initials, plural, carTitle, regChip, toast, openModal, field,
} from '../ui.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export async function renderOrderNew(container) {
  let services = [];
  let mechanics = [];
  try {
    const [svcRes, staffRes] = await Promise.all([api.get('/services'), api.get('/staff?role=mechanic')]);
    services = svcRes.services;
    mechanics = staffRes.staff;
  } catch (err) {
    if (!container.isConnected) return;
    container.innerHTML = `<div class="card empty-state"><h3>Не удалось загрузить данные</h3><p>${esc(err.message)}</p><a class="btn btn-primary" href="#/orders">К заказам</a></div>`;
    return;
  }
  if (!container.isConnected) return;

  let client = null; // полная карточка клиента: { id, full_name, phone, registered, bonus_balance, cars }
  let selectedCarId = null;
  let items = []; // выбранные работы: { key, service_id, name, price, quantity }
  let customSeq = 0;
  let clientSeq = 0;
  let searchTimer = null;
  let submitting = false;

  container.innerHTML = `
    <a class="back-link" href="#/orders">← К заказам</a>
    <div class="order-new-grid">
      <div class="stack">
        <section class="card">
          <div class="card-head"><h2>1. Клиент и автомобиль</h2></div>
          <div class="card-body" id="on-client"></div>
        </section>

        <section class="card">
          <div class="card-head"><h2>2. Описание и механик</h2></div>
          <div class="card-body stack" style="gap:14px">
            <label class="field">
              <span class="field-label">Описание проблемы / пожелания клиента</span>
              <textarea class="textarea" id="on-desc" rows="4" maxlength="2000" placeholder="Например: стук в передней подвеске, заменить масло и фильтры…"></textarea>
              <span class="field-hint">Описание увидит назначенный механик, а зарегистрированный клиент — в уведомлении о приёме заказа.</span>
            </label>
            <label class="field">
              <span class="field-label">Назначить механика</span>
              <select class="select" id="on-mech">
                <option value="">— не назначать сейчас —</option>
                ${mechanics.map((m) => `<option value="${m.id}">${esc(m.full_name)}</option>`).join('')}
              </select>
              <span class="field-hint">Механик сразу увидит заказ в своём списке и получит уведомление. Можно назначить позже.</span>
            </label>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>3. Оплата бонусами</h2><span class="muted small">1 бонус = 1 ₽</span></div>
          <div class="card-body" id="on-bonus"></div>
        </section>
      </div>

      <div class="stack">
        <section class="card">
          <div class="card-head"><h2>Работы по заказу</h2><span class="muted small" id="on-works-total"></span></div>
          <div class="card-body stack" style="gap:12px">
            <div class="service-picker" id="on-services">
              ${services.map((s) => `<label class="pick-row"><input type="checkbox" data-svc="${s.id}"><span class="pick-name">${esc(s.name)}</span><span class="pick-price">${fmtMoney(s.price)}</span></label>`).join('')
                || '<div class="empty-state" style="padding:18px">Прайс пуст — добавьте произвольную работу</div>'}
            </div>
            <div class="works-picker-head">
              <span class="field-hint">Отметьте услуги из прайса или добавьте свою работу</span>
              <button type="button" class="btn btn-ghost btn-sm" data-action="custom-work">${icon('plus', 15)} Произвольная работа</button>
            </div>
            <div class="table-wrap" style="border:1px solid var(--border);border-radius:12px">
              <table class="table table-compact">
                <thead><tr><th>Выбранные работы</th><th class="right">Цена</th><th class="center">Кол-во</th><th class="right">Сумма</th><th></th></tr></thead>
                <tbody id="on-items"></tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="card summary-card">
          <div class="card-body">
            <div class="tot-row"><span>Работы</span><span id="sum-works">0 ₽</span></div>
            <div class="tot-row tot-bonus"><span>Оплата бонусами</span><span id="sum-bonus">0 ₽</span></div>
            <div class="tot-row muted"><span class="small">Материалы, которые спишет механик, увеличат итог заказа.</span></div>
            <div class="tot-row tot-total"><span>К оплате сейчас</span><span id="sum-total">0 ₽</span></div>
            <button type="button" class="btn btn-primary btn-block" id="on-submit" style="margin-top:12px">${icon('check', 17)} Создать заказ-наряд</button>
          </div>
        </section>
      </div>
    </div>`;

  const clientBox = container.querySelector('#on-client');
  const bonusBox = container.querySelector('#on-bonus');
  const itemsBody = container.querySelector('#on-items');

  // ─────────────────────────── клиент и автомобиль ───────────────────────────

  function renderClientBox() {
    if (!client) {
      clientBox.innerHTML = `
        <div class="search-box">${icon('search', 17)}<input id="on-client-search" class="input" placeholder="Найти клиента по ФИО или телефону…" autocomplete="off"></div>
        <div id="on-client-results" class="pick-list hidden"></div>
        <div class="inline-form" style="justify-content:space-between">
          <span class="field-hint">Не нашли клиента? Создайте новую карточку.</span>
          <button type="button" class="btn btn-outline btn-sm" data-action="new-client">${icon('plus', 15)} Новый клиент</button>
        </div>`;
      const input = clientBox.querySelector('#on-client-search');
      input.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => searchClients(input.value.trim()), 250);
      });
      input.addEventListener('focus', () => {
        if (!input.value.trim()) searchClients('');
      });
      input.focus();
      renderBonus();
      return;
    }

    const cars = client.cars || [];
    clientBox.innerHTML = `
      <div class="selected-client">
        <div class="person">
          <div class="avatar avatar-lg">${initials(client.full_name)}</div>
          <div>
            <div class="client-name">${esc(client.full_name)}</div>
            <div class="muted">${fmtPhone(client.phone)} ${regChip(client.registered)}</div>
            ${client.registered ? `<div class="bonus-mini">${icon('gift', 14)} Бонусов на счёте: <b>${fmtNum(client.bonus_balance)}</b></div>` : ''}
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="change-client">Другой клиент</button>
      </div>
      <div class="field" style="margin-top:14px">
        <span class="field-label">Автомобиль клиента</span>
        ${cars.length
          ? `<div class="inline-form" style="margin-top:0">
               <select class="select" id="on-car" aria-label="Автомобиль">
                 ${cars.map((c) => `<option value="${c.id}" ${c.id === selectedCarId ? 'selected' : ''}>${esc(carTitle(c))}${c.plate ? ` · ${esc(c.plate)}` : ''}</option>`).join('')}
               </select>
               <button type="button" class="btn btn-outline btn-sm" data-action="add-car">${icon('plus', 15)} Автомобиль</button>
             </div>`
          : `<div class="hint-banner warn" style="margin:8px 0 0">${icon('info', 17)}<span>У клиента ещё нет автомобилей в базе. Добавьте автомобиль, чтобы оформить заказ.</span></div>
             <div style="margin-top:10px"><button type="button" class="btn btn-primary btn-sm" data-action="add-car">${icon('plus', 15)} Добавить автомобиль</button></div>`}
      </div>`;

    const carSelect = clientBox.querySelector('#on-car');
    if (carSelect) {
      selectedCarId = Number(carSelect.value);
      carSelect.addEventListener('change', () => {
        selectedCarId = Number(carSelect.value);
      });
    } else {
      selectedCarId = null;
    }
    renderBonus();
  }

  async function searchClients(q) {
    const mySeq = ++clientSeq;
    let list = [];
    try {
      list = (await api.get('/clients' + buildQuery({ search: q }))).clients;
    } catch {
      list = [];
    }
    if (mySeq !== clientSeq || !clientBox.isConnected) return;
    const box = clientBox.querySelector('#on-client-results');
    if (!box) return;
    box.classList.remove('hidden');
    if (list.length === 0) {
      box.innerHTML = `<div class="empty-state" style="padding:16px"><p style="margin:0">${q ? 'Клиенты не найдены. Создайте нового.' : 'Клиентов пока нет — создайте первого.'}</p></div>`;
      return;
    }
    const shown = q ? list.slice(0, 8) : list.slice(0, 6);
    box.innerHTML = shown.map((c) => `
      <button type="button" class="pick-item" data-client="${c.id}">
        <span><span class="cell-main">${esc(c.full_name)}</span> <span class="cell-sub">${fmtPhone(c.phone)}</span></span>
        <span class="kv-chips">
          ${c.registered ? '<span class="chip chip-green">Личный кабинет</span>' : '<span class="chip">Без аккаунта</span>'}
          <span class="chip chip-blue">${c.orders_count} ${plural(c.orders_count, ['заказ', 'заказа', 'заказов'])}</span>
        </span>
      </button>`).join('');
  }

  async function selectClient(id) {
    try {
      const data = await api.get('/clients/' + id);
      client = data.client;
      selectedCarId = client.cars?.[0]?.id ?? null;
      renderClientBox();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function openNewClientModal() {
    openModal({
      title: 'Новый клиент',
      submitLabel: 'Создать клиента',
      body: `${field('ФИО клиента', '<input class="input" name="full_name" placeholder="Иван Иванов" maxlength="120">')}
        ${field('Телефон', '<input class="input" name="phone" type="tel" placeholder="+7 900 123-45-67">', 'Телефон станет логином клиента для входа в личный кабинет.')}`,
      onSubmit: async (data) => {
        const res = await api.post('/clients', { full_name: data.full_name, phone: data.phone });
        toast('Клиент создан');
        await selectClient(res.client.id);
      },
    });
  }

  function openAddCarModal() {
    if (!client) return;
    openModal({
      title: 'Новый автомобиль',
      submitLabel: 'Добавить',
      body: `<div class="form-grid">
          ${field('Марка', '<input class="input" name="brand" placeholder="Toyota" maxlength="60">')}
          ${field('Модель', '<input class="input" name="model" placeholder="Camry" maxlength="60">')}
        </div>
        <div class="form-grid">
          ${field('Год выпуска', '<input class="input" name="year" type="number" min="1900" max="2100" placeholder="2019">')}
          ${field('Госномер', '<input class="input" name="plate" placeholder="А123ВС77" maxlength="20">')}
        </div>
        ${field('VIN (необязательно)', '<input class="input" name="vin" placeholder="XW7BF4FK…" maxlength="40">')}`,
      onSubmit: async (data) => {
        const res = await api.post(`/clients/${client.id}/cars`, {
          brand: data.brand,
          model: data.model,
          year: data.year || undefined,
          plate: data.plate || undefined,
          vin: data.vin || undefined,
        });
        client = (await api.get('/clients/' + client.id)).client;
        selectedCarId = res.car.id;
        renderClientBox();
        toast('Автомобиль добавлен');
      },
    });
  }

  // ─────────────────────────── работы ───────────────────────────

  function itemsTotal() {
    return round2(items.reduce((sum, it) => sum + it.price * it.quantity, 0));
  }

  function renderItems() {
    if (items.length === 0) {
      itemsBody.innerHTML = '<tr><td colspan="5" class="muted center" style="padding:16px">Работы не выбраны — отметьте услуги из прайса или добавьте произвольную работу</td></tr>';
    } else {
      itemsBody.innerHTML = items.map((it) => `
        <tr>
          <td><div class="cell-main">${esc(it.name)}</div>${it.service_id ? '' : '<div class="cell-sub">произвольная работа</div>'}</td>
          <td class="right nowrap">${fmtMoney(it.price)}</td>
          <td class="center"><input type="number" class="input input-qty" min="1" step="1" value="${it.quantity}" data-item-qty="${esc(it.key)}" aria-label="Количество"></td>
          <td class="right nowrap"><b>${fmtMoney(it.price * it.quantity)}</b></td>
          <td class="right"><button type="button" class="icon-btn icon-btn-danger" data-item-remove="${esc(it.key)}" title="Убрать">${icon('trash', 16)}</button></td>
        </tr>`).join('');
    }
    updateTotals();
  }

  function openCustomWorkModal() {
    openModal({
      title: 'Произвольная работа',
      submitLabel: 'Добавить работу',
      body: `${field('Название работы', '<input class="input" name="name" placeholder="Например: снятие защиты картера" maxlength="200">')}
        <div class="form-grid">
          ${field('Цена, ₽', '<input class="input" name="price" type="number" min="0" step="0.01" placeholder="500">')}
          ${field('Количество', '<input class="input" name="quantity" type="number" min="1" step="1" value="1">')}
        </div>`,
      onSubmit: async (data) => {
        const name = String(data.name || '').trim();
        const price = Number(data.price);
        const quantity = Math.floor(Number(data.quantity));
        if (name.length < 2) throw new Error('Укажите название работы');
        if (!Number.isFinite(price) || price < 0) throw new Error('Укажите корректную цену');
        if (!Number.isFinite(quantity) || quantity < 1) throw new Error('Количество должно быть не меньше 1');
        items.push({ key: `c${++customSeq}`, service_id: null, name, price: round2(price), quantity: Math.min(quantity, 1000) });
        renderItems();
        toast('Работа добавлена в заказ');
      },
    });
  }

  // ─────────────────────────── бонусы и итог ───────────────────────────

  const redeemPercent = () => Number(state.settings?.bonus_max_redeem_percent ?? 30);

  function bonusMax() {
    if (!client || !client.registered) return 0;
    return Math.max(0, Math.min(client.bonus_balance ?? 0, Math.floor((itemsTotal() * redeemPercent()) / 100)));
  }

  function bonusRaw() {
    const input = container.querySelector('#on-bonus-input');
    return Math.max(0, Math.floor(Number(input?.value) || 0));
  }

  function renderBonus() {
    if (!client) {
      bonusBox.innerHTML = '<div class="muted small">Сначала выберите клиента. Оплачивать заказ бонусами могут только зарегистрированные клиенты.</div>';
      updateTotals();
      return;
    }
    if (!client.registered) {
      bonusBox.innerHTML = '<div class="muted small">Клиент не зарегистрирован в личном кабинете — оплата и начисление бонусов ему недоступны. Уведомление о готовности придёт по SMS.</div>';
      updateTotals();
      return;
    }
    bonusBox.innerHTML = `
      <div class="inline-form" style="margin-top:0">
        <input type="number" class="input" id="on-bonus-input" min="0" step="1" value="0" style="width:140px" aria-label="Бонусы к списанию">
        <button type="button" class="btn btn-outline btn-sm" id="on-bonus-max">Списать максимум</button>
      </div>
      <div class="field-hint" id="on-bonus-hint" style="margin-top:8px"></div>`;
    const input = bonusBox.querySelector('#on-bonus-input');
    input.addEventListener('input', updateTotals);
    bonusBox.querySelector('#on-bonus-max').addEventListener('click', () => {
      input.value = String(bonusMax());
      updateTotals();
    });
    updateTotals();
  }

  function updateTotals() {
    const worksTotal = itemsTotal();
    const max = bonusMax();
    const raw = bonusRaw();
    const applied = Math.min(raw, max);

    container.querySelector('#sum-works').textContent = fmtMoney(worksTotal);
    container.querySelector('#sum-bonus').textContent = applied > 0 ? `−${fmtMoney(applied)}` : '0 ₽';
    container.querySelector('#sum-total').textContent = fmtMoney(Math.max(0, worksTotal - applied));
    container.querySelector('#on-works-total').textContent = items.length
      ? `${items.length} ${plural(items.length, ['работа', 'работы', 'работ'])} · ${fmtMoney(worksTotal)}`
      : '';

    const hint = container.querySelector('#on-bonus-hint');
    if (hint && client?.registered) {
      let text = `Баланс клиента: ${fmtNum(client.bonus_balance)} бонусов. В этом заказе можно списать не более ${fmtNum(max)} (${redeemPercent()}% от суммы работ, но не больше баланса).`;
      if (raw > max) text += ' Введённая сумма превышает лимит — уменьшите её.';
      hint.textContent = text;
    }
  }

  // ─────────────────────────── отправка ───────────────────────────

  async function submit() {
    if (submitting) return;
    const desc = container.querySelector('#on-desc').value.trim();
    const mechanicId = container.querySelector('#on-mech').value;

    if (!client) return toast('Выберите клиента', 'error');
    if (!selectedCarId) return toast('Выберите автомобиль или добавьте его клиенту', 'error');
    if (items.length === 0 && !desc) return toast('Добавьте хотя бы одну работу или опишите проблему', 'error');

    const max = bonusMax();
    const raw = bonusRaw();
    if (raw > max) {
      return toast(`Можно списать не более ${fmtNum(max)} бонусов (${redeemPercent()}% от суммы работ и не больше баланса клиента)`, 'error');
    }

    const body = {
      client_id: client.id,
      car_id: selectedCarId,
      description: desc,
      mechanic_id: mechanicId ? Number(mechanicId) : null,
      items: items.map((it) => (it.service_id ? { service_id: it.service_id, quantity: it.quantity } : { name: it.name, price: it.price, quantity: it.quantity })),
      bonus_redeemed: raw,
    };

    submitting = true;
    const btn = container.querySelector('#on-submit');
    btn.disabled = true;
    try {
      const res = await api.post('/orders', body);
      toast(`Заказ-наряд ${res.order.number} создан`);
      navigate(`#/orders/${res.order.id}`);
    } catch (err) {
      toast(err.message, 'error');
      submitting = false;
      btn.disabled = false;
    }
  }

  // ─────────────────────────── события ───────────────────────────

  container.addEventListener('click', (e) => {
    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'change-client') {
        client = null;
        selectedCarId = null;
        items = [];
        container.querySelectorAll('#on-services input[data-svc]').forEach((cb) => { cb.checked = false; });
        renderItems();
        renderClientBox();
        return;
      }
      if (action === 'new-client') return openNewClientModal();
      if (action === 'add-car') return openAddCarModal();
      if (action === 'custom-work') return openCustomWorkModal();
    }
    const pick = e.target.closest('[data-client]');
    if (pick) {
      selectClient(Number(pick.dataset.client));
      return;
    }
    const removeBtn = e.target.closest('[data-item-remove]');
    if (removeBtn) {
      const idx = items.findIndex((it) => it.key === removeBtn.dataset.itemRemove);
      if (idx >= 0) {
        const [removed] = items.splice(idx, 1);
        const cb = container.querySelector(`#on-services input[data-svc="${removed.service_id}"]`);
        if (cb) cb.checked = false;
        renderItems();
      }
      return;
    }
    if (e.target.closest('#on-submit')) submit();
  });

  container.querySelector('#on-services').addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-svc]');
    if (!cb) return;
    const svcId = Number(cb.dataset.svc);
    const svc = services.find((s) => s.id === svcId);
    if (!svc) return;
    if (cb.checked) {
      if (!items.some((it) => it.service_id === svcId)) {
        items.push({ key: `s${svcId}`, service_id: svcId, name: svc.name, price: svc.price, quantity: 1 });
      }
    } else {
      items = items.filter((it) => it.service_id !== svcId);
    }
    renderItems();
  });

  itemsBody.addEventListener('change', (e) => {
    const input = e.target.closest('input[data-item-qty]');
    if (!input) return;
    const it = items.find((x) => x.key === input.dataset.itemQty);
    if (!it) return;
    const qty = Math.floor(Number(input.value));
    if (!Number.isFinite(qty) || qty < 1) {
      input.value = String(it.quantity);
      return;
    }
    it.quantity = Math.min(qty, 1000);
    input.value = String(it.quantity);
    const row = input.closest('tr');
    const sumCell = row?.querySelector('td:nth-child(4) b');
    if (sumCell) sumCell.textContent = fmtMoney(it.price * it.quantity);
    updateTotals();
  });

  // ─────────────────────────── старт ───────────────────────────
  renderClientBox();
  renderItems();

  return () => clearTimeout(searchTimer);
}
