// Склад: справочник материалов, приход, движения, контроль остатков.
import { db, nowIso, withTransaction } from '../db/db.js';
import { ApiError, num, roundMoney, roundQty, text } from '../lib/http.js';
import { broadcastRoles } from '../lib/events.js';

const MATERIAL_SELECT = `
  SELECT m.*,
         CASE WHEN m.stock <= 0 THEN 1 ELSE 0 END AS is_out,
         CASE WHEN m.stock <= m.min_stock THEN 1 ELSE 0 END AS is_low
  FROM materials m
`;

function formatMaterial(row) {
  if (!row) return null;
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    price: row.price,
    stock: row.stock,
    min_stock: row.min_stock,
    is_active: Boolean(row.is_active),
    is_low: Boolean(row.is_low),
    is_out: Boolean(row.is_out),
    created_at: row.created_at,
  };
}

/** Уведомить сотрудников об изменении остатков (для живого обновления интерфейса). */
export function broadcastStockUpdated() {
  broadcastRoles(['owner', 'manager', 'mechanic'], 'stock_updated', {});
}

export function getMaterial(id) {
  return formatMaterial(db.prepare(`${MATERIAL_SELECT} WHERE m.id = ?`).get(id));
}

export function listMaterials({ search = '', includeInactive = false } = {}) {
  const where = [];
  const params = [];
  if (!includeInactive) where.push('m.is_active = 1');
  if (search) {
    where.push("(m.name LIKE ? OR IFNULL(m.sku, '') LIKE ?)");
    params.push(`%${search}%`, `%${search}%`);
  }
  const sql = `${MATERIAL_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.name COLLATE NOCASE`;
  return db.prepare(sql).all(...params).map(formatMaterial);
}

/**
 * Изменяет остаток материала и записывает движение в stock_movements.
 * delta < 0 — списание (writeoff), delta > 0 — приход или возврат.
 * Если остаток стал бы отрицательным — выбрасывает ошибку 409.
 * ВАЖНО: вызывается внутри транзакции (см. orders.js и функции ниже).
 */
export function applyStockChange({ materialId, delta, type, orderId = null, userId = null, comment = '', at = null }) {
  const material = db.prepare('SELECT * FROM materials WHERE id = ?').get(materialId);
  if (!material) throw new ApiError(404, 'Материал не найден');

  const newStock = roundQty(material.stock + delta);
  if (newStock < 0) {
    throw new ApiError(
      409,
      `Недостаточно материала «${material.name}» на складе: остаток ${material.stock} ${material.unit}, запрошено ${Math.abs(delta)} ${material.unit}`,
    );
  }

  db.prepare('UPDATE materials SET stock = ? WHERE id = ?').run(newStock, materialId);
  db.prepare('INSERT INTO stock_movements (material_id, type, delta, order_id, user_id, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    materialId, type, delta, orderId, userId, comment, at || nowIso(),
  );
  return getMaterial(materialId);
}

function assertSkuUnique(sku, exceptId = null) {
  if (!sku) return;
  const existing = db.prepare('SELECT id FROM materials WHERE sku = ?').get(sku);
  if (existing && existing.id !== exceptId) throw new ApiError(409, `Артикул «${sku}» уже используется`);
}

/** Создание материала. Если указан начальный остаток — он попадает в журнал как приход. */
export function createMaterial(payload, user) {
  const name = text(payload.name, 'Название', { min: 2, max: 120 });
  const sku = text(payload.sku, 'Артикул', { optional: true, max: 40 }).toUpperCase() || null;
  const unit = text(payload.unit, 'Единица измерения', { optional: true, max: 20 }) || 'шт';
  const price = roundMoney(num(payload.price, 'Цена', { min: 0, max: 10_000_000 }));
  const stock = roundQty(num(payload.stock, 'Начальный остаток', { min: 0, max: 1_000_000, optional: true, fallback: 0 }));
  const minStock = roundQty(num(payload.min_stock, 'Минимальный остаток', { min: 0, max: 1_000_000, optional: true, fallback: 0 }));

  const material = withTransaction(() => {
    assertSkuUnique(sku);
    const res = db.prepare('INSERT INTO materials (sku, name, unit, price, stock, min_stock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      sku, name, unit, price, stock, minStock, nowIso(),
    );
    const id = Number(res.lastInsertRowid);
    if (stock > 0) {
      db.prepare("INSERT INTO stock_movements (material_id, type, delta, order_id, user_id, comment, created_at) VALUES (?, 'income', ?, NULL, ?, ?, ?)").run(
        id, stock, user.id, 'Начальный остаток', nowIso(),
      );
    }
    return getMaterial(id);
  });

  broadcastStockUpdated();
  return material;
}

/** Изменение карточки материала (остаток меняется только через приход/списание/возврат). */
export function updateMaterial(id, payload) {
  const current = db.prepare('SELECT * FROM materials WHERE id = ?').get(id);
  if (!current) throw new ApiError(404, 'Материал не найден');

  const name = payload.name !== undefined ? text(payload.name, 'Название', { min: 2, max: 120 }) : current.name;
  const sku = payload.sku !== undefined ? text(payload.sku, 'Артикул', { optional: true, max: 40 }).toUpperCase() || null : current.sku;
  const unit = payload.unit !== undefined ? text(payload.unit, 'Единица измерения', { max: 20 }) : current.unit;
  const price = payload.price !== undefined ? roundMoney(num(payload.price, 'Цена', { min: 0, max: 10_000_000 })) : current.price;
  const minStock = payload.min_stock !== undefined ? roundQty(num(payload.min_stock, 'Минимальный остаток', { min: 0, max: 1_000_000 })) : current.min_stock;
  const isActive = payload.is_active !== undefined ? (payload.is_active ? 1 : 0) : current.is_active;

  withTransaction(() => {
    assertSkuUnique(sku, id);
    db.prepare('UPDATE materials SET sku = ?, name = ?, unit = ?, price = ?, min_stock = ?, is_active = ? WHERE id = ?').run(
      sku, name, unit, price, minStock, isActive, id,
    );
  });

  broadcastStockUpdated();
  return getMaterial(id);
}

/** Приход товара на склад. */
export function receiveStock(materialId, payload, user) {
  const quantity = roundQty(num(payload.quantity, 'Количество', { min: 0.001, max: 1_000_000 }));
  const comment = text(payload.comment, 'Комментарий', { optional: true, max: 300 });

  const material = withTransaction(() => {
    const current = db.prepare('SELECT id FROM materials WHERE id = ?').get(materialId);
    if (!current) throw new ApiError(404, 'Материал не найден');
    return applyStockChange({
      materialId,
      delta: quantity,
      type: 'income',
      userId: user.id,
      comment: comment || 'Приход товара',
    });
  });

  broadcastStockUpdated();
  return material;
}

const MOVEMENT_TYPES = { income: 'Приход', writeoff: 'Списание', return: 'Возврат' };

/** Журнал движений склада (новые сверху). */
export function listMovements({ materialId = null, limit = 100 } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const where = [];
  const params = [];
  if (materialId) {
    where.push('sm.material_id = ?');
    params.push(materialId);
  }
  const rows = db.prepare(`
    SELECT sm.id, sm.material_id, sm.type, sm.delta, sm.order_id, sm.comment, sm.created_at,
           m.name AS material_name, m.unit AS unit,
           o.number AS order_number,
           u.full_name AS user_name
    FROM stock_movements sm
    JOIN materials m ON m.id = sm.material_id
    LEFT JOIN orders o ON o.id = sm.order_id
    LEFT JOIN users u ON u.id = sm.user_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY sm.created_at DESC, sm.id DESC
    LIMIT ?
  `).all(...params, safeLimit);
  return rows.map((r) => ({ ...r, type_label: MOVEMENT_TYPES[r.type] || r.type }));
}
