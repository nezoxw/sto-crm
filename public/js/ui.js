// Вспомогательные функции интерфейса: экранирование, форматирование, иконки,
// модальные окна, подтверждения и всплывающие уведомления (тосты).

// ─────────────────────────── Иконки (inline SVG) ───────────────────────────

const ICONS = {
  orders: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M9 12h6M9 16h6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05"/><path d="M12 22.08V12"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
};

/** Возвращает SVG-иконку по имени. */
export function icon(name, size = 18) {
  const body = ICONS[name] || '';
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// ─────────────────────────── Форматирование ───────────────────────────

/** Экранирование HTML: любые пользовательские данные выводятся только через esc(). */
export function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const moneyFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });

/** Деньги: 53050 → «53 050 ₽». */
export function fmtMoney(value) {
  return `${moneyFmt.format(Number(value) || 0)} ₽`;
}

/** Число без единицы измерения (до 3 знаков после запятой). */
export function fmtNum(value) {
  return intFmt.format(Number(value) || 0);
}

/** Количество с единицей измерения: 4.5, «л» → «4,5 л». */
export function fmtQty(value, unit) {
  return `${intFmt.format(Number(value) || 0)}${unit ? ` ${unit}` : ''}`;
}

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateFmt.format(d);
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : dateTimeFmt.format(d);
}

/** Время сообщения в чате: сегодня — «14:05», в другой день — «31.12.2026, 14:05». */
export function fmtMsgTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const today = new Date();
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? timeFmt.format(d) : dateTimeFmt.format(d);
}

/** Телефон из БД (79001112233) → «+7 (900) 111-22-33». */
export function fmtPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const d = digits.length === 11 && digits[0] === '8' ? `7${digits.slice(1)}` : digits;
  if (d.length !== 11) return phone || '—';
  return `+${d[0]} (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
}

/** Инициалы для аватара: «Дмитрий Волков» → «ДВ». */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] || '';
  const second = parts.length > 1 ? parts[1][0] || '' : '';
  return (first + second).toUpperCase();
}

/** Русское склонение: plural(5, ['заказ','заказа','заказов']) → «заказов». */
export function plural(n, forms) {
  const abs = Math.abs(Number(n) || 0) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

/** Простейший debounce: откладывает вызов, пока пользователь не перестанет печатать. */
export function debounce(fn, ms = 300) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

/** Ключ текущего месяца «ГГГГ-ММ» по местному времени. */
export function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Название месяца по ключу «2026-12» → «декабрь 2026». */
export function monthLabel(key) {
  const [y, m] = String(key).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
}

/** Короткое название месяца «2026-12» → «дек». */
export function monthShort(key) {
  const [y, m] = String(key).split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '');
}

// ─────────────────────────── Справочные подписи ───────────────────────────

export const STATUS_LABELS = {
  accepted: 'Принят',
  in_progress: 'В работе',
  waiting_parts: 'Ожидает запчастей',
  ready: 'Готов к выдаче',
  completed: 'Выдан',
  cancelled: 'Отменён',
};

export const ROLE_LABELS = { owner: 'Владелец', manager: 'Менеджер', mechanic: 'Механик', client: 'Клиент' };

export const BONUS_REASON_LABELS = { accrual: 'Начисление', redeem: 'Оплата бонусами', refund: 'Возврат' };

export function statusBadge(status, label) {
  return `<span class="badge st-${esc(status)}">${esc(label || STATUS_LABELS[status] || status)}</span>`;
}

export function regChip(registered) {
  return registered ? '<span class="chip chip-green">Личный кабинет</span>' : '<span class="chip">Без аккаунта</span>';
}

export function carTitle(car) {
  return `${car.brand} ${car.model}${car.year ? `, ${car.year}` : ''}`;
}

// ─────────────────────────── Тосты ───────────────────────────

export function toast(message, type = 'success') {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const iconName = type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check';
  el.innerHTML = `${icon(iconName, 17)}<span>${esc(message)}</span>`;
  box.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 260);
  }, type === 'error' ? 5200 : 3400);
}

// ─────────────────────────── Модальные окна ───────────────────────────

export function field(label, inputHtml, hint = '') {
  return `<label class="field"><span class="field-label">${esc(label)}</span>${inputHtml}${hint ? `<span class="field-hint">${esc(hint)}</span>` : ''}</label>`;
}

/**
 * Открывает модальное окно с формой.
 * onSubmit(data, { form, close }) — может быть async; если бросит ошибку, она покажется в окне, а окно не закроется.
 */
export function openModal({ title, body, submitLabel = 'Сохранить', cancelLabel = 'Отмена', danger = false, wide = false, hideSubmit = false, onSubmit = null, onOpen = null, onClose = null }) {
  const root = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        <button type="button" class="icon-btn" data-modal-close aria-label="Закрыть">${icon('x')}</button>
      </div>
      <form class="modal-form" novalidate>
        <div class="modal-body">${body}<div class="modal-error" hidden></div></div>
        <div class="modal-foot">
          <button type="button" class="btn btn-ghost" data-modal-close>${esc(cancelLabel)}</button>
          ${hideSubmit ? '' : `<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${esc(submitLabel)}</button>`}
        </div>
      </form>
    </div>`;
  root.appendChild(wrap);

  const form = wrap.querySelector('form');
  const errBox = wrap.querySelector('.modal-error');
  const submitBtn = form.querySelector('button[type="submit"]');
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    wrap.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  document.addEventListener('keydown', onKey);
  // Клик по затемнённому фону закрывает окно
  wrap.addEventListener('mousedown', (e) => {
    if (e.target === wrap) close();
  });
  wrap.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', close));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return close();
    errBox.hidden = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form).entries());
      await onSubmit(data, { form, close });
      close();
    } catch (err) {
      errBox.textContent = err?.message || 'Не удалось выполнить действие';
      errBox.hidden = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  if (onOpen) onOpen(form, close, wrap);
  const first = form.querySelector('input:not([type="hidden"]):not([disabled]), select, textarea');
  if (first) setTimeout(() => first.focus(), 40);
  return { close, form, wrap };
}

/** Модальное окно подтверждения. Возвращает Promise<boolean>. */
export function confirmDialog({ title = 'Подтвердите действие', message = '', confirmLabel = 'Подтвердить', danger = false }) {
  return new Promise((resolve) => {
    let ok = false;
    openModal({
      title,
      body: `<p class="confirm-text">${esc(message)}</p>`,
      submitLabel: confirmLabel,
      danger,
      onSubmit: async () => {
        ok = true;
      },
      onClose: () => resolve(ok),
    });
  });
}

/** Закрывает все открытые модальные окна (например, при выходе из аккаунта). */
export function closeAllModals() {
  document.querySelectorAll('#modal-root .modal-backdrop').forEach((el) => el.remove());
}

/** Карточка ошибки/пустого состояния. */
export function emptyCard({ iconName = 'inbox', title, text = '', actionHtml = '' }) {
  return `<div class="card empty-state">
    <div class="empty-icon">${icon(iconName, 26)}</div>
    <h3>${esc(title)}</h3>
    ${text ? `<p>${esc(text)}</p>` : ''}
    ${actionHtml}
  </div>`;
}
