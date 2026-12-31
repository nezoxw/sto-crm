// Бонусная система: журнал операций и правила начисления/списания.
// Баланс клиента — это сумма всех строк bonus_transactions по его client_id.
import { db, nowIso } from '../db/db.js';
import { ApiError } from '../lib/http.js';
import { getSettings } from './settings.js';

/** Текущий бонусный баланс клиента. */
export function getBalance(clientId) {
  return db.prepare('SELECT COALESCE(SUM(amount), 0) AS balance FROM bonus_transactions WHERE client_id = ?').get(clientId).balance;
}

/** История бонусных операций клиента (новые сверху). */
export function listTransactions(clientId, limit = 200) {
  return db.prepare(`
    SELECT b.id, b.order_id, b.amount, b.reason, b.comment, b.created_at, o.number AS order_number
    FROM bonus_transactions b
    LEFT JOIN orders o ON o.id = b.order_id
    WHERE b.client_id = ?
    ORDER BY b.created_at DESC, b.id DESC
    LIMIT ?
  `).all(clientId, limit);
}

/**
 * Максимум бонусов, который можно списать в заказе с суммой subtotal.
 * Ограничение задаётся настройкой bonus_max_redeem_percent (по умолчанию 30%).
 * 1 бонус = 1 рубль, поэтому максимум округляется вниз до целого.
 */
export function maxRedeemable(subtotal) {
  const { bonus_max_redeem_percent } = getSettings();
  return Math.floor((Math.max(0, subtotal) * bonus_max_redeem_percent) / 100);
}

/**
 * Меняет сумму бонусов, списываемых в заказе (old → new), и пишет разницу в журнал.
 * Вызывается ТОЛЬКО внутри транзакции (see withTransaction в orders.js).
 *
 * @param order   строка из таблицы orders (id, number, bonus_redeemed, client_id)
 * @param client  строка из таблицы clients (id, user_id)
 */
export function changeOrderRedemption({ order, newRedeemed, client, subtotal }) {
  const oldRedeemed = order.bonus_redeemed;
  if (newRedeemed === oldRedeemed) return;

  const { bonus_max_redeem_percent } = getSettings();
  const max = maxRedeemable(subtotal);
  if (newRedeemed > max) {
    throw new ApiError(400, `Бонусами можно оплатить не более ${max} бонусов (${bonus_max_redeem_percent}% от суммы заказа)`);
  }
  if (newRedeemed > 0 && !client.user_id) {
    throw new ApiError(400, 'Клиент не зарегистрирован — бонусы ему недоступны');
  }

  const delta = newRedeemed - oldRedeemed; // > 0 — списываем больше, < 0 — возвращаем часть
  if (delta > 0) {
    const balance = getBalance(client.id);
    if (delta > balance) {
      throw new ApiError(400, `Недостаточно бонусов: доступно ${balance}, требуется ${delta}`);
    }
    db.prepare('INSERT INTO bonus_transactions (client_id, order_id, amount, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      client.id, order.id, -delta, 'redeem', `Оплата бонусами по заказу ${order.number}`, nowIso(),
    );
  } else {
    db.prepare('INSERT INTO bonus_transactions (client_id, order_id, amount, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      client.id, order.id, -delta, 'refund', `Возврат бонусов по заказу ${order.number}`, nowIso(),
    );
  }
  db.prepare('UPDATE orders SET bonus_redeemed = ? WHERE id = ?').run(newRedeemed, order.id);
}

/**
 * Начисляет бонусы за завершённый (выданный) заказ зарегистрированному клиенту.
 * Процент берётся из настроек. Возвращает начисленную сумму (0 — если не начислено).
 */
export function accrueForOrder({ order, client, total }) {
  if (!client.user_id) return 0; // незарегистрированным клиентам бонусы не начисляются
  const { bonus_accrual_percent } = getSettings();
  const amount = Math.round((total * bonus_accrual_percent) / 100);
  if (amount <= 0) return 0;

  db.prepare('INSERT INTO bonus_transactions (client_id, order_id, amount, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    client.id, order.id, amount, 'accrual', `Начисление бонусов за заказ ${order.number}`, nowIso(),
  );
  return amount;
}

/**
 * Возвращает списанные бонусы при отмене заказа и обнуляет bonus_redeemed у заказа.
 * Возвращает сумму возврата.
 */
export function refundOrderRedemption({ order, client }) {
  const amount = order.bonus_redeemed;
  if (!amount) return 0;
  db.prepare('INSERT INTO bonus_transactions (client_id, order_id, amount, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    client.id, order.id, amount, 'refund', `Возврат бонусов при отмене заказа ${order.number}`, nowIso(),
  );
  db.prepare('UPDATE orders SET bonus_redeemed = 0 WHERE id = ?').run(order.id);
  return amount;
}
