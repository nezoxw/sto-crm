// Клиенты и их автомобили.
import { db, nowIso } from '../db/db.js';
import { ApiError, num, text } from '../lib/http.js';
import { normalizePhone } from '../lib/security.js';
import * as bonus from './bonus.js';
import { listOrders } from './orders.js';

const toClientBasic = (row) => ({ ...row, registered: Boolean(row.registered) });

/** Список клиентов с количеством автомобилей/заказов и бонусным балансом. */
export function listClients({ search = '' } = {}) {
  const params = [];
  let where = '';
  const q = String(search || '').trim();
  if (q) {
    const like = `%${q}%`;
    where = 'WHERE c.full_name LIKE ? OR c.phone LIKE ?';
    params.push(like, like);
  }
  return db.prepare(`
    SELECT c.id, c.full_name, c.phone, c.created_at, (c.user_id IS NOT NULL) AS registered,
           (SELECT COUNT(*) FROM cars car WHERE car.client_id = c.id) AS cars_count,
           (SELECT COUNT(*) FROM orders o WHERE o.client_id = c.id) AS orders_count,
           (SELECT COALESCE(SUM(amount), 0) FROM bonus_transactions b WHERE b.client_id = c.id) AS bonus_balance
    FROM clients c
    ${where}
    ORDER BY c.full_name COLLATE NOCASE
    LIMIT 300
  `).all(...params).map(toClientBasic);
}

/** Карточка клиента: данные, автомобили, заказы и бонусная история. */
export function getClientFull(clientId, user) {
  if (user.role === 'client' && user.client_id !== clientId) {
    throw new ApiError(403, 'Нет доступа к данным другого клиента');
  }
  const row = db.prepare('SELECT id, full_name, phone, user_id, created_at, (user_id IS NOT NULL) AS registered FROM clients WHERE id = ?').get(clientId);
  if (!row) throw new ApiError(404, 'Клиент не найден');

  const cars = db.prepare('SELECT * FROM cars WHERE client_id = ? ORDER BY id DESC').all(clientId);
  const orders = user.role === 'client' ? listOrders(user, { limit: 100 }) : listOrders(user, { client_id: clientId, limit: 100 });
  const transactions = bonus.listTransactions(clientId);

  return {
    ...toClientBasic(row),
    bonus_balance: bonus.getBalance(clientId),
    cars,
    orders,
    bonus_transactions: transactions,
  };
}

export function createClient(payload) {
  const fullName = text(payload.full_name, 'ФИО клиента', { min: 2, max: 120 });
  const phone = normalizePhone(payload.phone);
  if (!phone) throw new ApiError(400, 'Укажите корректный телефон (например, +7 900 123-45-67)');
  const existing = db.prepare('SELECT id FROM clients WHERE phone = ?').get(phone);
  if (existing) throw new ApiError(409, 'Клиент с таким телефоном уже существует');

  const res = db.prepare('INSERT INTO clients (full_name, phone, created_at) VALUES (?, ?, ?)').run(fullName, phone, nowIso());
  return db.prepare('SELECT id, full_name, phone, created_at, 0 AS registered FROM clients WHERE id = ?').get(Number(res.lastInsertRowid));
}

export function updateClient(clientId, payload) {
  const current = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  if (!current) throw new ApiError(404, 'Клиент не найден');

  const fullName = payload.full_name !== undefined ? text(payload.full_name, 'ФИО клиента', { min: 2, max: 120 }) : current.full_name;
  let phone = current.phone;
  if (payload.phone !== undefined) {
    phone = normalizePhone(payload.phone);
    if (!phone) throw new ApiError(400, 'Укажите корректный телефон (например, +7 900 123-45-67)');
    const duplicate = db.prepare('SELECT id FROM clients WHERE phone = ? AND id != ?').get(phone, clientId);
    if (duplicate) throw new ApiError(409, 'Клиент с таким телефоном уже существует');
  }

  if (current.user_id && payload.phone !== undefined && phone !== current.phone) {
    throw new ApiError(400, 'Клиент зарегистрирован: телефон является его логином. Сначала попросите клиента сменить номер в профиле.');
  }

  db.prepare('UPDATE clients SET full_name = ?, phone = ? WHERE id = ?').run(fullName, phone, clientId);
  return db.prepare('SELECT id, full_name, phone, created_at, (user_id IS NOT NULL) AS registered FROM clients WHERE id = ?').get(clientId);
}

// ─────────────────────────── автомобили ───────────────────────────

function readCarFields(payload, current = {}) {
  return {
    brand: payload.brand !== undefined ? text(payload.brand, 'Марка', { max: 60 }) : current.brand,
    model: payload.model !== undefined ? text(payload.model, 'Модель', { max: 60 }) : current.model,
    year:
      payload.year !== undefined
        ? num(payload.year, 'Год выпуска', { min: 1900, max: new Date().getFullYear() + 1, integer: true, optional: true })
        : current.year ?? null,
    plate:
      payload.plate !== undefined
        ? text(payload.plate, 'Госномер', { optional: true, max: 20 }).toUpperCase() || null
        : current.plate ?? null,
    vin:
      payload.vin !== undefined
        ? text(payload.vin, 'VIN', { optional: true, max: 40 }).toUpperCase() || null
        : current.vin ?? null,
  };
}

export function addCar(clientId, payload) {
  const client = db.prepare('SELECT id FROM clients WHERE id = ?').get(clientId);
  if (!client) throw new ApiError(404, 'Клиент не найден');
  const car = readCarFields(payload);
  const res = db.prepare('INSERT INTO cars (client_id, brand, model, year, plate, vin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    clientId, car.brand, car.model, car.year, car.plate, car.vin, nowIso(),
  );
  return db.prepare('SELECT * FROM cars WHERE id = ?').get(Number(res.lastInsertRowid));
}

export function updateCar(carId, payload) {
  const current = db.prepare('SELECT * FROM cars WHERE id = ?').get(carId);
  if (!current) throw new ApiError(404, 'Автомобиль не найден');
  const car = readCarFields(payload, current);
  db.prepare('UPDATE cars SET brand = ?, model = ?, year = ?, plate = ?, vin = ? WHERE id = ?').run(
    car.brand, car.model, car.year, car.plate, car.vin, carId,
  );
  return db.prepare('SELECT * FROM cars WHERE id = ?').get(carId);
}
