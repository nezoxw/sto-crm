// Уведомления: сообщения в личный кабинет, SMS-шлюз (имитация) и правила их отправки.
import { db, nowIso } from '../db/db.js';
import { broadcastRoles, sendToUser } from '../lib/events.js';
import { getSettings } from './settings.js';

// ─────────────────────────── уведомления в кабинете ───────────────────────────

const formatNotification = (row) => ({ ...row, is_read: Boolean(row.is_read) });

export function unreadCount(userId) {
  return db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).n;
}

export function listNotifications(userId, limit = 50) {
  return db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(userId, limit).map(formatNotification);
}

/**
 * Создаёт уведомление в кабинете и сразу отправляет его по SSE,
 * чтобы счётчик и список обновились без перезагрузки страницы.
 */
export function createNotification(userId, { title, body = '', orderId = null }) {
  const res = db.prepare('INSERT INTO notifications (user_id, order_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
    userId, orderId, title, body, nowIso(),
  );
  const notification = formatNotification(db.prepare('SELECT * FROM notifications WHERE id = ?').get(Number(res.lastInsertRowid)));
  sendToUser(userId, 'notification', { notification, unread: unreadCount(userId) });
  return notification;
}

export function markNotificationRead(userId, notificationId) {
  const res = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(notificationId, userId);
  return res.changes > 0;
}

export function markAllNotificationsRead(userId) {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(userId);
}

// ─────────────────────────── SMS-шлюз (имитация) ───────────────────────────

/**
 * Отправка SMS. Сейчас это имитация: сообщение сохраняется в журнал sms_log,
 * выводится в консоль сервера и показывается в разделе «SMS-журнал».
 *
 * Чтобы подключить реальный шлюз (SMS.ru, Twilio, SMSC и т.п.),
 * достаточно заменить тело этой функции на HTTP-запрос к API провайдера —
 * остальной код трогать не нужно, он вызывает только sendSms().
 */
export function sendSms({ phone, message, orderId = null }) {
  const res = db.prepare("INSERT INTO sms_log (phone, message, order_id, provider, status, created_at) VALUES (?, ?, ?, 'simulated', 'sent', ?)").run(
    phone, message, orderId, nowIso(),
  );
  const sms = db.prepare('SELECT * FROM sms_log WHERE id = ?').get(Number(res.lastInsertRowid));
  console.log(`[SMS → ${phone}] ${message}`);
  broadcastRoles(['owner', 'manager'], 'sms_sent', { sms });
  return sms;
}

export function listSmsLog(limit = 100) {
  return db.prepare(`
    SELECT s.*, o.number AS order_number
    FROM sms_log s
    LEFT JOIN orders o ON o.id = s.order_id
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT ?
  `).all(limit);
}

// ─────────────────────────── правила уведомления клиентов ───────────────────────────

const carLabel = (car) => `${car.brand} ${car.model}${car.plate ? ` (${car.plate})` : ''}`;

/**
 * Уведомление о готовности автомобиля.
 *  • зарегистрированный клиент — уведомление в личном кабинете;
 *  • незарегистрированный — SMS;
 *  • если включена настройка sms_registered_clients — SMS получает и зарегистрированный.
 * Возвращает список использованных каналов: ['cabinet', 'sms'].
 */
export function notifyOrderReady({ order, client, car }) {
  const settings = getSettings();
  const label = carLabel(car);
  const channels = [];

  if (client.user_id) {
    createNotification(client.user_id, {
      title: 'Ваш автомобиль готов!',
      body: `Автомобиль ${label} готов к выдаче. Заказ-наряд ${order.number}.`,
      orderId: order.id,
    });
    channels.push('cabinet');
  }

  if (!client.user_id || settings.sms_registered_clients) {
    sendSms({
      phone: client.phone,
      message: `${settings.company_name}: ваш автомобиль ${label} готов к выдаче! Заказ-наряд ${order.number}. Ждём вас.`,
      orderId: order.id,
    });
    channels.push('sms');
  }

  return channels;
}

/** Уведомление зарегистрированного клиента о создании заказа. */
export function notifyClientOrderCreated({ order, client, car }) {
  if (!client.user_id) return;
  createNotification(client.user_id, {
    title: `Заказ-наряд ${order.number} принят`,
    body: `Автомобиль ${carLabel(car)}: ${order.description || 'работы согласованы с менеджером'}.`,
    orderId: order.id,
  });
}

/** Уведомление зарегистрированного клиента о смене статуса (кроме ready, completed, cancelled). */
export function notifyClientOrderStatus({ order, client, status, comment = '', mechanicName = '' }) {
  if (!client.user_id) return;
  const number = order.number;
  if (status === 'in_progress') {
    createNotification(client.user_id, {
      title: `Заказ-наряд ${number} в работе`,
      body: mechanicName ? `Механик ${mechanicName} приступил к работам.` : 'Механик приступил к работам.',
      orderId: order.id,
    });
  } else if (status === 'waiting_parts') {
    createNotification(client.user_id, {
      title: `Заказ-наряд ${number}: ожидание запчастей`,
      body: comment || 'Ожидаем поступление необходимых деталей.',
      orderId: order.id,
    });
  } else if (status === 'cancelled') {
    createNotification(client.user_id, {
      title: `Заказ-наряд ${number} отменён`,
      body: comment || 'Если это ошибка — свяжитесь с администратором СТО.',
      orderId: order.id,
    });
  }
}

/** Уведомление зарегистрированного клиента о закрытии заказа и начислении бонусов. */
export function notifyClientOrderCompleted({ order, client, bonusAccrued = 0 }) {
  if (!client.user_id) return;
  const { company_name } = getSettings();
  createNotification(client.user_id, {
    title: `Заказ-наряд ${order.number} выдан`,
    body: bonusAccrued > 0
      ? `Начислено ${bonusAccrued} бонусов. Спасибо, что выбираете «${company_name}»!`
      : `Автомобиль выдан, заказ закрыт. Спасибо, что выбираете «${company_name}»!`,
    orderId: order.id,
  });
}

/** Уведомление механику о назначении заказа. */
export function notifyMechanicAssigned({ order, mechanicId, car, clientName }) {
  if (!mechanicId) return;
  createNotification(mechanicId, {
    title: `Вам назначен заказ-наряд ${order.number}`,
    body: `${carLabel(car)} · ${clientName}${order.description ? ` · ${order.description}` : ''}`,
    orderId: order.id,
  });
}

/**
 * Сообщение сотрудника клиенту без аккаунта уходит SMS (клиент не может открыть чат).
 * Если клиент зарегистрирован, SMS не отправляется — он увидит сообщение в кабинете.
 */
export function notifyClientChatSms({ order, client, text, senderName }) {
  if (client.user_id) return false;
  const { company_name } = getSettings();
  sendSms({
    phone: client.phone,
    message: `${company_name}: сообщение по заказу ${order.number} от ${senderName}: ${text}`,
    orderId: order.id,
  });
  return true;
}
