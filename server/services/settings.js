// Настройки системы: хранятся в таблице settings как пары «ключ — значение».
import { db } from '../db/db.js';
import { flag, text, num } from '../lib/http.js';

/** Возвращает настройки с приведёнными типами. */
export function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const raw = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    company_name: raw.company_name || 'Мастер Авто',
    bonus_accrual_percent: Number(raw.bonus_accrual_percent ?? 5),
    bonus_max_redeem_percent: Number(raw.bonus_max_redeem_percent ?? 30),
    sms_registered_clients: raw.sms_registered_clients === '1',
  };
}

/** Обновляет переданные настройки (только владелец, см. settings.routes.js). */
export function updateSettings(payload) {
  const current = getSettings();
  const next = {
    company_name: payload.company_name !== undefined ? text(payload.company_name, 'Название компании', { max: 80 }) : current.company_name,
    bonus_accrual_percent:
      payload.bonus_accrual_percent !== undefined
        ? num(payload.bonus_accrual_percent, 'Процент начисления бонусов', { min: 0, max: 100, integer: true })
        : current.bonus_accrual_percent,
    bonus_max_redeem_percent:
      payload.bonus_max_redeem_percent !== undefined
        ? num(payload.bonus_max_redeem_percent, 'Максимальный процент оплаты бонусами', { min: 0, max: 100, integer: true })
        : current.bonus_max_redeem_percent,
    sms_registered_clients: payload.sms_registered_clients !== undefined ? flag(payload.sms_registered_clients) : current.sms_registered_clients,
  };

  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [key, value] of Object.entries(next)) {
    upsert.run(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  }
  return getSettings();
}
