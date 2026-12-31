// Карточка заказ-наряда (открывается по адресу #/orders/:id).
// Показывает состав работ и материалов, итоги и бонусы, чат, историю ремонта автомобиля,
// историю статусов и доступные пользователю действия (их список приходит с сервера в permissions).
import { api } from '../api.js';
import { state, bus, isStaff } from '../store.js';
import {
  icon, esc, fmtMoney, fmtNum, fmtQty, fmtDateTime, fmtMsgTime, fmtPhone, initials, debounce,
  statusBadge, regChip, carTitle, toast, openModal, confirmDialog, field, emptyCard, ROLE_LABELS, STATUS_LABELS,
} from '../ui.js';

export async function renderOrderDetail(container, params) {
  const id = Number(params[0]);
  const user = state.user;

  let order = null;
  let messages = [];
  let services = [];
  let materials = [];
  let mechanics = [];
  let draft = '';        // черновик сообщения в чате (сохраняется при перерисовке)
  let lastSelf = 0;      // время последнего собственного изменения (чтобы не перерисовывать дважды)

  async function fetchOrder() {
    const data = await api.get(`/orders/${id}`);
    order = data.order;
    messages = [...order.messages];
  }

  // Справочники загружаются только если они нужны текущему пользователю по его правам
  async function ensureLists() {
    const tasks = [];
    if (order.permissions.can_edit_works) tasks.push(api.get('/services').then((d) => { services = d.services; }));
    if (order.permissions.can_edit_materials) tasks.push(api.get('/materials').then((d) => { materials = d.materials; }));
    if (order.permissions.can_reassign) tasks.push(api.get('/staff?role=mechanic').then((d) => { mechanics = d.staff; }));
    if (tasks.length) await Promise.all(tasks);
  }

  try {
    await fetchOrder();
    await ensureLists();
  } catch (err) {
    if (!container.isConnected) return;
    const forbidden = err.status === 403;
    container.innerHTML = emptyCard({
      iconName: forbidden ? 'alert' : 'inbox',
      title: forbidden ? 'Нет доступа к заказу' : 'Заказ-наряд не найден',
      text: err.message,
      actionHtml: '<a class="btn btn-primary" href="#/orders">К списку заказов</a>',
    });
    return;
  }
  if (!container.isConnected) return;

  // ─────────────────────────── отрисовка страницы ───────────────────────────

  function paint() {
    const isClientView = user.role === 'client';
    const t = order.totals;
    const maxRedeem = order.client.registered
      ? Math.min(order.client.bonus_balance ?? 0, Math.floor((t.subtotal * (state.settings?.bonus_max_redeem_percent ?? 30)) / 100))
      : 0;

    container.innerHTML = `
      <div class="order-head card">
        <div class="order-head-top">
          <div>
            <a class="back-link" href="#/orders">← ${isClientView ? 'Мои заказы' : 'К списку заказов'}</a>
            <div class="order-title-row">
              <h2 class="order-number">${esc(order.number)}</h2>
              ${statusBadge(order.status, order.status_label)}
            </div>
            <div class="order-sub">
              ${esc(carTitle(order.car))}${order.car.plate ? ` · ${esc(order.car.plate)}` : ''} · ${esc(order.client.full_name)} · создан ${fmtDateTime(order.created_at)}
            </div>
          </div>
          <div class="order-actions">
            ${order.permissions.transitions.map((tr) => `<button type="button" class="btn btn-${toneClass(tr.tone)}" data-action="status" data-status="${tr.status}">${esc(tr.label)}</button>`).join('')}
          </div>
        </div>
        ${stepperHtml()}
      </div>

      <div class="order-grid">
        <div class="stack">
          ${descCardHtml()}
          ${worksCardHtml()}
          ${materialsCardHtml()}
          ${order.permissions.can_chat ? chatCardHtml() : ''}
          ${carHistoryHtml()}
          ${statusHistoryHtml()}
        </div>
        <aside class="stack">
          ${clientCardHtml()}
          ${carCardHtml()}
          ${mechanicCardHtml()}
          ${infoCardHtml()}
          ${totalsCardHtml(maxRedeem)}
        </aside>
      </div>`;

    const chatInput = container.querySelector('#chat-input');
    if (chatInput) {
      chatInput.value = draft;
      chatInput.addEventListener('input', () => {
        draft = chatInput.value;
        autoGrow(chatInput);
      });
    }
    renderChat();
  }

  function toneClass(tone) {
    if (tone === 'primary') return 'primary';
    if (tone === 'success') return 'success';
    if (tone === 'danger') return 'danger';
    return 'outline';
  }

  function stepperHtml() {
    if (order.status === 'cancelled') {
      return `<div class="cancel-banner">Заказ-наряд отменён ${fmtDateTime(order.cancelled_at)}. Материалы возвращены на склад, списанные бонусы — клиенту.</div>`;
    }
    const steps = [
      { label: 'Принят' },
      { label: order.status === 'waiting_parts' ? 'Ожидает запчастей' : 'В работе' },
      { label: 'Готов к выдаче' },
      { label: 'Выдан' },
    ];
    const idx = { accepted: 0, in_progress: 1, waiting_parts: 1, ready: 2, completed: 3 }[order.status] ?? 0;
    return `<div class="steps">
      ${steps.map((s, i) => {
        const finished = i < idx || (i === idx && (order.status === 'ready' || order.status === 'completed'));
        let cls = '';
        if (i < idx || (i === idx && order.status === 'completed')) cls = 'done';
        else if (i === idx && order.status === 'ready') cls = 'done current done-ready';
        else if (i === idx) cls = 'current';
        return `<div class="step ${cls}">
          <span class="step-line"></span>
          <span class="step-dot">${finished ? icon('check', 14) : i + 1}</span>
          <span class="step-label">${esc(s.label)}</span>
        </div>`;
      }).join('')}
    </div>`;
  }

  // ─────────────────────────── карточки основной колонки ───────────────────────────

  function descCardHtml() {
    return `<section class="card">
      <div class="card-head">
        <h2>Описание работ</h2>
        ${order.permissions.can_reassign ? `<button type="button" class="btn btn-ghost btn-sm" data-action="edit-desc">${icon('edit', 15)} Изменить</button>` : ''}
      </div>
      <div class="card-body">${order.description
        ? `<div style="white-space:pre-wrap;line-height:1.55">${esc(order.description)}</div>`
        : '<span class="muted">Описание не заполнено</span>'}</div>
    </section>`;
  }

  function worksCardHtml() {
    const canEdit = order.permissions.can_edit_works;
    return `<section class="card">
      <div class="card-head"><h2>Работы</h2><span class="muted small">${fmtMoney(order.totals.works_total)}</span></div>
      <div class="table-wrap" style="margin-top:10px">
        <table class="table table-compact">
          <thead><tr><th>Наименование</th><th class="right">Цена</th><th class="center">Кол-во</th><th class="right">Сумма</th>${canEdit ? '<th></th>' : ''}</tr></thead>
          <tbody>
            ${order.works.map((w) => `<tr>
              <td><span class="cell-main">${esc(w.name)}</span>${w.service_id ? '' : ' <span class="chip chip-xs">произвольная</span>'}</td>
              <td class="right nowrap">${fmtMoney(w.price)}</td>
              <td class="center">${canEdit
                ? `<input type="number" class="input input-qty" min="1" step="1" value="${w.quantity}" data-work-qty="${w.id}" aria-label="Количество">`
                : w.quantity}</td>
              <td class="right nowrap"><b>${fmtMoney(w.total)}</b></td>
              ${canEdit ? `<td class="right"><button type="button" class="icon-btn icon-btn-danger" data-action="remove-work" data-id="${w.id}" title="Удалить работу">${icon('trash', 16)}</button></td>` : ''}
            </tr>`).join('') || `<tr><td colspan="${canEdit ? 5 : 4}" class="muted center" style="padding:16px">Работы ещё не добавлены</td></tr>`}
          </tbody>
        </table>
      </div>
      ${canEdit ? `<div class="card-body add-row">
        <select class="select" id="add-work-select" aria-label="Услуга из прайса">
          ${services.map((s) => `<option value="${s.id}">${esc(s.name)} — ${fmtMoney(s.price)}</option>`).join('') || '<option value="">Прайс пуст</option>'}
        </select>
        <button type="button" class="btn btn-outline btn-sm" data-action="add-service" ${services.length ? '' : 'disabled'}>${icon('plus', 15)} Добавить услугу</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-custom-work">${icon('plus', 15)} Произвольная работа</button>
      </div>` : ''}
    </section>`;
  }

  function materialOptionsHtml() {
    if (!materials.length) return '<option value="">Нет материалов на складе</option>';
    return materials.map((m) => `<option value="${m.id}" ${m.stock <= 0 ? 'disabled' : ''}>${esc(m.name)} · остаток ${fmtQty(m.stock, m.unit)} · ${fmtMoney(m.price)}</option>`).join('');
  }

  function materialsCardHtml() {
    const canEdit = order.permissions.can_edit_materials;
    return `<section class="card">
      <div class="card-head"><h2>Материалы и запчасти</h2><span class="muted small">${fmtMoney(order.totals.materials_total)}</span></div>
      <div class="table-wrap" style="margin-top:10px">
        <table class="table table-compact">
          <thead><tr><th>Наименование</th><th class="right">Цена</th><th class="center">Кол-во</th><th class="right">Сумма</th>${canEdit ? '<th></th>' : ''}</tr></thead>
          <tbody>
            ${order.materials.map((m) => `<tr>
              <td><span class="cell-main">${esc(m.name)}</span></td>
              <td class="right nowrap">${fmtMoney(m.price)}</td>
              <td class="center">${canEdit
                ? `<div class="inline-form" style="margin:0;flex-wrap:nowrap;justify-content:center"><input type="number" class="input input-qty" min="0.001" step="0.001" value="${m.quantity}" data-mat-qty="${m.id}" aria-label="Количество"><span class="muted small">${esc(m.unit)}</span></div>`
                : `${fmtNum(m.quantity)} ${esc(m.unit)}`}</td>
              <td class="right nowrap"><b>${fmtMoney(m.total)}</b></td>
              ${canEdit ? `<td class="right"><button type="button" class="icon-btn icon-btn-danger" data-action="remove-material" data-id="${m.id}" title="Вернуть на склад">${icon('trash', 16)}</button></td>` : ''}
            </tr>`).join('') || `<tr><td colspan="${canEdit ? 5 : 4}" class="muted center" style="padding:16px">Материалы ещё не списаны</td></tr>`}
          </tbody>
        </table>
      </div>
      ${canEdit ? `<div class="card-body add-row">
        <select class="select" id="add-material-select" aria-label="Материал">${materialOptionsHtml()}</select>
        <input type="number" class="input input-qty" id="add-material-qty" min="0.001" step="0.001" value="1" aria-label="Количество">
        <button type="button" class="btn btn-outline btn-sm" data-action="add-material">${icon('plus', 15)} Списать в заказ</button>
      </div>` : ''}
    </section>`;
  }

  // ─────────────────────────── чат ───────────────────────────

  function chatCardHtml() {
    let hint = 'Сообщения приходят участникам заказа мгновенно';
    if (user.role === 'client') hint = 'Сообщения видит назначенный механик и менеджер';
    else if (!order.client.registered) hint = 'Клиент без личного кабинета — сообщения дублируются SMS';
    return `<section class="card">
      <div class="card-head"><h2>${user.role === 'client' ? 'Чат с мастером' : 'Чат по заказу'}</h2><span class="muted small">${esc(hint)}</span></div>
      <div class="chat-list" id="chat-list"></div>
      <div class="chat-form">
        <textarea id="chat-input" class="textarea chat-input" rows="1" maxlength="1000" placeholder="Написать сообщение…"></textarea>
        <button type="button" class="btn btn-primary" data-action="send-message">${icon('send', 16)} Отправить</button>
      </div>
    </section>`;
  }

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 110)}px`;
  }

  function renderChat() {
    if (!order.permissions.can_chat) return;
    const list = container.querySelector('#chat-list');
    if (!list) return;
    if (messages.length === 0) {
      list.innerHTML = '<div class="chat-empty muted">Сообщений пока нет. Задайте вопрос или уточните детали работ.</div>';
      return;
    }
    list.innerHTML = messages.map((m) => {
      const own = m.sender_user_id === user.id;
      return `<div class="msg ${own ? 'msg-own' : ''}">
        <div class="msg-meta">${esc(m.sender_name)} · ${esc(ROLE_LABELS[m.sender_role] || m.sender_role)} · ${fmtMsgTime(m.created_at)}</div>
        <div class="msg-bubble">${esc(m.text)}</div>
      </div>`;
    }).join('');
    list.scrollTop = list.scrollHeight;
  }

  // ─────────────────────────── история ремонта и статусов ───────────────────────────

  function carHistoryHtml() {
    return `<section class="card">
      <div class="card-head"><h2>История ремонта автомобиля</h2><span class="muted small">${esc(order.car.brand)} ${esc(order.car.model)}${order.car.plate ? ` · ${esc(order.car.plate)}` : ''}</span></div>
      <div class="card-body history-list">
        ${order.car_history.map((h) => `
          <a class="history-item" href="#/orders/${h.id}">
            <div>
              <div class="cell-main">${esc(h.number)} ${statusBadge(h.status, h.status_label)}</div>
              <div class="cell-sub">${fmtDateTime(h.completed_at || h.created_at)} · ${h.mechanic ? esc(h.mechanic.full_name) : 'без механика'}</div>
            </div>
            <div class="history-sum">${fmtMoney(h.totals.total)}</div>
          </a>`).join('') || '<div class="muted">Других заказов по этому автомобилю ещё не было.</div>'}
      </div>
    </section>`;
  }

  function statusHistoryHtml() {
    return `<section class="card">
      <div class="card-head"><h2>История статусов</h2></div>
      <div class="card-body">
        <ol class="timeline">
          ${order.status_history.map((h) => `<li>
            <div class="tl-title">${h.from_label ? `${esc(h.from_label)} → ` : ''}${esc(h.to_label)}</div>
            <div class="tl-meta">${fmtDateTime(h.created_at)} · ${esc(h.changed_by_name || 'система')}</div>
            ${h.comment ? `<div class="tl-comment">${esc(h.comment)}</div>` : ''}
          </li>`).join('')}
        </ol>
      </div>
    </section>`;
  }

  // ─────────────────────────── карточки боковой колонки ───────────────────────────

  function clientCardHtml() {
    const c = order.client;
    return `<section class="card">
      <div class="card-head"><h2>Клиент</h2>${regChip(c.registered)}</div>
      <div class="card-body client-box">
        <div class="avatar avatar-lg">${initials(c.full_name)}</div>
        <div style="min-width:0">
          <div class="client-name">${isStaff(user) ? `<a href="#/clients/${c.id}">${esc(c.full_name)}</a>` : esc(c.full_name)}</div>
          <div class="muted">${fmtPhone(c.phone)}</div>
          ${c.registered
            ? `<div class="bonus-mini">${icon('gift', 14)} Бонусы: <b>${fmtNum(c.bonus_balance)}</b></div>`
            : '<div class="field-hint" style="margin-top:6px">Без личного кабинета: уведомления приходят по SMS.</div>'}
        </div>
      </div>
    </section>`;
  }

  function carCardHtml() {
    const c = order.car;
    return `<section class="card">
      <div class="card-head"><h2>Автомобиль</h2></div>
      <div class="card-body info-list">
        <div class="info-row"><span>Марка и модель</span><span>${esc(c.brand)} ${esc(c.model)}</span></div>
        ${c.year ? `<div class="info-row"><span>Год выпуска</span><span>${esc(c.year)}</span></div>` : ''}
        ${c.plate ? `<div class="info-row"><span>Госномер</span><span>${esc(c.plate)}</span></div>` : ''}
        ${c.vin ? `<div class="info-row"><span>VIN</span><span style="word-break:break-all">${esc(c.vin)}</span></div>` : ''}
      </div>
    </section>`;
  }

  function mechanicCardHtml() {
    const canReassign = order.permissions.can_reassign;
    const options = mechanics.map((m) => `<option value="${m.id}" ${order.mechanic?.id === m.id ? 'selected' : ''}>${esc(m.full_name)}</option>`).join('');
    return `<section class="card">
      <div class="card-head"><h2>Механик</h2></div>
      <div class="card-body">
        ${order.mechanic
          ? `<div class="person-row"><div class="avatar avatar-sm">${initials(order.mechanic.full_name)}</div><b>${esc(order.mechanic.full_name)}</b></div>`
          : '<div class="muted">Механик не назначен</div>'}
        ${canReassign ? `<div class="inline-form">
          <select class="select" id="reassign-select" aria-label="Механик">
            <option value="">— не назначен —</option>${options}
          </select>
          <button type="button" class="btn btn-outline btn-sm" data-action="reassign">Назначить</button>
        </div>` : ''}
      </div>
    </section>`;
  }

  function infoCardHtml() {
    const rows = [
      ['Создан', fmtDateTime(order.created_at)],
      ['Менеджер', order.manager ? esc(order.manager.full_name) : '—'],
    ];
    if (order.ready_at) rows.push(['Готов к выдаче', fmtDateTime(order.ready_at)]);
    if (order.completed_at) rows.push(['Выдан', fmtDateTime(order.completed_at)]);
    if (order.cancelled_at) rows.push(['Отменён', fmtDateTime(order.cancelled_at)]);
    return `<section class="card">
      <div class="card-head"><h2>Информация</h2></div>
      <div class="card-body info-list">
        ${rows.map(([k, v]) => `<div class="info-row"><span>${k}</span><span>${v}</span></div>`).join('')}
      </div>
    </section>`;
  }

  function totalsCardHtml(maxRedeem) {
    const t = order.totals;
    const p = order.permissions;
    const pct = state.settings?.bonus_max_redeem_percent ?? 30;
    let bonusBlock = '';
    if (p.can_edit_bonus) {
      if (order.client.registered) {
        bonusBlock = `<div class="bonus-editor">
          <div class="field-label" style="margin-bottom:6px">Оплата бонусами</div>
          <div class="inline-form" style="margin-top:0">
            <input type="number" class="input" id="bonus-input" min="0" step="1" value="${t.bonus_redeemed}" aria-label="Бонусы к списанию">
            <button type="button" class="btn btn-outline btn-sm" data-action="apply-bonus">Применить</button>
          </div>
          <div class="field-hint" style="margin-top:8px">Баланс клиента: <b>${fmtNum(order.client.bonus_balance)}</b> бонусов. Максимум в этом заказе: <b>${fmtNum(maxRedeem)}</b> (${pct}% от суммы ${fmtMoney(t.subtotal)}).</div>
        </div>`;
      } else {
        bonusBlock = '<div class="field-hint" style="margin-top:12px">Клиент не зарегистрирован — бонусы ему недоступны.</div>';
      }
    }
    return `<section class="card totals-card">
      <div class="card-head"><h2>Итого</h2></div>
      <div class="card-body">
        <div class="tot-row"><span>Работы</span><span>${fmtMoney(t.works_total)}</span></div>
        <div class="tot-row"><span>Материалы</span><span>${fmtMoney(t.materials_total)}</span></div>
        <div class="tot-row muted"><span>Подытог</span><span>${fmtMoney(t.subtotal)}</span></div>
        ${t.bonus_redeemed > 0 ? `<div class="tot-row tot-bonus"><span>Оплачено бонусами</span><span>−${fmtMoney(t.bonus_redeemed)}</span></div>` : ''}
        <div class="tot-row tot-total"><span>К оплате</span><span>${fmtMoney(t.total)}</span></div>
        ${bonusBlock}
      </div>
    </section>`;
  }

  // ─────────────────────────── действия пользователя ───────────────────────────

  /** Перезагружает список материалов (после списания/возврата остатки изменились). */
  async function refreshMaterials() {
    if (!order.permissions.can_edit_materials) return;
    try {
      const data = await api.get('/materials');
      materials = data.materials;
      const sel = container.querySelector('#add-material-select');
      if (sel) {
        const prev = sel.value;
        sel.innerHTML = materialOptionsHtml();
        if ([...sel.options].some((o) => o.value === prev && !o.disabled)) sel.value = prev;
      }
    } catch {
      /* не критично: список обновится при следующем действии */
    }
  }

  /** Показывает ошибку действия, не закрывая экран. */
  function showError(err) {
    toast(err?.message || 'Не удалось выполнить действие', 'error');
  }

  /**
   * Общий шаблон изменения заказа: запрос → сохранить новый заказ → перерисовать.
   * Сервер возвращает свежую карточку заказа, поэтому перерисовка всегда актуальна.
   */
  async function runMutation(fn, okMessage) {
    lastSelf = Date.now();
    try {
      const res = await fn();
      if (res?.order) order = res.order;
      if (okMessage) toast(okMessage);
      paint();
      return res;
    } catch (err) {
      showError(err);
      paint(); // возвращаем в поля актуальные значения с сервера
      return null;
    }
  }

  function openStatusModal(status) {
    const tr = order.permissions.transitions.find((x) => x.status === status);
    if (!tr) return;
    let note = '';
    if (status === 'ready') {
      note = order.client.registered
        ? 'Клиент получит уведомление в личном кабинете: «Ваш автомобиль готов!».'
        : `Клиенту будет отправлено SMS на номер ${fmtPhone(order.client.phone)}.`;
    } else if (status === 'completed') {
      note = order.client.registered
        ? `Заказ будет закрыт и попадёт в аналитику. Клиенту начислятся бонусы (${state.settings?.bonus_accrual_percent ?? 5}% от суммы к оплате).`
        : 'Заказ будет закрыт и попадёт в аналитику владельца.';
    } else if (status === 'cancelled') {
      note = 'Материалы из заказа вернутся на склад, списанные бонусы — клиенту. Действие необратимо.';
    } else if (status === 'waiting_parts') {
      note = 'Комментарий увидит клиент в уведомлении (например, какие запчасти ожидаются).';
    }
    const placeholder = status === 'cancelled'
      ? 'Причина отмены'
      : status === 'waiting_parts'
        ? 'Например: ожидаем амортизатор передний'
        : 'Комментарий к смене статуса';
    openModal({
      title: `Сменить статус: ${STATUS_LABELS[status] || status}`,
      submitLabel: tr.label,
      danger: tr.status === 'cancelled',
      body: `${note ? `<div class="modal-note ${status === 'cancelled' ? 'warn' : ''}">${esc(note)}</div>` : ''}
        ${field('Комментарий (необязательно)', `<textarea class="textarea" name="comment" rows="2" maxlength="500" placeholder="${esc(placeholder)}"></textarea>`)}`,
      onSubmit: async (data) => {
        lastSelf = Date.now();
        const res = await api.post(`/orders/${order.id}/status`, { status, comment: data.comment?.trim() || undefined });
        order = res.order;
        paint();
        toast(`Статус изменён: ${order.status_label}`);
      },
    });
  }

  async function addServiceFromSelect() {
    const sel = container.querySelector('#add-work-select');
    if (!sel || !sel.value) return;
    await runMutation(() => api.post(`/orders/${order.id}/works`, { service_id: Number(sel.value), quantity: 1 }), 'Услуга добавлена');
  }

  function openCustomWorkModal() {
    openModal({
      title: 'Произвольная работа',
      submitLabel: 'Добавить',
      body: `${field('Название работы', '<input class="input" name="name" placeholder="Например: снятие защиты картера" maxlength="200">')}
        <div class="form-grid">
          ${field('Цена, ₽', '<input class="input" name="price" type="number" min="0" step="0.01">')}
          ${field('Количество', '<input class="input" name="quantity" type="number" min="1" step="1" value="1">')}
        </div>`,
      onSubmit: async (data) => {
        const name = String(data.name || '').trim();
        const price = Number(data.price);
        const quantity = Math.floor(Number(data.quantity));
        if (name.length < 2) throw new Error('Укажите название работы');
        if (!Number.isFinite(price) || price < 0) throw new Error('Укажите корректную цену');
        if (!Number.isFinite(quantity) || quantity < 1) throw new Error('Количество должно быть не меньше 1');
        lastSelf = Date.now();
        const res = await api.post(`/orders/${order.id}/works`, { name, price, quantity });
        order = res.order;
        paint();
        toast('Работа добавлена');
      },
    });
  }

  async function removeWork(workId) {
    const w = order.works.find((x) => x.id === workId);
    if (!w) return;
    const ok = await confirmDialog({
      title: 'Удалить работу?',
      message: `Работа «${w.name}» будет удалена из заказа. Если сумма заказа уменьшится так, что списанные бонусы превысят лимит, сервер попросит сначала уменьшить бонусы.`,
      confirmLabel: 'Удалить',
      danger: true,
    });
    if (!ok) return;
    await runMutation(() => api.del(`/orders/${order.id}/works/${workId}`), 'Работа удалена');
  }

  async function changeWorkQty(workId, input) {
    const w = order.works.find((x) => x.id === workId);
    if (!w) return;
    const qty = Math.floor(Number(input.value));
    if (!Number.isFinite(qty) || qty < 1) {
      input.value = String(w.quantity);
      return;
    }
    if (qty === w.quantity) return;
    lastSelf = Date.now();
    try {
      const res = await api.patch(`/orders/${order.id}/works/${workId}`, { quantity: Math.min(qty, 1000) });
      order = res.order;
      paint();
    } catch (err) {
      showError(err);
      paint();
    }
  }

  async function addMaterial() {
    const sel = container.querySelector('#add-material-select');
    const qtyInput = container.querySelector('#add-material-qty');
    if (!sel || !sel.value) return;
    const quantity = Number(String(qtyInput?.value ?? '').replace(',', '.'));
    if (!Number.isFinite(quantity) || quantity <= 0) return toast('Укажите количество материала', 'error');
    lastSelf = Date.now();
    try {
      const res = await api.post(`/orders/${order.id}/materials`, { material_id: Number(sel.value), quantity });
      order = res.order;
      await refreshMaterials();
      paint();
      toast('Материал списан в заказ');
    } catch (err) {
      showError(err);
      paint();
    }
  }

  async function changeMaterialQty(itemId, input) {
    const item = order.materials.find((x) => x.id === itemId);
    if (!item) return;
    const qty = Number(String(input.value).replace(',', '.'));
    if (!Number.isFinite(qty) || qty <= 0) {
      input.value = String(item.quantity);
      return;
    }
    if (Math.abs(qty - item.quantity) < 1e-9) return;
    lastSelf = Date.now();
    try {
      const res = await api.patch(`/orders/${order.id}/materials/${itemId}`, { quantity: qty });
      order = res.order;
      await refreshMaterials();
      paint();
    } catch (err) {
      showError(err);
      paint();
    }
  }

  async function removeMaterial(itemId) {
    const item = order.materials.find((x) => x.id === itemId);
    if (!item) return;
    const ok = await confirmDialog({
      title: 'Вернуть материал на склад?',
      message: `«${item.name}» (${fmtQty(item.quantity, item.unit)}) вернётся на склад и будет удалён из заказа.`,
      confirmLabel: 'Вернуть на склад',
    });
    if (!ok) return;
    lastSelf = Date.now();
    try {
      const res = await api.del(`/orders/${order.id}/materials/${itemId}`);
      order = res.order;
      await refreshMaterials();
      paint();
      toast('Материал возвращён на склад');
    } catch (err) {
      showError(err);
      paint();
    }
  }

  async function applyBonus() {
    const input = container.querySelector('#bonus-input');
    const value = Math.floor(Number(input?.value ?? 0));
    if (!Number.isFinite(value) || value < 0) return toast('Укажите целое число бонусов', 'error');
    const pct = state.settings?.bonus_max_redeem_percent ?? 30;
    const max = Math.min(order.client.bonus_balance ?? 0, Math.floor((order.totals.subtotal * pct) / 100));
    if (value > max) {
      return toast(`Бонусами можно оплатить не более ${fmtNum(max)} бонусов (${pct}% от суммы заказа и не более баланса клиента)`, 'error');
    }
    await runMutation(() => api.put(`/orders/${order.id}/bonus`, { bonus_redeemed: value }), 'Списание бонусов обновлено');
  }

  async function sendMessage() {
    const input = container.querySelector('#chat-input');
    const text = (input?.value ?? '').trim();
    if (!text) return;
    const btn = container.querySelector('[data-action="send-message"]');
    if (btn) btn.disabled = true;
    try {
      const res = await api.post(`/orders/${order.id}/messages`, { text });
      if (!messages.some((m) => m.id === res.message.id)) messages.push(res.message);
      draft = '';
      if (input) input.value = '';
      renderChat();
    } catch (err) {
      showError(err);
    }
    const again = container.querySelector('[data-action="send-message"]');
    if (again) again.disabled = false;
    container.querySelector('#chat-input')?.focus();
  }

  async function reassignMechanic() {
    const sel = container.querySelector('#reassign-select');
    if (!sel) return;
    const value = sel.value ? Number(sel.value) : null;
    if ((order.mechanic?.id ?? null) === value) return;
    await runMutation(() => api.patch(`/orders/${order.id}`, { mechanic_id: value }), value ? 'Механик назначен' : 'Механик снят с заказа');
  }

  function openEditDescModal() {
    openModal({
      title: 'Описание работ',
      submitLabel: 'Сохранить',
      body: field('Описание проблемы / пожелания клиента', `<textarea class="textarea" name="description" rows="5" maxlength="2000" placeholder="Описание работ…">${esc(order.description || '')}</textarea>`),
      onSubmit: async (data) => {
        lastSelf = Date.now();
        const res = await api.patch(`/orders/${order.id}`, { description: String(data.description || '').trim() });
        order = res.order;
        paint();
        toast('Описание обновлено');
      },
    });
  }

  // ─────────────────────────── обработчики (навешиваются один раз на #page) ───────────────────────────

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'status') return openStatusModal(btn.dataset.status);
    if (action === 'add-service') return addServiceFromSelect();
    if (action === 'add-custom-work') return openCustomWorkModal();
    if (action === 'remove-work') return removeWork(Number(btn.dataset.id));
    if (action === 'add-material') return addMaterial();
    if (action === 'remove-material') return removeMaterial(Number(btn.dataset.id));
    if (action === 'apply-bonus') return applyBonus();
    if (action === 'send-message') return sendMessage();
    if (action === 'reassign') return reassignMechanic();
    if (action === 'edit-desc') return openEditDescModal();
  });

  container.addEventListener('change', (e) => {
    const workInput = e.target.closest('input[data-work-qty]');
    if (workInput) return changeWorkQty(Number(workInput.dataset.workQty), workInput);
    const matInput = e.target.closest('input[data-mat-qty]');
    if (matInput) return changeMaterialQty(Number(matInput.dataset.matQty), matInput);
  });

  container.addEventListener('keydown', (e) => {
    if (e.target.id === 'chat-input' && e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
    if (e.target.id === 'bonus-input' && e.key === 'Enter') {
      e.preventDefault();
      applyBonus();
    }
  });

  // ─────────────────────────── живые обновления по SSE ───────────────────────────

  // Заказ изменил кто-то другой (статус, состав, механик, бонусы) — перечитываем карточку
  const reload = debounce(async () => {
    if (Date.now() - lastSelf < 1500) return; // это отголосок нашего же действия
    try {
      const prevStatus = order.status;
      await fetchOrder();
      if (!container.isConnected) return;
      await ensureLists();
      if (!container.isConnected) return;
      paint();
      if (order.status !== prevStatus) toast(`Статус заказа: ${order.status_label}`, 'info');
    } catch {
      /* нет доступа или сеть недоступна — экран остаётся как есть */
    }
  }, 250);

  const offs = [
    bus.on('order_updated', (d) => {
      if (d.orderId === id) reload();
    }),
    bus.on('chat_message', (d) => {
      if (d.orderId !== id) return;
      if (!messages.some((m) => m.id === d.message.id)) {
        messages.push(d.message);
        renderChat();
      }
    }),
    bus.on('stock_updated', () => {
      if (order.permissions.can_edit_materials) refreshMaterials();
    }),
  ];

  paint();

  return () => {
    reload.cancel();
    offs.forEach((off) => off());
  };
}
