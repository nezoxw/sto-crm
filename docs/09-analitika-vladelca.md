# Этап 9. Аналитика владельца

## 9.1. Что сделано

- Сводка за месяц (или произвольный период): выручка, количество выданных заказов, средний чек, выручка по работам и материалам, списанные и начисленные бонусы, активные заказы.
- Таблица по механикам: сколько машин обслужил каждый, на какую сумму, средний чек.
- Топ-5 услуг и топ-5 материалов периода.
- График выручки за последние 6 месяцев.
- Текущие заказы по статусам и количество позиций склада ниже минимума.
- Доступ — только владелец (`requireRole('owner')`).

## 9.2. Файлы

| Файл | Назначение |
|------|-----------|
| `server/services/analytics.js` | `resolvePeriod`, `getSummary`, `getMonthly`, `currentMonthKey`. |
| `server/routes/analytics.routes.js` | `GET /api/analytics/summary`, `GET /api/analytics/monthly`. |

## 9.3. Как определяется период

- `?month=2026-12` — календарный месяц (с 1-го числа 00:00 по местному времени до 1-го числа следующего месяца, не включая).
- `?from=2026-12-01&to=2026-12-15` — произвольный диапазон дат включительно.
- Без параметров — текущий месяц.

Границы переводятся в UTC-ISO строки:

```js
const from = new Date(year, monthNumber - 1, 1, 0, 0, 0, 0);
const to = new Date(year, monthNumber, 1, 0, 0, 0, 0); // исключительно
fromTs = from.toISOString();
toTs = to.toISOString();
```

Почему через локальное время: СТО работает по местному времени, и заказ, выданный 1 декабря в 00:30 по Москве, должен попасть в декабрь, а не в ноябрь (в UTC это ещё 30 ноября).

## 9.4. Какие заказы учитываются

**Только выданные** (`status = 'completed'`) и только те, у которых `completed_at` попал в период:

```sql
WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
```

Отменённые и активные заказы в выручку не входят. Активные показываются отдельно — в блоке «Заказы по статусам».

## 9.5. Формулы

Для каждого выданного заказа периода:

```
works_total     = Σ(цена работы × количество)
materials_total = Σ(цена материала × количество)
total           = works_total + materials_total − bonus_redeemed
```

Сводные показатели:

| Показатель | Формула |
|------------|---------|
| `revenue` (выручка) | Σ `total` по выданным заказам периода |
| `orders_count` | количество выданных заказов периода |
| `avg_check` | `revenue / orders_count` (0, если заказов нет) |
| `works_revenue` | Σ `works_total` |
| `materials_revenue` | Σ `materials_total` |
| `bonus_redeemed` | Σ `bonus_redeemed` (сколько клиенты оплатили бонусами) |
| `bonus_accrued` | Σ начислений (`reason = 'accrual'`) за период по журналу бонусов |

> Выручка — это фактически оплаченная сумма: работы + материалы − скидка бонусами.

## 9.6. Статистика по механикам

- Для каждого заказа берётся `mechanic_id`.
- Заказы группируются в `Map` по механику: `orders_count`, `revenue`, `works_revenue`, `materials_revenue`.
- В ответ попадают **все** механики из справочника (даже с нулями), чтобы владелец видел полную картину.
- Если выданный заказ без механика — добавляется строка «Без механика».
- `avg_check` = выручка механика / число его машин.
- Сортировка: по выручке, затем по числу машин.

Ответ по каждому механику:

```json
{
  "mechanic_id": 4, "full_name": "Сергей Смирнов",
  "orders_count": 4, "revenue": 22600, "works_revenue": 6800,
  "materials_revenue": 16050, "avg_check": 5650
}
```

## 9.7. Топы и график

**Топ услуг** — по строкам `order_services` выданных заказов периода:

```sql
SELECT s.name, SUM(s.quantity) AS count, ROUND(SUM(s.price * s.quantity), 2) AS revenue
FROM order_services s JOIN orders o ON o.id = s.order_id
WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
GROUP BY s.name ORDER BY revenue DESC, count DESC LIMIT 5
```

**Топ материалов** — аналогично по `order_materials` (с единицей измерения).

**График за 6 месяцев** (`GET /api/analytics/monthly?months=6`): для каждого из последних 6 месяцев (включая текущий) выполняется запрос выручки и числа заказов. Фронтенд рисует столбцы высотой пропорционально максимуму.

**Текущее состояние** (не зависит от выбранного месяца):
- количество заказов в каждом статусе (`status_counts`);
- число активных заказов (`active_orders`);
- число материалов с остатком ниже минимума (`low_stock_count`).

## 9.8. Эндпоинты

| Метод | Путь | Доступ | Ответ |
|-------|------|--------|-------|
| GET | `/api/analytics/summary?month=ГГГГ-ММ` | владелец | Сводка + `by_mechanic`, `top_services`, `top_materials`, `status_counts`, `period`. |
| GET | `/api/analytics/summary?from=&to=` | владелец | То же за произвольный период. |
| GET | `/api/analytics/monthly?months=6` | владелец | `{ months: [{ month, revenue, orders_count }] }`. |

Пример ответа `summary` (демо-данные, текущий месяц):

```json
{
  "period": { "from": "2026-12-01", "to": "2026-12-31", "month": "2026-12" },
  "revenue": 53050,
  "orders_count": 8,
  "avg_check": 6631.25,
  "works_revenue": 21000,
  "materials_revenue": 33350,
  "bonus_redeemed": 300,
  "bonus_accrued": 1633,
  "active_orders": 5,
  "status_counts": [ { "status": "accepted", "label": "Принят", "count": 1 }, … ],
  "by_mechanic": [
    { "mechanic_id": 4, "full_name": "Сергей Смирнов", "orders_count": 4, "revenue": 22600, "avg_check": 5650, … },
    { "mechanic_id": 5, "full_name": "Дмитрий Соколов", "orders_count": 2, "revenue": 19850, … },
    { "mechanic_id": 3, "full_name": "Иван Петров", "orders_count": 2, "revenue": 10600, … }
  ],
  "top_services": [ { "name": "Замена ремня ГРМ", "count": 1, "revenue": 6500 }, … ],
  "top_materials": [ { "name": "Амортизатор передний", "unit": "шт", "quantity": 1, "revenue": 4600 }, … ],
  "low_stock_count": 1
}
```

## 9.9. Как объяснить преподавателю

> «Аналитика считается SQL-запросами по выданным заказам, у которых дата закрытия completed_at попала в границы месяца, переведённые из местного времени в UTC. Выручка — это работы плюс материалы минус оплата бонусами. По каждому заказу известен механик, поэтому в JS мы группируем заказы в Map и получаем по каждому механику число машин, выручку и средний чек. Топы услуг и материалов — GROUP BY по строкам заказов. График за 6 месяцев — тот же расчёт в цикле по месяцам. Доступ к эндпоинтам закрыт ролью owner».
