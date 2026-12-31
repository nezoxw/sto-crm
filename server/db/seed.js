// Наполнение базы демонстрационными данными.
// Запуск:  npm run seed  (если база пустая)  |  npm run reset  (удалить и создать заново)
import fs from 'node:fs';
import { config } from '../config.js';
import { hashPassword } from '../lib/security.js';

const RESET = process.argv.includes('--reset');

if (RESET) {
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(config.dbPath + suffix, { force: true });
  }
  console.log('• Старая база удалена');
}

const { db, withTransaction } = await import('./db.js');

const alreadyHasUsers = db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0;
if (alreadyHasUsers) {
  console.log('База уже содержит данные. Чтобы пересоздать демо-данные, выполните: npm run reset');
  process.exit(0);
}

// ─────────────────────────── вспомогательные функции дат ───────────────────────────
const iso = (date) => date.toISOString();
const now = new Date();
const DAY = 24 * 60 * 60 * 1000;
const minutesFromNow = (min) => new Date(now.getTime() - min * 60 * 1000);
const minutesAfter = (date, min) => new Date(date.getTime() + min * 60 * 1000);
/** Дата «N дней назад» на указанное время; никогда не в будущем. */
function past(daysAgo, hour = 12, minute = 0) {
  const d = new Date(now.getTime() - daysAgo * DAY);
  d.setHours(hour, minute, 0, 0);
  if (d.getTime() > now.getTime()) d.setTime(now.getTime() - 40 * 60 * 1000);
  return d;
}
/** Дата в одном из прошлых месяцев (monthsAgo = 1 — прошлый месяц). */
const monthDay = (monthsAgo, day, hour = 12) => new Date(now.getFullYear(), now.getMonth() - monthsAgo, day, hour, 0, 0);
const round3 = (n) => Math.round(n * 1000) / 1000;

const fmtPhone = (digits) => {
  const d = String(digits);
  return `+${d[0]} (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9, 11)}`;
};

// ─────────────────────────── подготовленные запросы ───────────────────────────
const stmt = {
  user: db.prepare(`INSERT INTO users (role, login, full_name, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  client: db.prepare(`INSERT INTO clients (full_name, phone, user_id, created_at) VALUES (?, ?, ?, ?)`),
  car: db.prepare(`INSERT INTO cars (client_id, brand, model, year, plate, vin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  service: db.prepare(`INSERT INTO services (name, description, price, created_at) VALUES (?, ?, ?, ?)`),
  material: db.prepare(`INSERT INTO materials (sku, name, unit, price, stock, min_stock, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  movement: db.prepare(`INSERT INTO stock_movements (material_id, type, delta, order_id, user_id, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  order: db.prepare(`INSERT INTO orders (number, client_id, car_id, manager_id, mechanic_id, status, description, bonus_redeemed, created_at, updated_at, ready_at, completed_at, cancelled_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  orderNumber: db.prepare(`UPDATE orders SET number = ? WHERE id = ?`),
  orderService: db.prepare(`INSERT INTO order_services (order_id, service_id, name, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  orderMaterial: db.prepare(`INSERT INTO order_materials (order_id, material_id, name, unit, price, quantity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`),
  history: db.prepare(`INSERT INTO order_status_history (order_id, from_status, to_status, comment, changed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  message: db.prepare(`INSERT INTO messages (order_id, sender_user_id, text, created_at) VALUES (?, ?, ?, ?)`),
  notification: db.prepare(`INSERT INTO notifications (user_id, order_id, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  sms: db.prepare(`INSERT INTO sms_log (phone, message, order_id, provider, status, created_at) VALUES (?, ?, ?, 'simulated', 'sent', ?)`),
  bonus: db.prepare(`INSERT INTO bonus_transactions (client_id, order_id, amount, reason, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  getStock: db.prepare(`SELECT stock FROM materials WHERE id = ?`),
  setStock: db.prepare(`UPDATE materials SET stock = ? WHERE id = ?`),
};

withTransaction(() => {
  // ─────────────────────────── сотрудники ───────────────────────────
  const createdLongAgo = monthDay(4, 1, 9);
  const staff = {};
  const addUser = (key, role, login, fullName, phone, password) => {
    const res = stmt.user.run(role, login, fullName, phone, hashPassword(password), iso(createdLongAgo));
    staff[key] = Number(res.lastInsertRowid);
  };
  addUser('owner', 'owner', 'owner', 'Александр Ковалёв', '79001110001', 'owner123');
  addUser('manager', 'manager', 'manager', 'Марина Орлова', '79001110002', 'manager123');
  addUser('mech1', 'mechanic', 'mech1', 'Иван Петров', '79001110003', 'mech123');
  addUser('mech2', 'mechanic', 'mech2', 'Сергей Смирнов', '79001110004', 'mech123');
  addUser('mech3', 'mechanic', 'mech3', 'Дмитрий Соколов', '79001110005', 'mech123');

  // ─────────────────────────── услуги (прайс-лист) ───────────────────────────
  const serviceList = [
    ['oil_change', 'Замена моторного масла', 'Слив старого масла, залив нового по норме производителя.', 900],
    ['oil_filter', 'Замена масляного фильтра', 'Снятие и установка масляного фильтра.', 500],
    ['diag_comp', 'Компьютерная диагностика', 'Считывание ошибок блоков управления, проверка датчиков.', 1500],
    ['diag_chassis', 'Диагностика ходовой части', 'Осмотр подвески, рулевого управления и тормозной системы на подъёмнике.', 1200],
    ['brake_pads', 'Замена тормозных колодок (ось)', 'Замена колодок на одной оси, очистка и смазка направляющих.', 1400],
    ['alignment', 'Развал-схождение', 'Регулировка углов установки колёс на стенде.', 2500],
    ['timing_belt', 'Замена ремня ГРМ', 'Замена ремня ГРМ с проверкой роликов и натяжителя.', 6500],
    ['spark_plugs', 'Замена свечей зажигания', 'Замена комплекта свечей зажигания.', 1800],
    ['tires', 'Шиномонтаж (4 колеса)', 'Снятие, монтаж и балансировка четырёх колёс.', 2600],
    ['shock', 'Замена амортизатора (1 шт.)', 'Снятие и установка переднего амортизатора.', 2800],
  ];
  const services = {};
  for (const [key, name, description, price] of serviceList) {
    const res = stmt.service.run(name, description, price, iso(createdLongAgo));
    services[key] = { id: Number(res.lastInsertRowid), name, price };
  }

  // ─────────────────────────── материалы (склад) ───────────────────────────
  const materialList = [
    ['oil', 'M-001', 'Масло моторное 5W-40', 'л', 700, 80, 20],
    ['oil_filter', 'M-002', 'Фильтр масляный', 'шт', 600, 30, 8],
    ['air_filter', 'M-003', 'Фильтр воздушный', 'шт', 750, 18, 5],
    ['pads', 'M-004', 'Колодки тормозные передние', 'компл.', 3200, 14, 4],
    ['plugs', 'M-005', 'Свеча зажигания', 'шт', 650, 48, 12],
    ['belt', 'M-006', 'Ремень ГРМ', 'шт', 3800, 6, 2],
    ['shock_part', 'M-007', 'Амортизатор передний', 'шт', 4600, 8, 4],
    ['brake_fluid', 'M-008', 'Жидкость тормозная DOT-4', 'л', 550, 10, 5],
    ['antifreeze', 'M-009', 'Антифриз G12', 'л', 650, 3, 6], // намеренно ниже минимума
  ];
  const materials = {};
  for (const [key, sku, name, unit, price, stock, minStock] of materialList) {
    const res = stmt.material.run(sku, name, unit, price, stock, minStock, iso(createdLongAgo));
    const id = Number(res.lastInsertRowid);
    materials[key] = { id, sku, name, unit, price, stock };
    stmt.movement.run(id, 'income', stock, null, staff.owner, 'Начальный остаток', iso(createdLongAgo));
  }

  // ─────────────────────────── клиенты и автомобили ───────────────────────────
  const clients = {};
  const cars = {};
  const addClient = (key, fullName, phone, createdAt, user = null) => {
    const res = stmt.client.run(fullName, phone, user, iso(createdAt));
    clients[key] = { id: Number(res.lastInsertRowid), fullName, phone, user };
  };
  const addCar = (key, clientKey, brand, model, year, plate, vin, createdAt) => {
    const res = stmt.car.run(clients[clientKey].id, brand, model, year, plate, vin, iso(createdAt));
    cars[key] = { id: Number(res.lastInsertRowid), clientId: clients[clientKey].id, brand, model, year, plate };
  };

  addUser('volkov', 'client', '79001112233', 'Дмитрий Волков', '79001112233', 'client123');
  addClient('volkov', 'Дмитрий Волков', '79001112233', createdLongAgo, staff.volkov);
  addCar('camry', 'volkov', 'Toyota', 'Camry', 2019, 'А123ВС77', 'XW7BF4FK10S123456', createdLongAgo);
  addCar('vesta', 'volkov', 'Lada', 'Vesta', 2021, 'М555ОР77', 'XTAGFL110M1234567', monthDay(2, 10));

  addUser('sokolova', 'client', '79002223344', 'Анна Соколова', '79002223344', 'client123');
  addClient('sokolova', 'Анна Соколова', '79002223344', createdLongAgo, staff.sokolova);
  addCar('rio', 'sokolova', 'Kia', 'Rio', 2020, 'В456ЕК77', 'Z94C241BBLR123456', createdLongAgo);

  addClient('kuznetsov', 'Олег Кузнецов', '79003334455', monthDay(2, 3));
  addCar('focus', 'kuznetsov', 'Ford', 'Focus', 2014, 'Е789КХ77', 'X9FKXXEEBEE123456', monthDay(2, 3));

  addClient('morozova', 'Ирина Морозова', '79004445566', monthDay(1, 12));
  addCar('solaris', 'morozova', 'Hyundai', 'Solaris', 2018, 'К321МН77', null, monthDay(1, 12));

  // ─────────────────────────── создание заказа-наряда ───────────────────────────
  let lastOrderNumber = '';

  function applyStockOut(materialKey, qty, orderId, userId, at, comment) {
    const m = materials[materialKey];
    const current = stmt.getStock.get(m.id).stock;
    if (current < qty) throw new Error(`В seed не хватает материала «${m.name}»: остаток ${current}, нужно ${qty}`);
    stmt.setStock.run(round3(current - qty), m.id);
    stmt.movement.run(m.id, 'writeoff', -qty, orderId, userId, comment, iso(at));
  }

  function readySmsText(orderNumber, car, client) {
    return `Мастер Авто: ваш автомобиль ${car.brand} ${car.model} (${car.plate}) готов к выдаче! Заказ-наряд ${orderNumber}. Ждём вас.`;
  }

  /**
   * spec: { client, car, mechanic, status, description, createdAt, readyAt, completedAt, cancelledAt,
   *         works: [[serviceKey, qty]], mats: [[materialKey, qty]], bonusRedeemed, waitingComment }
   */
  function addOrder(spec) {
    const {
      client: clientKey, car: carKey, mechanic = null, manager = 'manager', status, description = '',
      createdAt, readyAt = null, completedAt = null, cancelledAt = null,
      works = [], mats = [], bonusRedeemed = 0, waitingComment = '',
    } = spec;
    const client = clients[clientKey];
    const car = cars[carKey];
    const managerId = staff[manager];

    const res = stmt.order.run(
      null, client.id, car.id, managerId, mechanic ? staff[mechanic] : null, status, description, bonusRedeemed,
      iso(createdAt), iso(completedAt || readyAt || createdAt),
      readyAt ? iso(readyAt) : null, completedAt ? iso(completedAt) : null, cancelledAt ? iso(cancelledAt) : null,
    );
    const orderId = Number(res.lastInsertRowid);
    const number = `ЗН-${createdAt.getFullYear()}-${String(orderId).padStart(4, '0')}`;
    stmt.orderNumber.run(number, orderId);
    lastOrderNumber = number;

    // Работы и материалы (снимки цен на момент оформления)
    let subtotal = 0;
    for (const [serviceKey, qty = 1] of works) {
      const s = services[serviceKey];
      stmt.orderService.run(orderId, s.id, s.name, s.price, qty, iso(createdAt));
      subtotal += s.price * qty;
    }
    for (const [materialKey, qty] of mats) {
      const m = materials[materialKey];
      stmt.orderMaterial.run(orderId, m.id, m.name, m.unit, m.price, qty, iso(createdAt));
      subtotal += m.price * qty;
      applyStockOut(materialKey, qty, orderId, mechanic ? staff[mechanic] : managerId, createdAt, `Списание по заказ-наряду ${number}`);
    }
    subtotal = Math.round(subtotal * 100) / 100;
    const total = Math.round((subtotal - bonusRedeemed) * 100) / 100;

    // История статусов
    stmt.history.run(orderId, null, 'accepted', 'Заказ-наряд создан', managerId, iso(createdAt));
    const inProgressAt = minutesAfter(createdAt, 35);
    const reachedInProgress = ['in_progress', 'waiting_parts', 'ready', 'completed'].includes(status);
    if (reachedInProgress) {
      stmt.history.run(orderId, 'accepted', 'in_progress', 'Механик приступил к работам', mechanic ? staff[mechanic] : managerId, iso(inProgressAt));
    }
    if (status === 'waiting_parts') {
      stmt.history.run(orderId, 'in_progress', 'waiting_parts', waitingComment || 'Ожидаем запчасти', mechanic ? staff[mechanic] : managerId, iso(minutesAfter(createdAt, 90)));
    }
    if ((status === 'ready' || status === 'completed') && readyAt) {
      const from = status === 'waiting_parts' ? 'waiting_parts' : 'in_progress';
      stmt.history.run(orderId, from, 'ready', 'Автомобиль готов к выдаче', mechanic ? staff[mechanic] : managerId, iso(readyAt));
    }
    if (status === 'completed' && completedAt) {
      stmt.history.run(orderId, 'ready', 'completed', 'Автомобиль выдан, заказ закрыт', managerId, iso(completedAt));
    }
    if (status === 'cancelled' && cancelledAt) {
      stmt.history.run(orderId, 'accepted', 'cancelled', 'Заказ отменён', managerId, iso(cancelledAt));
    }

    // Списание бонусов при оформлении
    if (bonusRedeemed > 0) {
      stmt.bonus.run(client.id, orderId, -bonusRedeemed, 'redeem', `Оплата бонусами по заказу ${number}`, iso(createdAt));
    }

    // Уведомление о готовности: SMS — незарегистрированному, кабинет — зарегистрированному
    if ((status === 'ready' || status === 'completed') && readyAt) {
      if (client.user) {
        stmt.notification.run(
          client.user, orderId, 'Ваш автомобиль готов!',
          `Автомобиль ${car.brand} ${car.model} (${car.plate}) готов к выдаче. Заказ-наряд ${number}.`,
          status === 'ready' ? 0 : 1, iso(readyAt),
        );
      } else {
        stmt.sms.run(client.phone, readySmsText(number, car, client), orderId, iso(readyAt));
      }
    }

    // Начисление бонусов при закрытии заказа (только зарегистрированным клиентам)
    if (status === 'completed' && completedAt && client.user) {
      const accrued = Math.round(total * 0.05); // 5% — значение по умолчанию
      if (accrued > 0) {
        stmt.bonus.run(client.id, orderId, accrued, 'accrual', `Начисление бонусов за заказ ${number}`, iso(completedAt));
        stmt.notification.run(
          client.user, orderId, `Заказ-наряд ${number} выдан`,
          `Начислено ${accrued} бонусов. Спасибо, что выбираете «Мастер Авто»!`,
          1, iso(minutesAfter(completedAt, 1)),
        );
      }
    }

    return { orderId, number, total };
  }

  // ─────────────────────────── заказы прошлых месяцев (для графика) ───────────────────────────
  for (const m of [3, 2, 1]) {
    const completed1 = monthDay(m, 8, 12);
    addOrder({
      client: 'volkov', car: 'camry', mechanic: 'mech1', status: 'completed', description: 'Плановое ТО: замена масла и масляного фильтра.',
      createdAt: minutesAfter(completed1, -24 * 60), readyAt: minutesAfter(completed1, -90), completedAt: completed1,
      works: [['oil_change', 1], ['oil_filter', 1]], mats: [['oil', 4.5], ['oil_filter', 1]],
    });

    const completed2 = monthDay(m, 15, 15);
    addOrder({
      client: 'kuznetsov', car: 'focus', mechanic: 'mech2', status: 'completed', description: 'Скрип при торможении, диагностика ходовой.',
      createdAt: minutesAfter(completed2, -24 * 60), readyAt: minutesAfter(completed2, -90), completedAt: completed2,
      works: m === 2 ? [['diag_chassis', 1], ['brake_pads', 1], ['diag_comp', 1]] : [['diag_chassis', 1], ['brake_pads', 1]],
      mats: [['pads', 1]],
    });

    const completed3 = monthDay(m, 22, 11);
    const works3 = [['tires', 1], ['alignment', 1]];
    if (m === 3) works3.push(['oil_change', 1]);
    if (m === 1) works3.push(['diag_comp', 1]);
    addOrder({
      client: 'sokolova', car: 'rio', mechanic: 'mech3', status: 'completed', description: 'Сезонная замена шин, развал-схождение.',
      createdAt: minutesAfter(completed3, -24 * 60), readyAt: minutesAfter(completed3, -90), completedAt: completed3,
      works: works3, mats: m === 3 ? [['oil', 4]] : [],
    });
  }

  // ─────────────────────────── заказы текущего месяца ───────────────────────────
  // Завершённые заказы (участвуют в аналитике текущего месяца)
  const fCompleted = past(25, 14);
  addOrder({
    client: 'kuznetsov', car: 'focus', mechanic: 'mech3', status: 'completed', description: 'Плановое ТО: замена масла и масляного фильтра.',
    createdAt: minutesAfter(fCompleted, -24 * 60), readyAt: minutesAfter(fCompleted, -90), completedAt: fCompleted,
    works: [['oil_change', 1], ['oil_filter', 1]], mats: [['oil', 4.5], ['oil_filter', 1]],
  });

  const eCompleted = past(20, 13);
  addOrder({
    client: 'morozova', car: 'solaris', mechanic: 'mech2', status: 'completed', description: 'Стук в передней подвеске, требуется замена амортизатора.',
    createdAt: minutesAfter(eCompleted, -24 * 60), readyAt: minutesAfter(eCompleted, -90), completedAt: eCompleted,
    works: [['diag_comp', 1], ['shock', 1]], mats: [['shock_part', 1]],
  });

  const dCompleted = past(14, 16);
  addOrder({
    client: 'volkov', car: 'camry', mechanic: 'mech3', status: 'completed', description: 'Замена ремня ГРМ и свечей зажигания по регламенту.',
    createdAt: minutesAfter(dCompleted, -24 * 60), readyAt: minutesAfter(dCompleted, -90), completedAt: dCompleted,
    works: [['timing_belt', 1], ['spark_plugs', 1]], mats: [['belt', 1], ['plugs', 4]],
  });

  const cCompleted = past(9, 12);
  addOrder({
    client: 'sokolova', car: 'rio', mechanic: 'mech1', status: 'completed', description: 'Сезонный шиномонтаж и регулировка развала-схождения.',
    createdAt: minutesAfter(cCompleted, -24 * 60), readyAt: minutesAfter(cCompleted, -90), completedAt: cCompleted,
    works: [['alignment', 1], ['tires', 1]],
  });

  const bCompleted = past(5, 17);
  addOrder({
    client: 'kuznetsov', car: 'focus', mechanic: 'mech2', status: 'completed', description: 'Скрип при торможении, замена передних колодок.',
    createdAt: minutesAfter(bCompleted, -24 * 60), readyAt: minutesAfter(bCompleted, -90), completedAt: bCompleted,
    works: [['diag_chassis', 1], ['brake_pads', 1]], mats: [['pads', 1], ['brake_fluid', 1]],
  });

  const gCompleted = past(3, 15);
  addOrder({
    client: 'sokolova', car: 'rio', mechanic: 'mech2', status: 'completed', description: 'Плановое ТО: свечи зажигания и воздушный фильтр.',
    createdAt: minutesAfter(gCompleted, -24 * 60), readyAt: minutesAfter(gCompleted, -90), completedAt: gCompleted,
    works: [['spark_plugs', 1]], mats: [['plugs', 4], ['air_filter', 1]],
  });

  const aCompleted = past(2, 11);
  addOrder({
    client: 'volkov', car: 'camry', mechanic: 'mech1', status: 'completed', description: 'Плановое ТО: замена масла и масляного фильтра.',
    createdAt: minutesAfter(aCompleted, -24 * 60), readyAt: minutesAfter(aCompleted, -90), completedAt: aCompleted,
    works: [['oil_change', 1], ['oil_filter', 1]], mats: [['oil', 5], ['oil_filter', 1]],
  });

  // Заказ, где клиент частично оплатил работу бонусами
  const hCompleted = past(1, 16);
  addOrder({
    client: 'volkov', car: 'camry', mechanic: 'mech2', status: 'completed', description: 'Регулировка развала-схождения после замены подвески.',
    createdAt: minutesAfter(hCompleted, -5 * 60), readyAt: minutesAfter(hCompleted, -90), completedAt: hCompleted,
    works: [['alignment', 1]], bonusRedeemed: 300,
  });

  // Активные заказы
  // 1) В работе — с перепиской механика и клиента
  const iCreated = minutesFromNow(300); // 5 часов назад
  const inProgress = addOrder({
    client: 'volkov', car: 'camry', mechanic: 'mech1', status: 'in_progress',
    description: 'Замена переднего амортизатора, дополнительно согласована замена масла.',
    createdAt: iCreated, works: [['shock', 1], ['oil_change', 1]], mats: [['shock_part', 1], ['oil', 4.5]],
  });
  stmt.notification.run(
    clients.volkov.user, inProgress.orderId, `Заказ-наряд ${inProgress.number} в работе`,
    'Механик Иван Петров приступил к работам.', 1, iso(minutesAfter(iCreated, 35)),
  );
  stmt.message.run(inProgress.orderId, staff.mech1, 'Дмитрий, добрый день! При осмотре подтвердили износ переднего амортизатора. Также предлагаю заменить масло: работы 900 ₽ + масло 3 150 ₽. Согласуете?', iso(minutesAfter(iCreated, 50)));
  stmt.message.run(inProgress.orderId, staff.volkov, 'Да, давайте заменим масло. И позвоните, пожалуйста, за час до готовности.', iso(minutesAfter(iCreated, 80)));
  stmt.message.run(inProgress.orderId, staff.mech1, 'Хорошо, масло добавил в заказ. Позвоним заранее.', iso(minutesAfter(iCreated, 95)));

  // 2) Ожидает запчастей
  const jCreated = minutesFromNow(180); // 3 часа назад
  addOrder({
    client: 'kuznetsov', car: 'focus', mechanic: 'mech2', status: 'waiting_parts',
    description: 'Стук в передней подвеске, требуется замена амортизатора.',
    createdAt: jCreated, works: [['diag_chassis', 1], ['shock', 1]], waitingComment: 'Ожидаем поступление амортизатора от поставщика',
  });

  // 3) Готов к выдаче — зарегистрированный клиент (уведомление в кабинете)
  addOrder({
    client: 'sokolova', car: 'rio', mechanic: 'mech3', status: 'ready', description: 'Замена передних тормозных колодок и диагностика ходовой.',
    createdAt: past(1, 10), readyAt: minutesFromNow(80),
    works: [['brake_pads', 1], ['diag_chassis', 1]], mats: [['pads', 1], ['brake_fluid', 1]],
  });

  // 4) Готов к выдаче — незарегистрированный клиент (SMS в журнале)
  addOrder({
    client: 'morozova', car: 'solaris', mechanic: 'mech2', status: 'ready', description: 'Плановое ТО: замена масла и масляного фильтра.',
    createdAt: past(1, 15), readyAt: minutesFromNow(35),
    works: [['oil_change', 1], ['oil_filter', 1]], mats: [['oil', 4.5], ['oil_filter', 1]],
  });

  // 5) Принят, механик ещё не назначен
  addOrder({
    client: 'volkov', car: 'vesta', mechanic: null, status: 'accepted', description: 'Сезонная замена шин и развал-схождение.',
    createdAt: minutesFromNow(25), works: [['tires', 1], ['alignment', 1]],
  });
});

// ─────────────────────────── итоги ───────────────────────────
const counts = {
  users: db.prepare('SELECT COUNT(*) AS n FROM users').get().n,
  clients: db.prepare('SELECT COUNT(*) AS n FROM clients').get().n,
  cars: db.prepare('SELECT COUNT(*) AS n FROM cars').get().n,
  services: db.prepare('SELECT COUNT(*) AS n FROM services').get().n,
  materials: db.prepare('SELECT COUNT(*) AS n FROM materials').get().n,
  orders: db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,
  sms: db.prepare('SELECT COUNT(*) AS n FROM sms_log').get().n,
};

console.log('✓ Демо-данные успешно созданы:');
console.log(`  пользователей: ${counts.users}, клиентов: ${counts.clients}, автомобилей: ${counts.cars}`);
console.log(`  услуг: ${counts.services}, материалов: ${counts.materials}, заказ-нарядов: ${counts.orders}, SMS: ${counts.sms}`);
console.log('');
console.log('Демо-доступы:');
console.log('  Владелец:  owner   / owner123');
console.log('  Менеджер:  manager / manager123');
console.log('  Механик 1: mech1   / mech123   (Иван Петров)');
console.log('  Механик 2: mech2   / mech123   (Сергей Смирнов)');
console.log('  Механик 3: mech3   / mech123   (Дмитрий Соколов)');
console.log('  Клиент:    +7 (900) 111-22-33 / client123  (Дмитрий Волков)');
console.log('  Клиент:    +7 (900) 222-33-44 / client123  (Анна Соколова)');
console.log('  Без аккаунта: Олег Кузнецов +7 (900) 333-44-55, Ирина Морозова +7 (900) 444-55-66');
