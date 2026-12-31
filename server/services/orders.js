// Бизнес-логика заказ-нарядов: создание, статусы, работы, материалы, бонусы, чат.
// Маршруты (routes/orders.routes.js) только вызывают эти функции и отдают JSON.
import { db, nowIso, withTransaction } from '../db/db.js';
import { ApiError, idParam, num, roundMoney, roundQty, text } from '../lib/http.js';
import { broadcastRoles, orderAudienceIds, sendToUser, sendToUsers } from '../lib/events.js';
import * as bonus from './bonus.js';
import * as inventory from './inventory.js';
import * as notifications from './notifications.js';

// ─────────────────────────── статусы и правила переходов ───────────────────────────

export const STATUSES = ['accepted', 'in_progress', 'waiting_parts', 'ready', 'completed', 'cancelled'];
export const ACTIVE_STATUSES = ['accepted', 'in_progress', 'waiting_parts', 'ready'];
export const EDITABLE_STATUSES = ['accepted', 'in_progress', 'waiting_parts'];

export const STATUS_LABELS = {
  accepted: 'Принят',
  in_progress: 'В работе',
  waiting_parts: 'Ожидает запчастей',
  ready: 'Готов к выдаче',
  completed: 'Выдан',
  cancelled: 'Отменён',
};

/**
 * Разрешённые переходы: TRANSITIONS[откуда][куда] = список ролей, которым можно.
 * Механик дополнительно должен быть назначен на заказ (проверяется в changeStatus).
 */
const TRANSITIONS = {
  accepted: { in_progress: ['mechanic', 'manager', 'owner'], cancelled: ['manager', 'owner'] },
  in_progress: { waiting_parts: ['mechanic', 'manager', 'owner'], ready: ['mechanic', 'manager', 'owner'], cancelled: ['manager', 'owner'] },
  waiting_parts: { in_progress: ['mechanic', 'manager', 'owner'], ready: ['mechanic', 'manager', 'owner'], cancelled: ['manager', 'owner'] },
  ready: { completed: ['manager', 'owner'], in_progress: ['mechanic', 'manager', 'owner'], cancelled: ['manager', 'owner'] },
  completed: {},
  cancelled: {},
};

const ACTION_LABELS = {
  in_progress: 'В работу',
  waiting_parts: 'Ожидает запчастей',
  ready: 'Готов к выдаче',
  completed: 'Завершить (выдан)',
  cancelled: 'Отменить',
};

const isManagerLike = (user) => user.role === 'owner' || user.role === 'manager';

// ─────────────────────────── загрузка строк из БД ───────────────────────────

function getOrderRow(orderId) {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order) throw new ApiError(404, 'Заказ-наряд не найден');
  return order;
}

function getClientRow(clientId) {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  if (!client) throw new ApiError(404, 'Клиент не найден');
  return client;
}

function getCarRow(carId) {
  const car = db.prepare('SELECT * FROM cars WHERE id = ?').get(carId);
  if (!car) throw new ApiError(404, 'Автомобиль не найден');
  return car;
}

function assertActiveMechanic(mechanicId) {
  const mechanic = db.prepare("SELECT id, role, is_active FROM users WHERE id = ?").get(mechanicId);
  if (!mechanic || mechanic.role !== 'mechanic' || !mechanic.is_active) {
    throw new ApiError(400, 'Механик не найден или отключён');
  }
}

function assertVisible(order, user) {
  if (user.role === 'client' && user.client_id !== order.client_id) {
    throw new ApiError(403, 'Нет доступа к этому заказ-наряду');
  }
}

/** Может ли пользователь читать и писать в чат этого заказа. */
function canChat(order, user) {
  if (isManagerLike(user)) return true;
  if (user.role === 'mechanic') return order.mechanic_id === user.id;
  if (user.role === 'client') return user.client_id === order.client_id;
  return false;
}

function assertEditable(order) {
  if (!EDITABLE_STATUSES.includes(order.status)) {
    throw new ApiError(400, `Заказ в статусе «${STATUS_LABELS[order.status]}» нельзя редактировать`);
  }
}

function assertManagerLike(user) {
  if (!isManagerLike(user)) throw new ApiError(403, 'Недостаточно прав для этого действия');
}

/** Список доступных пользователю кнопок смены статуса. */
function buildTransitions(order, user) {
  const allowed = TRANSITIONS[order.status] || {};
  const result = [];
  for (const [next, roles] of Object.entries(allowed)) {
    if (!roles.includes(user.role)) continue;
    if (user.role === 'mechanic' && order.mechanic_id !== user.id) continue;
    let label = ACTION_LABELS[next];
    if (order.status === 'ready' && next === 'in_progress') label = 'Вернуть в работу';
    result.push({
      status: next,
      label,
      tone: next === 'cancelled' ? 'danger' : next === 'completed' || next === 'ready' ? 'success' : 'primary',
    });
  }
  return result;
}

// ─────────────────────────── суммы и список заказов ───────────────────────────

export function computeTotals(works, materials, bonusRedeemed) {
  const works_total = roundMoney(works.reduce((sum, w) => sum + w.price * w.quantity, 0));
  const materials_total = roundMoney(materials.reduce((sum, m) => sum + m.price * m.quantity, 0));
  const subtotal = roundMoney(works_total + materials_total);
  return {
    works_total,
    materials_total,
    subtotal,
    bonus_redeemed: bonusRedeemed,
    total: roundMoney(Math.max(0, subtotal - bonusRedeemed)),
  };
}

/** Быстрый расчёт итогов заказа по БД (без загрузки всех строк). */
function getTotals(orderId) {
  const works = db.prepare('SELECT price, quantity FROM order_services WHERE order_id = ?').all(orderId);
  const materials = db.prepare('SELECT price, quantity FROM order_materials WHERE order_id = ?').all(orderId);
  const order = db.prepare('SELECT bonus_redeemed FROM orders WHERE id = ?').get(orderId);
  return computeTotals(works, materials, order?.bonus_redeemed ?? 0);
}

const LIST_SELECT = `
  SELECT o.*,
         c.full_name AS client_full_name, c.phone AS client_phone, c.user_id AS client_user_id,
         car.brand AS car_brand, car.model AS car_model, car.year AS car_year, car.plate AS car_plate, car.vin AS car_vin,
         mu.full_name AS manager_full_name, mech.full_name AS mechanic_full_name,
         (SELECT COALESCE(SUM(os.price * os.quantity), 0) FROM order_services os WHERE os.order_id = o.id) AS works_total,
         (SELECT COALESCE(SUM(om.price * om.quantity), 0) FROM order_materials om WHERE om.order_id = o.id) AS materials_total
  FROM orders o
  JOIN clients c ON c.id = o.client_id
  JOIN cars car ON car.id = o.car_id
  LEFT JOIN users mu ON mu.id = o.manager_id
  LEFT JOIN users mech ON mech.id = o.mechanic_id
`;

/** Превращает строку SQL в компактный объект для списков. */
function toListItem(row) {
  const works_total = roundMoney(row.works_total);
  const materials_total = roundMoney(row.materials_total);
  const subtotal = roundMoney(works_total + materials_total);
  const total = roundMoney(Math.max(0, subtotal - row.bonus_redeemed));
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    status_label: STATUS_LABELS[row.status] || row.status,
    description: row.description,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ready_at: row.ready_at,
    completed_at: row.completed_at,
    cancelled_at: row.cancelled_at,
    client: { id: row.client_id, full_name: row.client_full_name, phone: row.client_phone, registered: Boolean(row.client_user_id) },
    car: { id: row.car_id, brand: row.car_brand, model: row.car_model, year: row.car_year, plate: row.car_plate, vin: row.car_vin },
    manager: row.manager_id ? { id: row.manager_id, full_name: row.manager_full_name } : null,
    mechanic: row.mechanic_id ? { id: row.mechanic_id, full_name: row.mechanic_full_name } : null,
    totals: { works_total, materials_total, subtotal, bonus_redeemed: row.bonus_redeemed, total },
  };
}

/**
 * Список заказов с фильтрами.
 * Клиент всегда видит только свои заказы; сотрудники — все, с учётом фильтров.
 */
export function listOrders(user, query = {}) {
  const where = [];
  const params = [];

  if (user.role === 'client') {
    if (!user.client_id) return [];
    where.push('o.client_id = ?');
    params.push(user.client_id);
  } else {
    if (query.client_id) {
      where.push('o.client_id = ?');
      params.push(idParam(query.client_id, 'Клиент'));
    }
    if (query.car_id) {
      where.push('o.car_id = ?');
      params.push(idParam(query.car_id, 'Автомобиль'));
    }
    if (query.mechanic_id) {
      if (query.mechanic_id === 'me') {
        where.push('o.mechanic_id = ?');
        params.push(user.id);
      } else {
        where.push('o.mechanic_id = ?');
        params.push(idParam(query.mechanic_id, 'Механик'));
      }
    }
    if (query.search && String(query.search).trim()) {
      const q = `%${String(query.search).trim()}%`;
      where.push("(o.number LIKE ? OR c.full_name LIKE ? OR c.phone LIKE ? OR car.brand LIKE ? OR car.model LIKE ? OR IFNULL(car.plate, '') LIKE ?)");
      params.push(q, q, q, q, q, q);
    }
  }

  // Фильтр «только активные» работает для всех ролей (в том числе для клиента и механика)
  if (query.active === '1' || query.active === 'true') {
    where.push(`o.status IN (${ACTIVE_STATUSES.map(() => '?').join(', ')})`);
    params.push(...ACTIVE_STATUSES);
  }

  if (query.status) {
    if (!STATUSES.includes(query.status)) throw new ApiError(400, 'Неизвестный статус заказа');
    where.push('o.status = ?');
    params.push(query.status);
  }

  const limit = Math.min(Math.max(Number(query.limit) || 200, 1), 500);
  const sql = `${LIST_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.created_at DESC, o.id DESC LIMIT ?`;
  return db.prepare(sql).all(...params, limit).map(toListItem);
}

// ─────────────────────────── полная карточка заказа ───────────────────────────

function selectMessages(orderId) {
  return db.prepare(`
    SELECT m.id, m.order_id, m.text, m.created_at, m.sender_user_id,
           u.full_name AS sender_name, u.role AS sender_role
    FROM messages m
    JOIN users u ON u.id = m.sender_user_id
    WHERE m.order_id = ?
    ORDER BY m.created_at ASC, m.id ASC
  `).all(orderId);
}

/**
 * Полная карточка заказа для интерфейса: все поля, работы, материалы, итоги,
 * чат, история статусов, история ремонта автомобиля и права текущего пользователя.
 */
export function getOrderFull(orderId, user) {
  const order = getOrderRow(orderId);
  assertVisible(order, user);

  const client = getClientRow(order.client_id);
  const car = getCarRow(order.car_id);
  const manager = order.manager_id ? db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(order.manager_id) : null;
  const mechanic = order.mechanic_id ? db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(order.mechanic_id) : null;

  const works = db.prepare(`
    SELECT id, service_id, name, price, quantity, ROUND(price * quantity, 2) AS total, created_at
    FROM order_services WHERE order_id = ? ORDER BY id
  `).all(orderId).map((w) => ({ ...w, total: roundMoney(w.total) }));

  const materials = db.prepare(`
    SELECT id, material_id, name, unit, price, quantity, ROUND(price * quantity, 2) AS total, created_at
    FROM order_materials WHERE order_id = ? ORDER BY id
  `).all(orderId).map((m) => ({ ...m, total: roundMoney(m.total) }));

  const totals = computeTotals(works, materials, order.bonus_redeemed);

  const chatAllowed = canChat(order, user);
  const messages = chatAllowed ? selectMessages(orderId) : [];

  const status_history = db.prepare(`
    SELECT h.id, h.from_status, h.to_status, h.comment, h.created_at,
           u.full_name AS changed_by_name, u.role AS changed_by_role
    FROM order_status_history h
    LEFT JOIN users u ON u.id = h.changed_by
    WHERE h.order_id = ?
    ORDER BY h.created_at ASC, h.id ASC
  `).all(orderId).map((h) => ({
    ...h,
    from_label: h.from_status ? STATUS_LABELS[h.from_status] : null,
    to_label: STATUS_LABELS[h.to_status] || h.to_status,
  }));

  // История ремонта этого автомобиля: другие заказы той же машины
  const car_history = db.prepare(`${LIST_SELECT} WHERE o.car_id = ? AND o.id != ? ORDER BY o.created_at DESC, o.id DESC LIMIT 20`)
    .all(car.id, orderId)
    .map(toListItem);

  const editable = EDITABLE_STATUSES.includes(order.status);
  const active = ACTIVE_STATUSES.includes(order.status);

  return {
    id: order.id,
    number: order.number,
    status: order.status,
    status_label: STATUS_LABELS[order.status] || order.status,
    description: order.description,
    created_at: order.created_at,
    updated_at: order.updated_at,
    ready_at: order.ready_at,
    completed_at: order.completed_at,
    cancelled_at: order.cancelled_at,
    client: {
      id: client.id,
      full_name: client.full_name,
      phone: client.phone,
      registered: Boolean(client.user_id),
      bonus_balance: bonus.getBalance(client.id),
    },
    car: { id: car.id, brand: car.brand, model: car.model, year: car.year, plate: car.plate, vin: car.vin },
    manager: manager ? { id: manager.id, full_name: manager.full_name } : null,
    mechanic: mechanic ? { id: mechanic.id, full_name: mechanic.full_name } : null,
    works,
    materials,
    totals,
    messages,
    status_history,
    car_history,
    permissions: {
      can_chat: chatAllowed,
      can_edit_works: isManagerLike(user) && editable,
      can_edit_materials: editable && (isManagerLike(user) || (user.role === 'mechanic' && order.mechanic_id === user.id)),
      can_edit_bonus: isManagerLike(user) && editable,
      can_reassign: isManagerLike(user) && active,
      is_editable: editable,
      transitions: buildTransitions(order, user),
    },
  };
}

// ─────────────────────────── создание и изменение заказа ───────────────────────────

/** Создание заказ-наряда менеджером или владельцем. */
export function createOrder(payload, user) {
  assertManagerLike(user);

  const client = getClientRow(idParam(payload.client_id, 'Клиент'));
  const car = db.prepare('SELECT * FROM cars WHERE id = ?').get(idParam(payload.car_id, 'Автомобиль'));
  if (!car) throw new ApiError(404, 'Автомобиль не найден');
  if (car.client_id !== client.id) throw new ApiError(400, 'Выбранный автомобиль принадлежит другому клиенту');

  const description = text(payload.description, 'Описание работ', { optional: true, max: 2000 });

  let mechanicId = null;
  if (payload.mechanic_id !== undefined && payload.mechanic_id !== null && payload.mechanic_id !== '') {
    mechanicId = idParam(payload.mechanic_id, 'Механик');
    assertActiveMechanic(mechanicId);
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  if (rawItems.length === 0 && !description) {
    throw new ApiError(400, 'Добавьте хотя бы одну услугу из прайса или опишите проблему');
  }

  // Проверяем все работы до начала транзакции
  const items = rawItems.map((item, index) => {
    const quantity = num(item.quantity, 'Количество', { min: 1, max: 1000, integer: true, optional: true, fallback: 1 });
    if (item.service_id) {
      const service = db.prepare('SELECT * FROM services WHERE id = ? AND is_active = 1').get(idParam(item.service_id, 'Услуга'));
      if (!service) throw new ApiError(404, `Услуга №${index + 1} не найдена или отключена`);
      return { service_id: service.id, name: service.name, price: service.price, quantity };
    }
    const name = text(item.name, `Название работы №${index + 1}`, { max: 200 });
    const price = roundMoney(num(item.price, `Цена работы «${name}»`, { min: 0, max: 10_000_000 }));
    return { service_id: null, name, price, quantity };
  });

  const bonusRedeemed = num(payload.bonus_redeemed, 'Бонусы к списанию', { min: 0, max: 1_000_000, integer: true, optional: true, fallback: 0 });
  if (bonusRedeemed > 0 && !client.user_id) throw new ApiError(400, 'Клиент не зарегистрирован — бонусы ему недоступны');

  const { orderId, number } = withTransaction(() => {
    const now = nowIso();
    const res = db.prepare(`
      INSERT INTO orders (number, client_id, car_id, manager_id, mechanic_id, status, description, bonus_redeemed, created_at, updated_at)
      VALUES (NULL, ?, ?, ?, ?, 'accepted', ?, 0, ?, ?)
    `).run(client.id, car.id, user.id, mechanicId, description, now, now);
    const id = Number(res.lastInsertRowid);

    const orderNumber = `ЗН-${new Date().getFullYear()}-${String(id).padStart(4, '0')}`;
    db.prepare('UPDATE orders SET number = ? WHERE id = ?').run(orderNumber, id);

    let subtotal = 0;
    for (const item of items) {
      db.prepare('INSERT INTO order_services (order_id, service_id, name, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id, item.service_id, item.name, item.price, item.quantity, now,
      );
      subtotal += item.price * item.quantity;
    }
    subtotal = roundMoney(subtotal);

    if (bonusRedeemed > 0) {
      const orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
      bonus.changeOrderRedemption({ order: orderRow, newRedeemed: bonusRedeemed, client, subtotal });
    }

    db.prepare('INSERT INTO order_status_history (order_id, from_status, to_status, comment, changed_by, created_at) VALUES (?, NULL, ?, ?, ?, ?)').run(
      id, 'accepted', 'Заказ-наряд создан', user.id, now,
    );
    return { orderId: id, number: orderNumber };
  });

  // Уведомления после успешной транзакции
  const order = getOrderRow(orderId);
  broadcastRoles(['owner', 'manager'], 'order_created', { orderId, number });
  if (mechanicId) {
    sendToUser(mechanicId, 'order_created', { orderId, number });
    notifications.notifyMechanicAssigned({ order, mechanicId, car, clientName: client.full_name });
  }
  notifications.notifyClientOrderCreated({ order, client, car });

  return getOrderFull(orderId, user);
}

/** Изменение описания и/или назначение другого механика. */
export function updateOrder(orderId, payload, user) {
  assertManagerLike(user);
  const order = getOrderRow(orderId);
  if (!ACTIVE_STATUSES.includes(order.status)) throw new ApiError(400, 'Заказ закрыт — изменения недоступны');

  const description = payload.description !== undefined ? text(payload.description, 'Описание работ', { optional: true, max: 2000 }) : order.description;

  let mechanicId = order.mechanic_id;
  if (payload.mechanic_id !== undefined) {
    if (payload.mechanic_id === null || payload.mechanic_id === '') {
      mechanicId = null;
    } else {
      mechanicId = idParam(payload.mechanic_id, 'Механик');
      assertActiveMechanic(mechanicId);
    }
  }

  const changed = description !== order.description || mechanicId !== order.mechanic_id;
  if (changed) {
    db.prepare('UPDATE orders SET description = ?, mechanic_id = ?, updated_at = ? WHERE id = ?').run(description, mechanicId, nowIso(), orderId);
  }

  const updated = getOrderRow(orderId);
  const extraUserIds = [];
  if (order.mechanic_id) extraUserIds.push(order.mechanic_id); // бывший механик тоже должен обновить список
  if (changed) {
    sendToUsers([...orderAudienceIds(updated), ...extraUserIds], 'order_updated', { orderId, number: updated.number, status: updated.status });
  }
  if (mechanicId && mechanicId !== order.mechanic_id) {
    notifications.notifyMechanicAssigned({
      order: updated,
      mechanicId,
      car: getCarRow(updated.car_id),
      clientName: getClientRow(updated.client_id).full_name,
    });
  }

  return getOrderFull(orderId, user);
}

// ─────────────────────────── смена статуса ───────────────────────────

/**
 * Переводит заказ в новый статус по правилам TRANSITIONS.
 * Побочные эффекты: ready → уведомление клиента; completed → начисление бонусов;
 * cancelled → возврат материалов на склад и возврат списанных бонусов.
 */
export function changeStatus(orderId, payload, user) {
  const order = getOrderRow(orderId);
  const newStatus = String(payload.status || '');
  if (!STATUSES.includes(newStatus)) throw new ApiError(400, 'Некорректный статус');

  const allowedRoles = TRANSITIONS[order.status]?.[newStatus];
  if (!allowedRoles) {
    if (order.status === newStatus) throw new ApiError(400, 'Заказ уже находится в этом статусе');
    throw new ApiError(409, `Нельзя перевести заказ из статуса «${STATUS_LABELS[order.status]}» в «${STATUS_LABELS[newStatus]}»`);
  }
  if (!allowedRoles.includes(user.role)) {
    throw new ApiError(403, 'Недостаточно прав для перевода заказа в этот статус');
  }
  if (user.role === 'mechanic' && order.mechanic_id !== user.id) {
    throw new ApiError(403, 'Заказ назначен другому механику');
  }

  const comment = text(payload.comment, 'Комментарий', { optional: true, max: 500 });
  const client = getClientRow(order.client_id);
  const car = getCarRow(order.car_id);

  let bonusAccrued = 0;
  let stockChanged = false;

  withTransaction(() => {
    const now = nowIso();
    const fields = ['status = ?', 'updated_at = ?'];
    const params = [newStatus, now];
    if (newStatus === 'ready') {
      fields.push('ready_at = ?');
      params.push(now);
    }
    if (newStatus === 'completed') {
      fields.push('completed_at = ?');
      params.push(now);
    }
    if (newStatus === 'cancelled') {
      fields.push('cancelled_at = ?');
      params.push(now);
    }
    if (order.status === 'ready' && newStatus === 'in_progress') {
      fields.push('ready_at = NULL'); // вернули в работу — снова не готов
    }
    params.push(orderId);
    db.prepare(`UPDATE orders SET ${fields.join(', ')} WHERE id = ?`).run(...params);

    db.prepare('INSERT INTO order_status_history (order_id, from_status, to_status, comment, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      orderId, order.status, newStatus, comment, user.id, now,
    );

    if (newStatus === 'completed') {
      const totals = getTotals(orderId);
      bonusAccrued = bonus.accrueForOrder({ order, client, total: totals.total });
    }

    if (newStatus === 'cancelled') {
      bonus.refundOrderRedemption({ order, client });
      const items = db.prepare('SELECT * FROM order_materials WHERE order_id = ?').all(orderId);
      for (const item of items) {
        inventory.applyStockChange({
          materialId: item.material_id,
          delta: item.quantity,
          type: 'return',
          orderId,
          userId: user.id,
          comment: `Возврат при отмене заказа ${order.number}`,
        });
      }
      // Возвращённые позиции убираем из заказа: отменённый заказ не должен
      // выставлять клиенту материалы, которые вернулись на склад
      if (items.length > 0) db.prepare('DELETE FROM order_materials WHERE order_id = ?').run(orderId);
      stockChanged = items.length > 0;
    }
  });

  // Живые обновления и уведомления после успешной транзакции
  const updated = getOrderRow(orderId);
  sendToUsers(orderAudienceIds(updated), 'order_updated', { orderId, number: updated.number, status: newStatus });
  if (stockChanged) inventory.broadcastStockUpdated();

  if (newStatus === 'ready') {
    notifications.notifyOrderReady({ order: updated, client, car });
  } else if (newStatus === 'completed') {
    notifications.notifyClientOrderCompleted({ order: updated, client, bonusAccrued });
  } else {
    const mechanicName = updated.mechanic_id
      ? db.prepare('SELECT full_name FROM users WHERE id = ?').get(updated.mechanic_id)?.full_name || ''
      : '';
    notifications.notifyClientOrderStatus({ order: updated, client, status: newStatus, comment, mechanicName });
  }

  return getOrderFull(orderId, user);
}

// ─────────────────────────── работы в заказе ───────────────────────────

function broadcastOrderUpdated(order, extraUserIds = []) {
  sendToUsers([...orderAudienceIds(order), ...extraUserIds], 'order_updated', { orderId: order.id, number: order.number, status: order.status });
}

/** Нельзя уменьшить сумму заказа так, чтобы списанные бонусы превысили лимит. */
function assertBonusFits(order, client, newSubtotal) {
  const max = bonus.maxRedeemable(newSubtotal);
  if (order.bonus_redeemed > max) {
    throw new ApiError(409, `Сумма заказа уменьшилась: бонусами можно оплатить не более ${max}. Сначала уменьшите списание бонусов.`);
  }
}

export function addWork(orderId, payload, user) {
  assertManagerLike(user);
  const order = getOrderRow(orderId);
  assertEditable(order);

  const quantity = num(payload.quantity, 'Количество', { min: 1, max: 1000, integer: true, optional: true, fallback: 1 });

  let work;
  if (payload.service_id) {
    const service = db.prepare('SELECT * FROM services WHERE id = ? AND is_active = 1').get(idParam(payload.service_id, 'Услуга'));
    if (!service) throw new ApiError(404, 'Услуга не найдена или отключена');
    work = { service_id: service.id, name: service.name, price: service.price, quantity };
  } else {
    const name = text(payload.name, 'Название работы', { max: 200 });
    const price = roundMoney(num(payload.price, 'Цена', { min: 0, max: 10_000_000 }));
    work = { service_id: null, name, price, quantity };
  }

  withTransaction(() => {
    const now = nowIso();
    db.prepare('INSERT INTO order_services (order_id, service_id, name, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      orderId, work.service_id, work.name, work.price, work.quantity, now,
    );
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(now, orderId);
  });

  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

export function updateWork(orderId, workId, payload, user) {
  assertManagerLike(user);
  const order = getOrderRow(orderId);
  assertEditable(order);
  const work = db.prepare('SELECT * FROM order_services WHERE id = ? AND order_id = ?').get(workId, orderId);
  if (!work) throw new ApiError(404, 'Работа в заказе не найдена');

  const quantity = num(payload.quantity, 'Количество', { min: 1, max: 1000, integer: true });
  if (quantity === work.quantity) return getOrderFull(orderId, user);

  withTransaction(() => {
    const totals = getTotals(orderId);
    const newSubtotal = roundMoney(totals.subtotal + work.price * (quantity - work.quantity));
    assertBonusFits(order, getClientRow(order.client_id), newSubtotal);
    db.prepare('UPDATE order_services SET quantity = ? WHERE id = ?').run(quantity, workId);
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(nowIso(), orderId);
  });

  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

export function removeWork(orderId, workId, user) {
  assertManagerLike(user);
  const order = getOrderRow(orderId);
  assertEditable(order);
  const work = db.prepare('SELECT * FROM order_services WHERE id = ? AND order_id = ?').get(workId, orderId);
  if (!work) throw new ApiError(404, 'Работа в заказе не найдена');

  withTransaction(() => {
    const totals = getTotals(orderId);
    const newSubtotal = roundMoney(totals.subtotal - work.price * work.quantity);
    assertBonusFits(order, getClientRow(order.client_id), newSubtotal);
    db.prepare('DELETE FROM order_services WHERE id = ?').run(workId);
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(nowIso(), orderId);
  });

  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

// ─────────────────────────── материалы в заказе (склад) ───────────────────────────

function assertCanEditMaterials(order, user) {
  assertEditable(order);
  const allowed = isManagerLike(user) || (user.role === 'mechanic' && order.mechanic_id === user.id);
  if (!allowed) throw new ApiError(403, 'Добавлять материалы может назначенный механик, менеджер или владелец');
}

/** Добавляет материал в заказ: списывает остаток и создаёт (или дополняет) строку заказа. */
export function addOrderMaterial(orderId, payload, user) {
  const order = getOrderRow(orderId);
  assertCanEditMaterials(order, user);

  const materialId = idParam(payload.material_id, 'Материал');
  const material = db.prepare('SELECT * FROM materials WHERE id = ? AND is_active = 1').get(materialId);
  if (!material) throw new ApiError(404, 'Материал не найден или снят с продажи');
  const quantity = roundQty(num(payload.quantity, 'Количество', { min: 0.001, max: 1_000_000 }));

  withTransaction(() => {
    const now = nowIso();
    inventory.applyStockChange({
      materialId,
      delta: -quantity,
      type: 'writeoff',
      orderId,
      userId: user.id,
      comment: `Списание в заказ ${order.number}`,
    });

    const existing = db.prepare('SELECT * FROM order_materials WHERE order_id = ? AND material_id = ?').get(orderId, materialId);
    if (existing) {
      db.prepare('UPDATE order_materials SET quantity = ? WHERE id = ?').run(roundQty(existing.quantity + quantity), existing.id);
    } else {
      db.prepare('INSERT INTO order_materials (order_id, material_id, name, unit, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        orderId, material.id, material.name, material.unit, material.price, quantity, now,
      );
    }
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(now, orderId);
  });

  inventory.broadcastStockUpdated();
  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

/** Изменение количества материала в заказе (разница списывается или возвращается на склад). */
export function updateOrderMaterial(orderId, itemId, payload, user) {
  const order = getOrderRow(orderId);
  assertCanEditMaterials(order, user);
  const item = db.prepare('SELECT * FROM order_materials WHERE id = ? AND order_id = ?').get(itemId, orderId);
  if (!item) throw new ApiError(404, 'Материал в заказе не найден');

  const quantity = roundQty(num(payload.quantity, 'Количество', { min: 0.001, max: 1_000_000 }));
  const delta = roundQty(quantity - item.quantity);
  if (delta === 0) return getOrderFull(orderId, user);

  withTransaction(() => {
    const now = nowIso();
    if (delta < 0) {
      // Количество уменьшается — проверяем, что бонусы всё ещё укладываются в лимит
      const totals = getTotals(orderId);
      const newSubtotal = roundMoney(totals.subtotal + item.price * delta);
      assertBonusFits(order, getClientRow(order.client_id), newSubtotal);
    }
    if (delta > 0) {
      inventory.applyStockChange({ materialId: item.material_id, delta: -delta, type: 'writeoff', orderId, userId: user.id, comment: `Списание в заказ ${order.number}` });
    } else {
      inventory.applyStockChange({ materialId: item.material_id, delta: -delta, type: 'return', orderId, userId: user.id, comment: `Возврат по заказу ${order.number}` });
    }
    db.prepare('UPDATE order_materials SET quantity = ? WHERE id = ?').run(quantity, itemId);
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(now, orderId);
  });

  inventory.broadcastStockUpdated();
  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

/** Удаление материала из заказа с возвратом на склад. */
export function removeOrderMaterial(orderId, itemId, user) {
  const order = getOrderRow(orderId);
  assertCanEditMaterials(order, user);
  const item = db.prepare('SELECT * FROM order_materials WHERE id = ? AND order_id = ?').get(itemId, orderId);
  if (!item) throw new ApiError(404, 'Материал в заказе не найден');

  withTransaction(() => {
    const totals = getTotals(orderId);
    const newSubtotal = roundMoney(totals.subtotal - item.price * item.quantity);
    assertBonusFits(order, getClientRow(order.client_id), newSubtotal);
    inventory.applyStockChange({ materialId: item.material_id, delta: item.quantity, type: 'return', orderId, userId: user.id, comment: `Возврат по заказу ${order.number}` });
    db.prepare('DELETE FROM order_materials WHERE id = ?').run(itemId);
    db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(nowIso(), orderId);
  });

  inventory.broadcastStockUpdated();
  broadcastOrderUpdated(getOrderRow(orderId));
  return getOrderFull(orderId, user);
}

// ─────────────────────────── бонусы в заказе ───────────────────────────

/** Устанавливает сумму бонусов, списываемых в заказе (частичное списание/возврат разницы). */
export function setOrderBonus(orderId, payload, user) {
  assertManagerLike(user);
  const order = getOrderRow(orderId);
  assertEditable(order);

  const newRedeemed = num(payload.bonus_redeemed, 'Бонусы к списанию', { min: 0, max: 1_000_000, integer: true });
  const client = getClientRow(order.client_id);
  const totals = getTotals(orderId);

  if (newRedeemed !== order.bonus_redeemed) {
    withTransaction(() => {
      bonus.changeOrderRedemption({ order, newRedeemed, client, subtotal: totals.subtotal });
      db.prepare('UPDATE orders SET updated_at = ? WHERE id = ?').run(nowIso(), orderId);
    });
    broadcastOrderUpdated(getOrderRow(orderId));
  }

  return getOrderFull(orderId, user);
}

// ─────────────────────────── чат по заказу ───────────────────────────

export function listOrderMessages(orderId, user) {
  const order = getOrderRow(orderId);
  assertVisible(order, user);
  if (!canChat(order, user)) throw new ApiError(403, 'Чат доступен только участникам заказа');
  return selectMessages(orderId);
}

/**
 * Отправляет сообщение в чат заказа.
 * Если клиент не зарегистрирован, сообщение сотрудника дополнительно уходит SMS.
 */
export function sendOrderMessage(orderId, payload, user) {
  const order = getOrderRow(orderId);
  assertVisible(order, user);
  if (!canChat(order, user)) throw new ApiError(403, 'Чат доступен только участникам заказа');

  const messageText = text(payload.text, 'Сообщение', { max: 1000 });
  const res = db.prepare('INSERT INTO messages (order_id, sender_user_id, text, created_at) VALUES (?, ?, ?, ?)').run(orderId, user.id, messageText, nowIso());
  const message = db.prepare(`
    SELECT m.id, m.order_id, m.text, m.created_at, m.sender_user_id, u.full_name AS sender_name, u.role AS sender_role
    FROM messages m JOIN users u ON u.id = m.sender_user_id WHERE m.id = ?
  `).get(Number(res.lastInsertRowid));

  sendToUsers(orderAudienceIds(order), 'chat_message', { orderId, message });

  if (user.role !== 'client') {
    const client = getClientRow(order.client_id);
    notifications.notifyClientChatSms({ order, client, text: messageText, senderName: user.full_name });
  }

  return message;
}
