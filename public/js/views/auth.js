// Экран входа и регистрации клиента.
// После успешного входа/регистрации вызывается onSuccess() — приложение загружает профиль и открывает CRM.
import { api } from '../api.js';
import { esc, icon, field } from '../ui.js';

const DEMO_ACCOUNTS = [
  { label: 'Владелец', login: 'owner', password: 'owner123' },
  { label: 'Менеджер', login: 'manager', password: 'manager123' },
  { label: 'Механик', login: 'mech1', password: 'mech123' },
  { label: 'Клиент', login: '+7 900 111-22-33', password: 'client123' },
];

export function renderAuth(root, onSuccess) {
  let mode = 'login'; // 'login' | 'register'
  let busy = false;

  function paint() {
    root.innerHTML = `
      <div class="auth-page">
        <div class="auth-wrap">
          <aside class="auth-hero">
            <div>
              <div class="brand" style="padding:0">
                <div class="brand-logo">${icon('wrench', 22)}</div>
                <div>
                  <div class="brand-name">Мастер Авто</div>
                  <div class="brand-sub">CRM для станции технического обслуживания</div>
                </div>
              </div>
              <div style="margin-top:34px">
                <h2>Все заказ-наряды, склад и клиенты — в одном окне</h2>
                <p>Система для ежедневной работы СТО: от приёма автомобиля до выдачи и аналитики владельца.</p>
              </div>
              <div class="auth-features">
                <div class="auth-feature">${icon('orders', 17)}<span>Менеджер оформляет заказ-наряд — механик сразу видит его у себя</span></div>
                <div class="auth-feature">${icon('chat', 17)}<span>Чат механика с клиентом: дополнительные работы, запчасти, вопросы</span></div>
                <div class="auth-feature">${icon('bell', 17)}<span>Клиент узнаёт о готовности автомобиля: в личном кабинете или по SMS</span></div>
                <div class="auth-feature">${icon('box', 17)}<span>Материалы списываются со склада автоматически, остатки всегда точные</span></div>
                <div class="auth-feature">${icon('chart', 17)}<span>Владелец видит выручку, средний чек и статистику по механикам</span></div>
              </div>
            </div>
            <div style="font-size:12.5px;color:#7d8db0">Учебный проект · Node.js + Express + SQLite · JavaScript</div>
          </aside>

          <section class="auth-card">
            <h1>${mode === 'login' ? 'Вход в систему' : 'Регистрация клиента'}</h1>
            <p class="muted" style="margin:4px 0 0">
              ${mode === 'login' ? 'Сотрудники входят по логину, клиенты — по номеру телефона.' : 'Личный кабинет откроет историю ремонтов, уведомления и бонусы.'}
            </p>

            <div class="auth-tabs" role="tablist">
              <button type="button" class="auth-tab ${mode === 'login' ? 'active' : ''}" data-mode="login">Вход</button>
              <button type="button" class="auth-tab ${mode === 'register' ? 'active' : ''}" data-mode="register">Регистрация</button>
            </div>

            ${mode === 'login' ? loginFormHtml() : registerFormHtml()}
            <div class="auth-error" id="auth-error" hidden></div>

            ${mode === 'login' ? `
              <div class="auth-demo">
                <div class="auth-demo-title">Демо-доступы (нажмите, чтобы подставить):</div>
                <div class="demo-chips">
                  ${DEMO_ACCOUNTS.map((a, i) => `<button type="button" class="demo-chip" data-demo="${i}">${esc(a.label)}</button>`).join('')}
                </div>
              </div>` : ''}
          </section>
        </div>
      </div>`;

    const form = root.querySelector('#auth-form');
    const errBox = root.querySelector('#auth-error');

    root.querySelectorAll('[data-mode]').forEach((btn) =>
      btn.addEventListener('click', () => {
        mode = btn.dataset.mode;
        paint();
      }),
    );

    root.querySelectorAll('[data-demo]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const acc = DEMO_ACCOUNTS[Number(btn.dataset.demo)];
        form.elements.login.value = acc.login;
        form.elements.password.value = acc.password;
        form.elements.password.focus();
      }),
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return;
      errBox.hidden = true;
      const data = Object.fromEntries(new FormData(form).entries());

      if (mode === 'login' && (!data.login?.trim() || !data.password)) {
        return showError('Введите логин и пароль');
      }
      if (mode === 'register') {
        if (!data.full_name?.trim()) return showError('Укажите ФИО');
        if (!data.phone?.trim()) return showError('Укажите номер телефона');
        if (String(data.password || '').length < 6) return showError('Пароль должен быть не короче 6 символов');
      }

      busy = true;
      const submit = form.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        if (mode === 'login') {
          await api.post('/auth/login', { login: data.login, password: data.password });
        } else {
          await api.post('/auth/register', { full_name: data.full_name, phone: data.phone, password: data.password });
        }
        onSuccess();
      } catch (err) {
        showError(err.message);
        busy = false;
        if (submit) submit.disabled = false;
      }
    });

    function showError(message) {
      errBox.textContent = message;
      errBox.hidden = false;
    }
  }

  paint();
}

function loginFormHtml() {
  return `
    <form id="auth-form" class="auth-form" novalidate>
      ${field('Логин или телефон', '<input class="input" name="login" autocomplete="username" placeholder="manager или +7 900 111-22-33">')}
      ${field('Пароль', '<input class="input" name="password" type="password" autocomplete="current-password" placeholder="••••••••">')}
      <button type="submit" class="btn btn-primary btn-block" style="margin-top:4px">Войти</button>
    </form>`;
}

function registerFormHtml() {
  return `
    <form id="auth-form" class="auth-form" novalidate>
      ${field('ФИО', '<input class="input" name="full_name" autocomplete="name" placeholder="Иван Иванов">')}
      ${field('Телефон', '<input class="input" name="phone" type="tel" autocomplete="tel" placeholder="+7 900 123-45-67">', 'Если вы уже обслуживались у нас, укажите тот же телефон — история заказов и бонусы сохранятся.')}
      ${field('Пароль', '<input class="input" name="password" type="password" autocomplete="new-password" placeholder="Не менее 6 символов">')}
      <button type="submit" class="btn btn-primary btn-block" style="margin-top:4px">Зарегистрироваться</button>
    </form>`;
}
