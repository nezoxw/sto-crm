// SSE-хаб: держит открытые соединения и рассылает события нужным пользователям.
// Server-Sent Events (SSE) — односторонний канал «сервер → браузер» поверх HTTP.
import { db } from '../db/db.js';

/** Активные подключения: { res, userId, role }. */
const connections = new Set();

/** Регистрирует новое SSE-подключение пользователя. */
export function addClient(res, user) {
  const connection = { res, userId: user.id, role: user.role };
  connections.add(connection);
  return connection;
}

export function removeClient(connection) {
  connections.delete(connection);
}

export function connectionCount() {
  return connections.size;
}

/** Отправляет событие в формате SSE: строка event и строка data с JSON. */
function write(connection, event, data) {
  try {
    connection.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch {
    connections.delete(connection);
  }
}

/** Событие конкретному пользователю (все его открытые вкладки). */
export function sendToUser(userId, event, data) {
  for (const connection of connections) {
    if (connection.userId === userId) write(connection, event, data);
  }
}

/** Событие группе пользователей (дубли исключаются через Set). */
export function sendToUsers(userIds, event, data) {
  const ids = new Set(userIds.filter(Boolean));
  if (ids.size === 0) return;
  for (const connection of connections) {
    if (ids.has(connection.userId)) write(connection, event, data);
  }
}

/** Событие всем подключённым пользователям с указанными ролями. */
export function broadcastRoles(roles, event, data) {
  const allowed = new Set(roles);
  for (const connection of connections) {
    if (allowed.has(connection.role)) write(connection, event, data);
  }
}

/**
 * Кто должен получить событие по заказу: все владельцы, менеджер заказа,
 * назначенный механик и (опционально) зарегистрированный клиент.
 */
export function orderAudienceIds(order, { includeClient = true } = {}) {
  const ids = new Set();
  for (const row of db.prepare("SELECT id FROM users WHERE role = 'owner' AND is_active = 1").all()) ids.add(row.id);
  if (order.manager_id) ids.add(order.manager_id);
  if (order.mechanic_id) ids.add(order.mechanic_id);
  if (includeClient) {
    const row = db.prepare('SELECT user_id FROM clients WHERE id = ?').get(order.client_id);
    if (row?.user_id) ids.add(row.user_id);
  }
  return [...ids];
}
