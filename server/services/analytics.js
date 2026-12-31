// Аналитика для владельца: выручка за период, статистика по механикам, топы услуг и материалов.
import { db } from '../db/db.js';
import { ApiError, roundMoney } from '../lib/http.js';
import { ACTIVE_STATUSES, STATUSES, STATUS_LABELS } from './orders.js';

/** Локальная дата в формате ГГГГ-ММ-ДД (без сдвига часового пояса). */
function formatLocalDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Ключ месяца текущей даты: "2026-12". */
export function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** Разбирает "ГГГГ-ММ" в границы месяца [fromTs, toTs) в UTC-ISO. */
function parseMonth(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month))) throw new ApiError(400, 'Месяц должен быть в формате ГГГГ-ММ');
  const [year, monthNumber] = String(month).split('-').map(Number);
  if (monthNumber < 1 || monthNumber > 12) throw new ApiError(400, 'Некорректный номер месяца');
  const from = new Date(year, monthNumber - 1, 1, 0, 0, 0, 0);
  const to = new Date(year, monthNumber, 1, 0, 0, 0, 0); // первое число следующего месяца
  return {
    fromTs: from.toISOString(),
    toTs: to.toISOString(),
    from: formatLocalDate(from),
    to: formatLocalDate(new Date(to.getTime() - 1)),
    month: `${year}-${String(monthNumber).padStart(2, '0')}`,
  };
}

/** Разбирает дату "ГГГГ-ММ-ДД" в локальную полночь. */
function parseDate(value, field) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) throw new ApiError(400, `${field}: дата должна быть в формате ГГГГ-ММ-ДД`);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, `${field}: некорректная дата`);
  return date;
}

/**
 * Определяет период анализа:
 *  • ?month=ГГГГ-ММ — календарный месяц;
 *  • ?from=ГГГГ-ММ-ДД&to=ГГГГ-ММ-ДД — произвольный диапазон дат (включительно);
 *  • без параметров — текущий месяц.
 */
export function resolvePeriod({ month, from, to } = {}) {
  if (month) return parseMonth(month);
  if (from && to) {
    const start = parseDate(from, 'from');
    const endInclusive = parseDate(to, 'to');
    if (start > endInclusive) throw new ApiError(400, 'Дата начала периода больше даты окончания');
    const endExclusive = new Date(endInclusive.getFullYear(), endInclusive.getMonth(), endInclusive.getDate() + 1);
    return {
      fromTs: start.toISOString(),
      toTs: endExclusive.toISOString(),
      from: formatLocalDate(start),
      to: formatLocalDate(endInclusive),
      month: null,
    };
  }
  if (from || to) throw new ApiError(400, 'Укажите обе даты: from и to');
  return parseMonth(currentMonthKey());
}

/**
 * Сводка за период. Выручка считается по выданным (completed) заказам,
 * дата которых (completed_at) попала в период.
 */
export function getSummary(periodInput = {}) {
  const period = resolvePeriod(periodInput);

  // 1. Все выданные заказы периода с суммами работ и материалов
  const orders = db.prepare(`
    SELECT o.id, o.mechanic_id, o.bonus_redeemed,
           (SELECT COALESCE(SUM(s.price * s.quantity), 0) FROM order_services s WHERE s.order_id = o.id) AS works_total,
           (SELECT COALESCE(SUM(m.price * m.quantity), 0) FROM order_materials m WHERE m.order_id = o.id) AS materials_total
    FROM orders o
    WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
  `).all(period.fromTs, period.toTs);

  let revenue = 0;
  let worksRevenue = 0;
  let materialsRevenue = 0;
  let bonusRedeemed = 0;
  const byMechanicMap = new Map();

  for (const order of orders) {
    const works = roundMoney(order.works_total);
    const materials = roundMoney(order.materials_total);
    const total = roundMoney(Math.max(0, works + materials - order.bonus_redeemed));

    revenue += total;
    worksRevenue += works;
    materialsRevenue += materials;
    bonusRedeemed += order.bonus_redeemed;

    const key = order.mechanic_id ?? 0; // 0 — заказ без назначенного механика
    const entry = byMechanicMap.get(key) || { orders_count: 0, revenue: 0, works_revenue: 0, materials_revenue: 0 };
    entry.orders_count += 1;
    entry.revenue = roundMoney(entry.revenue + total);
    entry.works_revenue = roundMoney(entry.works_revenue + works);
    entry.materials_revenue = roundMoney(entry.materials_revenue + materials);
    byMechanicMap.set(key, entry);
  }

  revenue = roundMoney(revenue);
  worksRevenue = roundMoney(worksRevenue);
  materialsRevenue = roundMoney(materialsRevenue);
  const ordersCount = orders.length;

  // 2. Статистика по механикам: показываем всех механиков, даже с нулями
  const mechanics = db.prepare("SELECT id, full_name FROM users WHERE role = 'mechanic' ORDER BY full_name COLLATE NOCASE").all();
  const withAvg = (base) => ({
    ...base,
    avg_check: base.orders_count > 0 ? roundMoney(base.revenue / base.orders_count) : 0,
  });
  const byMechanic = mechanics.map((m) =>
    withAvg({ mechanic_id: m.id, full_name: m.full_name, ...(byMechanicMap.get(m.id) || { orders_count: 0, revenue: 0, works_revenue: 0, materials_revenue: 0 }) }),
  );
  const unassigned = byMechanicMap.get(0);
  if (unassigned) byMechanic.push(withAvg({ mechanic_id: null, full_name: 'Без механика', ...unassigned }));
  byMechanic.sort((a, b) => b.revenue - a.revenue || b.orders_count - a.orders_count || a.full_name.localeCompare(b.full_name, 'ru'));

  // 3. Топ услуг и материалов периода
  const topServices = db.prepare(`
    SELECT s.name, SUM(s.quantity) AS count, ROUND(SUM(s.price * s.quantity), 2) AS revenue
    FROM order_services s
    JOIN orders o ON o.id = s.order_id
    WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
    GROUP BY s.name
    ORDER BY revenue DESC, count DESC
    LIMIT 5
  `).all(period.fromTs, period.toTs);

  const topMaterials = db.prepare(`
    SELECT m.name, m.unit, ROUND(SUM(m.quantity), 3) AS quantity, ROUND(SUM(m.price * m.quantity), 2) AS revenue
    FROM order_materials m
    JOIN orders o ON o.id = m.order_id
    WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
    GROUP BY m.name, m.unit
    ORDER BY revenue DESC, quantity DESC
    LIMIT 5
  `).all(period.fromTs, period.toTs);

  // 4. Текущее состояние: заказы по статусам и низкие остатки
  const statusRows = db.prepare('SELECT status, COUNT(*) AS count FROM orders GROUP BY status').all();
  const statusMap = Object.fromEntries(statusRows.map((r) => [r.status, r.count]));
  const statusCounts = STATUSES.map((status) => ({ status, label: STATUS_LABELS[status], count: statusMap[status] || 0 }));
  const activeOrders = ACTIVE_STATUSES.reduce((sum, s) => sum + (statusMap[s] || 0), 0);
  const lowStockCount = db.prepare('SELECT COUNT(*) AS n FROM materials WHERE is_active = 1 AND stock <= min_stock').get().n;

  // 5. Бонусы, начисленные за период (по журналу операций)
  const bonusAccrued = db.prepare(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM bonus_transactions WHERE reason = 'accrual' AND created_at >= ? AND created_at < ?",
  ).get(period.fromTs, period.toTs).total;

  return {
    period: { from: period.from, to: period.to, month: period.month },
    revenue,
    orders_count: ordersCount,
    avg_check: ordersCount > 0 ? roundMoney(revenue / ordersCount) : 0,
    works_revenue: worksRevenue,
    materials_revenue: materialsRevenue,
    bonus_redeemed: bonusRedeemed,
    bonus_accrued: bonusAccrued,
    active_orders: activeOrders,
    status_counts: statusCounts,
    by_mechanic: byMechanic,
    top_services: topServices,
    top_materials: topMaterials,
    low_stock_count: lowStockCount,
  };
}

/** Выручка и количество выданных заказов по месяцам (для графика). */
export function getMonthly({ months = 6 } = {}) {
  const count = Math.min(Math.max(Number(months) || 6, 1), 24);
  const now = new Date();
  const result = [];

  const revenueStmt = db.prepare(`
    SELECT COUNT(*) AS orders_count,
           COALESCE(SUM(works + materials - bonus_redeemed), 0) AS revenue
    FROM (
      SELECT o.id, o.bonus_redeemed,
             (SELECT COALESCE(SUM(s.price * s.quantity), 0) FROM order_services s WHERE s.order_id = o.id) AS works,
             (SELECT COALESCE(SUM(m.price * m.quantity), 0) FROM order_materials m WHERE m.order_id = o.id) AS materials
      FROM orders o
      WHERE o.status = 'completed' AND o.completed_at >= ? AND o.completed_at < ?
    )
  `);

  for (let i = count - 1; i >= 0; i--) {
    const firstDay = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${firstDay.getFullYear()}-${String(firstDay.getMonth() + 1).padStart(2, '0')}`;
    const period = parseMonth(key);
    const row = revenueStmt.get(period.fromTs, period.toTs);
    result.push({ month: key, revenue: roundMoney(row.revenue), orders_count: row.orders_count });
  }

  return { months: result };
}
