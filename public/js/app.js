// Точка входа фронтенда: загрузка сессии, каркас приложения (боковое меню, верхняя панель,
// колокольчик уведомлений), hash-роутер по ролям и подключение к SSE-потоку /api/events.
import { api } from './api.js';
import { state, bus, navigate, defaultHash } from './store.js';
import { icon, esc, initials, fmtDateTime, toast, closeAllModals, emptyCard, ROLE_LABELS } from './ui.js';
import { renderAuth } from './views/auth.js';
import { renderOrderList } from './views/orders.js';
import { renderOrderNew } from './views/orderNew.js';
import { renderOrderDetail } from './views/orderDetail.js';
import { renderClients, renderClientDetail } from './views/clients.js';
import { renderWarehouse } from './views/warehouse.js';
import { renderServices } from './views/services.js';
import { renderStaff } from './views/staff.js';
import { renderAnalytics } from './views/analytics.js';
import { renderSettings } from './views/settings.js';
import { renderSms } from './views/sms.js';
import { renderBonuses } from './views/bonuses.js';

const appRoot = document.getElementById('app');

// ─────────────────────────── Меню по ролям ───────────────────────────

const NAV = {
  owner: [
    { key: 'analytics', href: '#/analytics', label: 'Аналитика', icon: 'chart' },
    { key: 'orders', href: '#/orders', label: 'Заказ-наряды', icon: 'orders' },
    { key: 'clients', href: '#/clients', label: 'Клиенты', icon: 'users' },
    { key: 'warehouse', href: '#/warehouse', label: 'Склад', icon: 'box' },
    { key: 'services', href: '#/services', label: 'Прайс-услуг', icon: 'list' },
    { key: 'staff', href: '#/staff', label: 'Сотрудники', icon: 'user' },
    { key: 'sms', href: '#/sms', label: 'SMS-журнал', icon: 'chat' },
    { key: 'settings', href: '#/settings', label: 'Настройки', icon: 'sliders' },
  ],
  manager: [
    { key: 'orders', href: '#/orders', label: 'Заказ-наряды', icon: 'orders' },
    { key: 'clients', href: '#/clients', label: 'Клиенты', icon: 'users' },
    { key: 'warehouse', href: '#/warehouse', label: 'Склад', icon: 'box' },
    { key: 'services', href: '#/services', label: 'Прайс-услуг', icon: 'list' },
    { key: 'sms', href: '#/sms', label: 'SMS-журнал', icon: 'chat' },
  ],
  mechanic: [
    { key: 'orders', href: '#/orders', label: 'Мои заказы', icon: 'orders' },
    { key: 'warehouse', href: '#/warehouse', label: 'Склад', icon: 'box' },
    { key: 'services', href: '#/services', label: 'Прайс-услуг', icon: 'list' },
  ],
  client: [
    { key: 'orders', href: '#/orders', label: 'Мои заказы', icon: 'orders' },
    { key: 'bonuses', href: '#/bonuses', label: 'Мои бонусы', icon: 'gift' },
  ],
};

const ALL_STAFF = ['owner', 'manager', 'mechanic'];
const MANAGERS = ['owner', 'manager'];

// ─────────────────────────── Таблица маршрутов ───────────────────────────
// roles не указан — экран доступен всем авторизованным ролям.

const ROUTES = [
  {
    re: /^#\/orders$/,
    key: 'orders',
    title: (u) => (u.role === 'client' || u.role === 'mechanic' ? 'Мои заказы' : 'Заказ-наряды'),
    render: renderOrderList,
  },
  {
    re: /^#\/orders\/new$/,
    key: 'orders',
    title: 'Новый заказ-наряд',
    roles: MANAGERS,
    render: renderOrderNew,
  },
  {
    re: /^#\/orders\/(\d+)$/,
    key: 'orders',
    title: 'Заказ-наряд',
    render: renderOrderDetail,
  },
  {
    re: /^#\/clients$/,
    key: 'clients',
    title: 'Клиенты',
    roles: ALL_STAFF,
    render: renderClients,
  },
  {
    re: /^#\/clients\/(\d+)$/,
    key: 'clients',
    title: 'Карточка клиента',
    roles: ALL_STAFF,
    render: renderClientDetail,
  },
  { re: /^#\/warehouse$/, key: 'warehouse', title: 'Склад', roles: ALL_STAFF, render: renderWarehouse },
  { re: /^#\/services$/, key: 'services', title: 'Прайс-услуг', roles: ALL_STAFF, render: renderServices },
  { re: /^#\/staff$/, key: 'staff', title: 'Сотрудники', roles: ['owner'], render: renderStaff },
  { re: /^#\/analytics$/, key: 'analytics', title: 'Аналитика', roles: ['owner'], render: renderAnalytics },
  { re: /^#\/sms$/, key: 'sms', title: 'SMS-журнал', roles: MANAGERS, render: renderSms },
  { re: /^#\/settings$/, key: 'settings', title: 'Настройки', roles: ['owner'], render: renderSettings },
  { re: /^#\/bonuses$/, key: 'bonuses', title: 'Мои бонусы', roles: ['client'], render: renderBonuses },
];

// ─────────────────────────── Состояние приложения ───────────────────────────

let cleanup = null;       // функция очистки текущего экрана (отписки от SSE-событий, таймеры)
let eventSource = null;   // соединение SSE
let navSeq = 0;           // номер последней навигации (защита от гонок при быстром переключении)
let shell = null;         // ссылки на элементы каркаса

// ─────────────────────────── SSE ───────────────────────────

const SSE_EVENTS = ['order_created', 'order_updated', 'chat_message', 'notification', 'stock_updated', 'sms_sent'];

function setLive(online) {
  const dot = document.getElementById('live-dot');
  if (!dot) return;
  dot.classList.toggle('offline', !online);
  dot.title = online ? 'Живые обновления подключены' : 'Соединение с сервером потеряно — переподключаемся…';
}

function startEvents() {
  stopEvents();
  try {
    eventSource = new EventSource('/api/events');
  } catch {
    setLive(false);
    return;
  }
  eventSource.addEventListener('connected', () => setLive(true));
  eventSource.onopen = () => setLive(true);
  eventSource.onerror = () => setLive(false);
  for (const name of SSE_EVENTS) {
    eventSource.addEventListener(name, (e) => {
      let data = {};
      try {
        data = JSON.parse(e.data);
      } catch {
        /* некорректный JSON игнорируем */
      }
      if (name === 'notification') {
        state.unread = typeof data.unread === 'number' ? data.unread : state.unread + 1;
        updateBell();
        if (data.notification) toast(data.notification.title, 'info');
      }
      bus.emit(name, data);
    });
  }
}

function stopEvents() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

// ─────────────────────────── Каркас ───────────────────────────

function renderShell() {
  const user = state.user;
  const nav = NAV[user.role] || [];
  appRoot.innerHTML = `
    <div class="app" id="app-shell">
      <div class="sidebar-backdrop" data-close-menu></div>
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-logo">${icon('wrench', 21)}</div>
          <div>
            <div class="brand-name">Мастер Авто</div>
            <div class="brand-sub">CRM станции техобслуживания</div>
          </div>
        </div>
        <nav class="nav" aria-label="Главное меню">
          ${nav.map((item) => `<a class="nav-item" href="${item.href}" data-nav="${item.key}">${icon(item.icon, 18)}<span>${esc(item.label)}</span></a>`).join('')}
        </nav>
        <div class="sidebar-foot">
          <div class="me">
            <div class="avatar">${initials(user.full_name)}</div>
            <div style="min-width:0">
              <div class="me-name" title="${esc(user.full_name)}">${esc(user.full_name)}</div>
              <div class="me-role">${esc(ROLE_LABELS[user.role] || user.role)}</div>
            </div>
          </div>
          <button type="button" class="btn-logout" id="logout-btn" title="Выйти из аккаунта" aria-label="Выйти">${icon('logout', 17)}</button>
        </div>
      </aside>

      <div class="main">
        <header class="topbar">
          <button type="button" class="icon-btn menu-btn" id="menu-btn" aria-label="Открыть меню">${icon('menu', 20)}</button>
          <h1 class="topbar-title" id="topbar-title"></h1>
          <div class="topbar-actions">
            <span class="live-dot" id="live-dot" title="Живые обновления подключаются…"></span>
            <div class="bell-wrap" id="bell-wrap">
              <button type="button" class="icon-btn bell" id="bell-btn" aria-label="Уведомления">${icon('bell', 19)}<span class="bell-dot hidden" id="bell-dot">0</span></button>
              <div class="notif-panel hidden" id="notif-panel">
                <div class="notif-head">
                  <b>Уведомления</b>
                  <button type="button" class="link-btn" id="notif-read-all">Прочитать все</button>
                </div>
                <div class="notif-list" id="notif-list"><div class="notif-empty">Загрузка…</div></div>
              </div>
            </div>
          </div>
        </header>
        <div id="content-host"></div>
      </div>
    </div>`;

  shell = {
    el: document.getElementById('app-shell'),
    host: document.getElementById('content-host'),
    title: document.getElementById('topbar-title'),
    bellDot: document.getElementById('bell-dot'),
    bellBtn: document.getElementById('bell-btn'),
    panel: document.getElementById('notif-panel'),
    notifList: document.getElementById('notif-list'),
    bellWrap: document.getElementById('bell-wrap'),
  };
  updateBell();
}

function updateBell() {
  const dot = document.getElementById('bell-dot');
  if (!dot) return;
  const n = state.unread || 0;
  dot.textContent = n > 99 ? '99+' : String(n);
  dot.classList.toggle('hidden', n <= 0);
}

function setActiveNav(key) {
  document.querySelectorAll('.nav-item').forEach((a) => {
    a.classList.toggle('active', a.dataset.nav === key);
  });
}

function closeMenu() {
  shell?.el.classList.remove('menu-open');
}

// ─────────────────────────── Уведомления (колокольчик) ───────────────────────────

function closeNotif() {
  shell?.panel.classList.add('hidden');
}

async function loadNotifications() {
  if (!shell) return;
  try {
    const data = await api.get('/notifications');
    state.unread = data.unread;
    updateBell();
    if (data.items.length === 0) {
      shell.notifList.innerHTML = '<div class="notif-empty">Уведомлений пока нет</div>';
      return;
    }
    shell.notifList.innerHTML = data.items.map((n) => `
      <button type="button" class="notif-item ${n.is_read ? '' : 'unread'}" data-notif="${n.id}" data-order="${n.order_id ?? ''}" data-read="${n.is_read ? '1' : '0'}">
        <div class="notif-title">${esc(n.title)}</div>
        ${n.body ? `<div class="notif-body">${esc(n.body)}</div>` : ''}
        <div class="notif-time">${fmtDateTime(n.created_at)}</div>
      </button>`).join('');
  } catch (err) {
    shell.notifList.innerHTML = `<div class="notif-empty">${esc(err.message)}</div>`;
  }
}

async function toggleNotifPanel() {
  if (!shell) return;
  const willOpen = shell.panel.classList.contains('hidden');
  shell.panel.classList.toggle('hidden', !willOpen);
  if (willOpen) await loadNotifications();
}

async function onNotifClick(e) {
  const item = e.target.closest('[data-notif]');
  if (!item) return;
  const id = Number(item.dataset.notif);
  const orderId = item.dataset.order;
  const wasRead = item.dataset.read === '1';
  closeNotif();
  if (!wasRead) {
    try {
      const res = await api.post(`/notifications/${id}/read`);
      state.unread = res.unread;
      updateBell();
    } catch {
      /* уведомление могло быть уже прочитано */
    }
  }
  if (orderId) navigate(`#/orders/${orderId}`);
}

async function readAllNotifications() {
  try {
    const res = await api.post('/notifications/read-all');
    state.unread = res.unread ?? 0;
    updateBell();
    await loadNotifications();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─────────────────────────── Роутер ───────────────────────────

async function route() {
  if (!state.user || !shell) return;
  const mySeq = ++navSeq;

  // Старый экран больше не нужен: вызываем его очистку (отписки от событий, таймеры)
  if (cleanup) {
    try {
      cleanup();
    } catch {
      /* игнорируем */
    }
    cleanup = null;
  }
  closeNotif();
  closeMenu();

  let hash = location.hash || '';
  if (hash === '' || hash === '#' || hash === '#/' || hash === '#/login') {
    navigate(defaultHash(state.user));
    return;
  }

  const path = hash.split('?')[0].replace(/\/+$/, '') || '#';
  let routeDef = null;
  let params = [];
  for (const r of ROUTES) {
    const m = r.re.exec(path);
    if (m) {
      routeDef = r;
      params = m.slice(1);
      break;
    }
  }
  if (!routeDef) {
    navigate(defaultHash(state.user));
    return;
  }

  const user = state.user;
  const title = typeof routeDef.title === 'function' ? routeDef.title(user) : routeDef.title;
  if (shell?.title) shell.title.textContent = title;
  setActiveNav(routeDef.key);

  // Каждый экран получает собственный контейнер: старые обработчики событий
  // остаются на «отсоединённом» элементе и не мешают новому экрану.
  const page = document.createElement('div');
  page.className = 'page';
  shell.host.replaceChildren(page);

  if (routeDef.roles && !routeDef.roles.includes(user.role)) {
    page.innerHTML = emptyCard({
      iconName: 'alert',
      title: 'Раздел недоступен для вашей роли',
      text: 'Если вам нужен доступ, обратитесь к владельцу СТО.',
      actionHtml: `<a class="btn btn-primary" href="${defaultHash(user)}">На главную</a>`,
    });
    return;
  }

  let result;
  try {
    result = await routeDef.render(page, params);
  } catch (err) {
    console.error('Ошибка отрисовки экрана:', err);
    if (page.isConnected) {
      page.innerHTML = `<div class="card empty-state"><h3>Не удалось открыть раздел</h3><p>${esc(err?.message || 'Неизвестная ошибка')}</p></div>`;
    }
    return;
  }
  const cleanupFn = typeof result === 'function' ? result : null;
  if (mySeq !== navSeq || !page.isConnected) {
    // Пока экран загружался, пользователь уже перешёл в другой раздел — сразу отписываемся
    if (cleanupFn) cleanupFn();
    return;
  }
  cleanup = cleanupFn;
}

// ─────────────────────────── Вход и выход ───────────────────────────

function applySession(data) {
  state.user = data.user;
  state.settings = data.settings;
  state.unread = data.user?.unread_notifications ?? 0;
}

function stopApp() {
  if (cleanup) {
    try {
      cleanup();
    } catch {
      /* игнорируем */
    }
    cleanup = null;
  }
  stopEvents();
  state.user = null;
  state.settings = null;
  state.unread = 0;
  shell = null;
  closeAllModals();
}

function showAuth() {
  stopApp();
  renderAuth(appRoot, onAuthSuccess);
}

async function onAuthSuccess() {
  try {
    const data = await api.get('/auth/me');
    applySession(data);
  } catch (err) {
    toast(err.message, 'error');
    showAuth();
    return;
  }
  startApp(true);
}

function startApp(goHome = false) {
  renderShell();
  startEvents();
  // Переход по hash вызовет событие hashchange → route(). Если адрес не изменился,
  // navigate() сам инициирует hashchange, поэтому экран в любом случае отрисуется.
  if (goHome || location.hash === '#/login' || !location.hash || location.hash === '#/' || location.hash === '#') {
    navigate(defaultHash(state.user));
  } else {
    route();
  }
}

async function logout() {
  try {
    await api.post('/auth/logout');
  } catch {
    /* даже если запрос не прошёл, выходим локально */
  }
  location.hash = '#/login';
  showAuth();
  toast('Вы вышли из системы', 'info');
}

// ─────────────────────────── Глобальные обработчики ───────────────────────────

window.addEventListener('hashchange', () => {
  route();
});

// Сессия истекла или отключена (401 от API, кроме /api/auth/*)
window.addEventListener('auth:expired', () => {
  if (!state.user) return;
  showAuth();
  toast('Сессия истекла. Войдите снова.', 'info');
});

document.addEventListener('click', (e) => {
  if (!shell) return;
  if (e.target.closest('#menu-btn')) {
    shell.el.classList.toggle('menu-open');
    return;
  }
  if (e.target.closest('[data-close-menu]') || e.target.closest('.nav-item')) {
    closeMenu();
    return;
  }
  if (e.target.closest('#logout-btn')) {
    logout();
    return;
  }
  if (e.target.closest('#bell-btn')) {
    toggleNotifPanel();
    return;
  }
  if (e.target.closest('#notif-read-all')) {
    readAllNotifications();
    return;
  }
  const notif = e.target.closest('[data-notif]');
  if (notif) {
    onNotifClick(e);
    return;
  }
  if (!e.target.closest('#bell-wrap')) closeNotif();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeNotif();
});

// ─────────────────────────── Старт ───────────────────────────

async function boot() {
  try {
    const data = await api.get('/auth/me');
    applySession(data);
    startApp();
  } catch (err) {
    if (err.status && err.status !== 401) toast(err.message, 'error');
    showAuth();
  }
}

boot();
