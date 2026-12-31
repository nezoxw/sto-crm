# Этап 5. Склад и учёт материалов

## 5.1. Что сделано

- Справочник материалов (`materials`): название, артикул, единица измерения, цена, остаток, минимальный остаток.
- Журнал движений склада (`stock_movements`): приход, списание в заказ, возврат.
- Автоматическое списание материалов при добавлении в заказ-наряд и возврат при удалении/уменьшении количества/отмене заказа (при отмене возвращённые позиции убираются из заказа, чтобы не попадать в его итог).
- Контроль остатка: нельзя списать больше, чем есть; остаток не может стать отрицательным (CHECK в БД + проверка в коде).
- Признаки `is_low` (остаток ≤ минимума) и `is_out` (остатка нет) — для предупреждений в интерфейсе.
- SSE-событие `stock_updated` для живого обновления экранов склада и заказов.

## 5.2. Файлы

| Файл | Назначение |
|------|-----------|
| `server/services/inventory.js` | `applyStockChange`, `createMaterial`, `updateMaterial`, `receiveStock`, `listMaterials`, `listMovements`. |
| `server/routes/materials.routes.js` | `/api/materials/*`. |
| `server/services/orders.js` | Списание/возврат материалов в заказах (`addOrderMaterial`, `updateOrderMaterial`, `removeOrderMaterial`, отмена в `changeStatus`). |

## 5.3. Главная идея: одна точка изменения остатка

Любое изменение остатка проходит через `applyStockChange`:

```js
export function applyStockChange({ materialId, delta, type, orderId, userId, comment, at }) {
  const material = db.prepare('SELECT * FROM materials WHERE id = ?').get(materialId);
  const newStock = roundQty(material.stock + delta);
  if (newStock < 0) {
    throw new ApiError(409, 'Недостаточно материала «…» на складе: остаток 44 л, запрошено 1000 л');
  }
  db.prepare('UPDATE materials SET stock = ? WHERE id = ?').run(newStock, materialId);
  db.prepare('INSERT INTO stock_movements (material_id, type, delta, order_id, user_id, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(materialId, type, delta, orderId, userId, comment, at || nowIso());
  return getMaterial(materialId);
}
```

- `delta < 0` — остаток уменьшается (списание, `type = 'writeoff'`).
- `delta > 0` — остаток увеличивается (приход `income` или возврат `return`).
- Остаток и запись в журнал меняются **всегда вместе**, внутри одной транзакции вызывающей функции.
- Если остаток ушёл бы в минус — ошибка 409, транзакция откатывается (материал в заказ не добавляется).

## 5.4. Откуда вызывается изменение остатка

| Событие | `delta` | `type` | Кто инициирует |
|---------|---------|--------|----------------|
| Создание материала с начальным остатком | `+stock` | `income` | Менеджер/владелец |
| Приход товара (`POST /api/materials/:id/receive`) | `+quantity` | `income` | Менеджер/владелец |
| Добавление материала в заказ | `−quantity` | `writeoff` | Назначенный механик, менеджер, владелец |
| Увеличение количества материала в заказе | `−Δ` | `writeoff` | То же |
| Уменьшение количества материала в заказе | `+|Δ|` | `return` | То же |
| Удаление материала из заказа | `+quantity` | `return` | То же |
| Отмена заказа | `+quantity` по каждой строке | `return` | Менеджер/владелец |

Пример: механик Иван добавляет в заказ 5 л масла. Остаток был 44 л → стал 39 л, в `stock_movements` появилась строка `writeoff, −5, «Списание в заказ ЗН-2026-0023»`. Если он ошибся и удалил материал — остаток вернулся к 44 л, в журнале появилась строка `return, +5`.

## 5.5. Материалы в заказе

При добавлении материала в заказ (`addOrderMaterial`) в `order_materials` сохраняется **снимок**: название, единица, цена на момент списания, количество. Если материал с таким `material_id` уже есть в заказе, количество суммируется в одной строке.

```js
inventory.applyStockChange({ materialId, delta: -quantity, type: 'writeoff', orderId, userId: user.id, comment: `Списание в заказ ${order.number}` });
const existing = db.prepare('SELECT * FROM order_materials WHERE order_id = ? AND material_id = ?').get(orderId, materialId);
if (existing) {
  db.prepare('UPDATE order_materials SET quantity = ? WHERE id = ?').run(existing.quantity + quantity, existing.id);
} else {
  db.prepare('INSERT INTO order_materials (order_id, material_id, name, unit, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(orderId, material.id, material.name, material.unit, material.price, quantity, now);
}
```

Права: добавлять и менять материалы в заказе может **назначенный на заказ механик**, менеджер или владелец, и только пока заказ в статусе `accepted`, `in_progress` или `waiting_parts` (`assertCanEditMaterials`).

## 5.6. Низкие остатки

В выборке материалов вычисляются флаги:

```sql
CASE WHEN m.stock <= 0 THEN 1 ELSE 0 END AS is_out,
CASE WHEN m.stock <= m.min_stock THEN 1 ELSE 0 END AS is_low
```

- В демо-данных «Антифриз G12» имеет остаток 3 л при минимуме 6 л → `is_low = true`.
- В интерфейсе склада такие позиции подсвечиваются, а владелец видит их количество в аналитике (`low_stock_count`).

## 5.7. Эндпоинты

| Метод | Путь | Доступ | Описание |
|-------|------|--------|----------|
| GET | `/api/materials?search=` | все сотрудники | Список материалов с остатками. `all=1` (менеджер/владелец) — включая отключённые. |
| GET | `/api/materials/movements?material_id=&limit=` | все сотрудники | Журнал движений склада (новые сверху) с названием материала, номером заказа и ФИО сотрудника. |
| POST | `/api/materials` | менеджер, владелец | Новый материал. Если `stock > 0` — создаётся приход «Начальный остаток». |
| PATCH | `/api/materials/:id` | менеджер, владелец | Изменить название, артикул, цену, минимум, активность. Остаток так не меняется — только движениями. |
| POST | `/api/materials/:id/receive` | менеджер, владелец | Приход: `{ quantity, comment? }`. |
| POST | `/api/orders/:id/materials` | назначенный механик, менеджер, владелец | Списать материал в заказ: `{ material_id, quantity }`. |
| PATCH | `/api/orders/:id/materials/:itemId` | то же | Изменить количество: `{ quantity }`. |
| DELETE | `/api/orders/:id/materials/:itemId` | то же | Вернуть материал на склад. |

## 5.8. Как объяснить преподавателю

> «Склад — это остаток в таблице materials плюс журнал движений. Менять остаток напрямую нигде нельзя: есть единственная функция applyStockChange, которая проверяет, что остаток не станет отрицательным, обновляет materials.stock и добавляет строку в stock_movements. Она вызывается в транзакции вместе с изменением заказа: добавили материал — списали, удалили или отменили заказ — вернули. Поэтому остаток и журнал всегда согласованы, а по журналу видно, кто, когда и по какому заказу списал материал».
