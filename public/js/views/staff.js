// Сотрудники (только владелец): список учётных записей, создание, редактирование,
// смена пароля и отключение. Пароли хранятся на сервере в виде scrypt-хеша.
import { api } from '../api.js';
import { state } from '../store.js';
import { icon, esc, fmtDateTime, initials, toast, openModal, field, ROLE_LABELS } from '../ui.js';

export async function renderStaff(container) {
  let staff = [];
  let seq = 0;

  container.innerHTML = `
    <div class="hint-banner">${icon('info', 17)}<span>Сотрудники входят в систему по логину и паролю. Отключённый сотрудник не сможет войти, а его активные сессии завершатся. Клиенты в этом списке не показываются — они в разделе «Клиенты».</span></div>
    <div class="page-head">
      <div class="tabs" id="staff-tabs">
        <button type="button" class="tab active" data-role="">Все сотрудники</button>
        <button type="button" class="tab" data-role="owner">Владельцы</button>
        <button type="button" class="tab" data-role="manager">Менеджеры</button>
        <button type="button" class="tab" data-role="mechanic">Механики</button>
      </div>
      <div class="page-actions">
        <button type="button" class="btn btn-primary" data-action="new-staff">${icon('plus', 17)} Добавить сотрудника</button>
      </div>
    </div>
    <div id="staff-region" class="card table-wrap"><div class="loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#staff-region');
  const tabsEl = container.querySelector('#staff-tabs');
  let roleFilter = '';

  function paintRows() {
    const rows = roleFilter ? staff.filter((s) => s.role === roleFilter) : staff;
    if (rows.length === 0) {
      region.innerHTML = `<div class="empty-state"><div class="empty-icon">${icon('users', 26)}</div><h3>Сотрудников нет</h3><p>Добавьте первого сотрудника.</p></div>`;
      return;
    }
    region.innerHTML = `<table class="table">
      <thead><tr><th>Сотрудник</th><th>Роль</th><th>Логин</th><th>Телефон</th><th>Статус</th><th></th></tr></thead>
      <tbody>
        ${rows.map((s) => `<tr>
          <td>
            <div class="cell-stack">
              <div class="avatar avatar-sm">${initials(s.full_name)}</div>
              <div>
                <div class="cell-main">${esc(s.full_name)}${s.id === state.user.id ? ' <span class="chip chip-xs chip-blue">это вы</span>' : ''}</div>
                <div class="cell-sub">в системе с ${fmtDateTime(s.created_at)}</div>
              </div>
            </div>
          </td>
          <td><span class="badge badge-plain role-${esc(s.role)}">${esc(ROLE_LABELS[s.role] || s.role)}</span></td>
          <td><code>${esc(s.login)}</code></td>
          <td class="nowrap">${s.phone ? esc(s.phone) : '<span class="muted">—</span>'}</td>
          <td>${s.is_active ? '<span class="chip chip-green">Активен</span>' : '<span class="chip chip-red">Отключён</span>'}</td>
          <td class="right nowrap">
            <button type="button" class="btn btn-outline btn-sm" data-action="edit-staff" data-id="${s.id}">${icon('edit', 14)} Изменить</button>
          </td>
        </tr>`).join('')}
      </tbody>
    </table>`;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/staff');
      if (mySeq !== seq || !container.isConnected) return;
      staff = data.staff;
      paintRows();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  function openCreateModal() {
    openModal({
      title: 'Новый сотрудник',
      submitLabel: 'Создать',
      body: `<div class="form-grid">
          ${field('ФИО', '<input class="input" name="full_name" placeholder="Иван Петров" maxlength="120">')}
          ${field('Роль', `<select class="select" name="role">
            <option value="mechanic">Механик</option>
            <option value="manager">Менеджер</option>
            <option value="owner">Владелец</option>
          </select>`)}
        </div>
        <div class="form-grid">
          ${field('Логин', '<input class="input" name="login" placeholder="mech4" maxlength="50" autocomplete="off">', 'Латинские буквы, цифры, без пробелов.')}
          ${field('Телефон (необязательно)', '<input class="input" name="phone" type="tel" placeholder="+7 900 000-00-00">')}
        </div>
        ${field('Пароль', '<input class="input" name="password" type="password" placeholder="Не менее 6 символов" autocomplete="new-password">')}`,
      onSubmit: async (data) => {
        await api.post('/staff', {
          full_name: data.full_name,
          role: data.role,
          login: data.login,
          phone: data.phone || undefined,
          password: data.password,
        });
        toast('Сотрудник создан');
        await load();
      },
    });
  }

  function openEditModal(member) {
    const isSelf = member.id === state.user.id;
    openModal({
      title: `Сотрудник: ${member.full_name}`,
      submitLabel: 'Сохранить',
      body: `<div class="modal-note">Логин <code>${esc(member.login)}</code> и роль «${esc(ROLE_LABELS[member.role] || member.role)}» не изменяются — при необходимости создайте новую учётную запись.</div>
        <div class="form-grid">
          ${field('ФИО', `<input class="input" name="full_name" value="${esc(member.full_name)}" maxlength="120">`)}
          ${field('Телефон', `<input class="input" name="phone" type="tel" value="${esc(member.phone || '')}" placeholder="+7 900 000-00-00">`)}
        </div>
        ${field('Новый пароль (необязательно)', '<input class="input" name="password" type="password" placeholder="Оставьте пустым, чтобы не менять" autocomplete="new-password">')}
        <label class="switch-row">
          <input type="checkbox" name="is_active" ${member.is_active ? 'checked' : ''} ${isSelf ? 'disabled' : ''}>
          <span><b>Учётная запись активна</b><span class="field-hint">${isSelf ? 'Нельзя отключить собственную учётную запись.' : 'Если снять галочку, сотрудник не сможет войти, а его текущие сессии закроются.'}</span></span>
        </label>`,
      onSubmit: async (data, { form }) => {
        const payload = { full_name: data.full_name, phone: data.phone || null };
        if (data.password) payload.password = data.password;
        if (!isSelf) payload.is_active = form.elements.is_active.checked;
        await api.patch(`/staff/${member.id}`, payload);
        toast('Данные сотрудника сохранены');
        await load();
      },
    });
  }

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-role]');
    if (!btn) return;
    roleFilter = btn.dataset.role;
    tabsEl.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
    paintRows();
  });

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'new-staff') return openCreateModal();
    if (btn.dataset.action === 'edit-staff') {
      const m = staff.find((x) => x.id === Number(btn.dataset.id));
      if (m) openEditModal(m);
    }
  });

  await load();
  return () => {
    seq++;
  };
}
