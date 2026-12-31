// Настройки системы (только владелец): название компании, параметры бонусной программы
// и дублирование SMS зарегистрированным клиентам. Справа — живой пример расчёта бонусов.
import { api } from '../api.js';
import { state } from '../store.js';
import { icon, esc, fmtMoney, fmtNum, toast } from '../ui.js';

export async function renderSettings(container) {
  const s = state.settings || { company_name: 'Мастер Авто', bonus_accrual_percent: 5, bonus_max_redeem_percent: 30, sms_registered_clients: false };
  let saving = false;

  container.innerHTML = `
    <div class="detail-grid">
      <form class="card" id="settings-form" novalidate>
        <div class="card-head"><h2>Параметры CRM</h2></div>
        <div class="card-body stack" style="gap:18px">
          <label class="field">
            <span class="field-label">Название компании</span>
            <input class="input" name="company_name" value="${esc(s.company_name)}" maxlength="80">
            <span class="field-hint">Используется в текстах SMS и уведомлений клиентам.</span>
          </label>

          <div class="form-grid">
            <label class="field">
              <span class="field-label">Начисление бонусов, %</span>
              <input class="input" name="bonus_accrual_percent" type="number" min="0" max="100" step="1" value="${esc(s.bonus_accrual_percent)}">
              <span class="field-hint">Сколько процентов от суммы к оплате получает зарегистрированный клиент при выдаче заказа. Начисление округляется до целого бонуса.</span>
            </label>
            <label class="field">
              <span class="field-label">Оплата бонусами, не более %</span>
              <input class="input" name="bonus_max_redeem_percent" type="number" min="0" max="100" step="1" value="${esc(s.bonus_max_redeem_percent)}">
              <span class="field-hint">Максимальная доля суммы заказа, которую можно оплатить бонусами (1 бонус = 1 ₽). Лимит округляется вниз до целого.</span>
            </label>
          </div>

          <label class="switch-row">
            <input type="checkbox" name="sms_registered_clients" ${s.sms_registered_clients ? 'checked' : ''}>
            <span>
              <b>Дублировать SMS зарегистрированным клиентам</b>
              <span class="field-hint">По умолчанию зарегистрированные клиенты получают уведомление о готовности автомобиля только в личный кабинет. Если включить — SMS уйдёт дополнительно (например, если клиент редко заходит в кабинет).</span>
            </span>
          </label>

          <div class="modal-note">Изменения вступают в силу сразу после сохранения: новые заказы будут рассчитываться по новым процентам. Уже начисленные бонусы и выданные заказы не пересчитываются.</div>

          <div>
            <button type="submit" class="btn btn-primary" id="settings-save">${icon('check', 17)} Сохранить настройки</button>
          </div>
        </div>
      </form>

      <aside class="stack">
        <section class="card summary-card">
          <div class="card-head"><h2>Живой пример расчёта</h2><span class="muted small">1 бонус = 1 ₽</span></div>
          <div class="card-body stack" style="gap:14px">
            <label class="field">
              <span class="field-label">Сумма заказа (работы + материалы)</span>
              <input class="input" id="ex-sum" type="number" min="0" step="100" value="5000">
            </label>
            <div>
              <div class="tot-row"><span>Клиент оплатит бонусами (не более)</span><b id="ex-max">—</b></div>
              <div class="tot-row"><span>Начислим после выдачи заказа</span><b class="plus" id="ex-accrual">—</b></div>
              <div class="tot-row tot-total"><span>К оплате деньгами</span><span id="ex-total">—</span></div>
            </div>
            <div class="field-hint" id="ex-note"></div>
          </div>
        </section>

        <section class="card">
          <div class="card-head"><h2>Как работает бонусная программа</h2></div>
          <div class="card-body info-list">
            <div class="info-row"><span>Кому доступны бонусы</span><span>Только зарегистрированным клиентам</span></div>
            <div class="info-row"><span>Когда начисляются</span><span>При переводе заказа в «Выдан»</span></div>
            <div class="info-row"><span>От чего считается начисление</span><span>% от суммы к оплате</span></div>
            <div class="info-row"><span>Когда списываются</span><span>При создании или изменении заказа</span></div>
            <div class="info-row"><span>При отмене заказа</span><span>Списанные бонусы возвращаются</span></div>
            <div class="info-row"><span>Журнал операций</span><span>Хранит каждое начисление и списание</span></div>
          </div>
        </section>
      </aside>
    </div>`;

  const form = container.querySelector('#settings-form');
  const exSum = container.querySelector('#ex-sum');
  const exMax = container.querySelector('#ex-max');
  const exAccrual = container.querySelector('#ex-accrual');
  const exTotal = container.querySelector('#ex-total');
  const exNote = container.querySelector('#ex-note');

  function recalcExample() {
    const sum = Math.max(0, Number(exSum.value) || 0);
    const accr = Math.min(100, Math.max(0, Math.floor(Number(form.elements.bonus_accrual_percent.value) || 0)));
    const redeem = Math.min(100, Math.max(0, Math.floor(Number(form.elements.bonus_max_redeem_percent.value) || 0)));
    const maxBonus = Math.floor((sum * redeem) / 100);
    const accrual = Math.round((sum * accr) / 100);
    exMax.textContent = `${fmtNum(maxBonus)} бонусов (${fmtMoney(maxBonus)})`;
    exAccrual.textContent = `+${fmtNum(accrual)} бонусов`;
    exTotal.textContent = fmtMoney(Math.max(0, sum - Math.min(maxBonus, sum)));
    exNote.textContent = `Пример: заказ на ${fmtMoney(sum)}. Если у клиента достаточно бонусов, он может оплатить ими до ${fmtNum(maxBonus)} ₽ (${redeem}% суммы). После выдачи заказа на счёт вернётся ${fmtNum(accrual)} ${accrual === 1 ? 'бонус' : 'бонусов'} (${accr}% от суммы к оплате).`;
  }

  exSum.addEventListener('input', recalcExample);
  form.addEventListener('input', (e) => {
    if (e.target.name === 'bonus_accrual_percent' || e.target.name === 'bonus_max_redeem_percent') recalcExample();
  });
  recalcExample();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (saving) return;
    const accr = Number(form.elements.bonus_accrual_percent.value);
    const redeem = Number(form.elements.bonus_max_redeem_percent.value);
    if (!Number.isInteger(accr) || accr < 0 || accr > 100) return toast('Процент начисления — целое число от 0 до 100', 'error');
    if (!Number.isInteger(redeem) || redeem < 0 || redeem > 100) return toast('Процент оплаты бонусами — целое число от 0 до 100', 'error');
    if (!form.elements.company_name.value.trim()) return toast('Укажите название компании', 'error');

    saving = true;
    const btn = container.querySelector('#settings-save');
    if (btn) btn.disabled = true;
    try {
      const res = await api.put('/settings', {
        company_name: form.elements.company_name.value.trim(),
        bonus_accrual_percent: accr,
        bonus_max_redeem_percent: redeem,
        sms_registered_clients: form.elements.sms_registered_clients.checked,
      });
      state.settings = res.settings;
      toast('Настройки сохранены');
    } catch (err) {
      toast(err.message, 'error');
    }
    saving = false;
    const again = container.querySelector('#settings-save');
    if (again) again.disabled = false;
  });

  return () => {
    /* нечего очищать: обработчики на элементах внутри контейнера */
  };
}
