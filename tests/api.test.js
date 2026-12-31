// Автоматические тесты REST API CRM «Мастер Авто» (встроенный модуль node:test).
// Запуск:  npm test
//
// Тесты работают с ОТДЕЛЬНОЙ временной базой данных (переменная окружения STO_DB_PATH),
// поэтому не затрагивают рабочую базу data/sto.db. Перед тестами база наполняется
// теми же демо-данными, что и командой `npm run reset`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

// ─────────────────────────── изолированная БД и запуск сервера ───────────────────────────

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sto-crm-test-'));
process.env.STO_DB_PATH = path.join(tmpDir, 'test.db');
process.env.NODE_ENV = 'test';

// Наполняем временную БД демо-данными (seed выводит много текста — временно заглушаем console.log)
const originalLog = console.log;
console.log = () => {};
await import('../server/db/seed.js');
console.log = originalLog;

const { app } = await import('../server/index.js');
const { db } = await import('../server/db/db.js');

const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api`;

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  try {
    db.close();
  } catch {
    /* уже закрыта */
  }
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    /* временная папка может быть занята — не влияет на результат тестов */
  }
});

// ─────────────────────────── вспомогательные функции ───────────────────────────

/** Клиент API с собственной сессией (отдельная «cookie-банка»). */
function createClient() {
  let cookie = '';
  async function request(method, urlPath, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookies = res.headers.getSetCookie?.() || [];
    if (setCookies.length) cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    const raw = await res.text();
    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = raw;
      }
    }
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (p) => request('GET', p),
    post: (p, b = {}) => request('POST', p, b),
    patch: (p, b = {}) => request('PATCH', p, b),
    put: (p, b = {}) => request('PUT', p, b),
    del: (p) => request('DELETE', p),
    get cookie() {
      return cookie;
    },
  };
}

/** Логин и возврат готового клиента API. */
async function loginClient(login, password) {
  const c = createClient();
  const res = await c.post('/auth/login', { login, password });
  assert.equal(res.status, 200, `Вход ${login} должен пройти успешно: ${JSON.stringify(res.data)}`);
  return c;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const assertClose = (actual, expected, message = '') => {
  assert.ok(Math.abs(Number(actual) - Number(expected)) < 1e-6, `${message} ожидалось ${expected}, получено ${actual}`);
};
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monthKeyLocal = () => todayLocal().slice(0, 7);

// ─────────────────────────── общие сессии и данные ───────────────────────────

let owner;
let manager;
let mech1;
let mech2;
let mech3;
let clientVolkov;
let clientSokolova;

before(async () => {
  owner = await loginClient('owner', 'owner123');
  manager = await loginClient('manager', 'manager123');
  mech1 = await loginClient('mech1', 'mech123');
  mech2 = await loginClient('mech2', 'mech123');
  mech3 = await loginClient('mech3', 'mech123');
  clientVolkov = await loginClient('79001112233', 'client123');
  clientSokolova = await loginClient('79002223344', 'client123');
});

// ════════════════════════════════════════════════════════════════════════════
//  1. Аутентификация и сессии
// ════════════════════════════════════════════════════════════════════════════

test('Аутентификация: вход, выход, защита от анонимного доступа', async () => {
  const anon = createClient();

  assert.equal((await anon.get('/auth/me')).status, 401);
  assert.equal((await anon.get('/orders')).status, 401);

  const badLogin = await anon.post('/auth/login', { login: 'owner', password: 'wrong-password' });
  assert.equal(badLogin.status, 401);
  assert.ok(badLogin.data.error);

  const c = createClient();
  const login = await c.post('/auth/login', { login: 'manager', password: 'manager123' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.role, 'manager');
  assert.ok(c.cookie.startsWith('sto_session='), 'должна установиться httpOnly-cookie сессии');
  assert.equal(login.data.user.password_hash, undefined, 'хеш пароля не должен попадать в ответ');

  const me = await c.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.login, 'manager');
  assert.equal(me.data.settings.company_name, 'Мастер Авто');
  assert.equal(me.data.settings.bonus_accrual_percent, 5);
  assert.equal(me.data.settings.bonus_max_redeem_percent, 30);
  assert.equal(me.data.settings.sms_registered_clients, false);

  const out = await c.post('/auth/logout');
  assert.equal(out.status, 200);
  assert.equal((await c.get('/auth/me')).status, 401, 'после выхода сессия недействительна');
});

test('Клиент видит свой бонусный баланс и счётчик уведомлений', async () => {
  const me = await clientVolkov.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user.role, 'client');
  assert.ok(Number.isInteger(me.data.user.client_id));
  assert.ok(typeof me.data.user.bonus_balance === 'number');
  assert.ok(typeof me.data.user.unread_notifications === 'number');
});

// ════════════════════════════════════════════════════════════════════════════
//  2. Матрица прав ролей
// ════════════════════════════════════════════════════════════════════════════

test('Права ролей: аналитика, сотрудники, настройки, SMS, склад, создание заказов', async () => {
  // Аналитика — только владелец
  assert.equal((await owner.get('/analytics/summary')).status, 200);
  assert.equal((await manager.get('/analytics/summary')).status, 403);
  assert.equal((await mech1.get('/analytics/summary')).status, 403);
  assert.equal((await clientVolkov.get('/analytics/summary')).status, 403);
  assert.equal((await owner.get('/analytics/monthly?months=6')).status, 200);
  assert.equal((await manager.get('/analytics/monthly')).status, 403);

  // Сотрудники: смотреть могут владелец и менеджер, создавать/менять — только владелец
  assert.equal((await owner.get('/staff')).status, 200);
  assert.equal((await manager.get('/staff?role=mechanic')).status, 200);
  assert.equal((await mech1.get('/staff')).status, 403);
  assert.equal((await clientVolkov.get('/staff')).status, 403);
  assert.equal((await manager.post('/staff', { role: 'mechanic', login: 'x1', full_name: 'Тест Тестов', password: 'test123' })).status, 403);

  // Настройки: читать может любой сотрудник, менять — только владелец
  assert.equal((await mech1.get('/settings')).status, 200);
  assert.equal((await clientVolkov.get('/settings')).status, 403);
  assert.equal((await manager.put('/settings', { bonus_accrual_percent: 7 })).status, 403);
  assert.equal((await owner.put('/settings', { bonus_accrual_percent: 7 })).status, 200);
  assert.equal((await owner.put('/settings', { bonus_accrual_percent: 5 })).status, 200);

  // SMS-журнал: владелец и менеджер
  assert.equal((await owner.get('/sms')).status, 200);
  assert.equal((await manager.get('/sms')).status, 200);
  assert.equal((await mech1.get('/sms')).status, 403);
  assert.equal((await clientVolkov.get('/sms')).status, 403);

  // Склад: смотрят все сотрудники, меняют менеджер и владелец; клиенту склад недоступен
  assert.equal((await mech1.get('/materials')).status, 200);
  assert.equal((await mech1.get('/materials/movements')).status, 200);
  assert.equal((await clientVolkov.get('/materials')).status, 403);
  assert.equal((await mech1.post('/materials', { name: 'Тест', price: 10 })).status, 403);

  // Заказы: создавать могут только менеджер и владелец
  assert.equal((await mech1.post('/orders', { description: 'тест' })).status, 403);
  assert.equal((await clientVolkov.post('/orders', { description: 'тест' })).status, 403);

  // Клиенты: клиенту список недоступен
  assert.equal((await clientVolkov.get('/clients')).status, 403);
  assert.equal((await mech1.get('/clients')).status, 200);
  assert.equal((await mech1.post('/clients', { full_name: 'Тест Тестов', phone: '+79990000001' })).status, 403);
});

// ════════════════════════════════════════════════════════════════════════════
//  3. Регистрация клиента и привязка к существующей карточке
// ════════════════════════════════════════════════════════════════════════════

test('Регистрация клиента привязывается к карточке, созданной менеджером', async () => {
  const created = await manager.post('/clients', { full_name: 'Тестовый Клиент', phone: '+7 999 123-45-67' });
  assert.equal(created.status, 201);
  const clientId = created.data.client.id;

  const carRes = await manager.post(`/clients/${clientId}/cars`, { brand: 'Lada', model: 'Granta', year: 2020, plate: 'Е001КХ99' });
  assert.equal(carRes.status, 201);
  assert.equal(carRes.data.car.plate, 'Е001КХ99');

  // До регистрации — обычная карточка без аккаунта
  const cardBefore = (await manager.get(`/clients/${clientId}`)).data.client;
  assert.equal(cardBefore.registered, false);

  // Менеджер успевает создать заказ до регистрации клиента
  const orderRes = await manager.post('/orders', {
    client_id: clientId,
    car_id: carRes.data.car.id,
    description: 'Тест привязки аккаунта',
    items: [{ name: 'Диагностика', price: 500, quantity: 1 }],
  });
  assert.equal(orderRes.status, 201);
  const orderId = orderRes.data.order.id;

  // Регистрация с тем же телефоном (в другом формате записи)
  const reg = createClient();
  const regRes = await reg.post('/auth/register', { full_name: 'Тестовый Клиент', phone: '8 (999) 123-45-67', password: 'testpass' });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.user.role, 'client');
  assert.equal(regRes.data.user.client_id, clientId, 'аккаунт должен привязаться к существующей карточке');

  // История заказов сохранилась
  const myOrders = await reg.get('/orders');
  assert.equal(myOrders.status, 200);
  assert.ok(myOrders.data.orders.some((o) => o.id === orderId));

  // Повторная регистрация на тот же телефон невозможна
  const dup = createClient();
  const dupRes = await dup.post('/auth/register', { full_name: 'Кто-то Ещё', phone: '+79991234567', password: 'testpass' });
  assert.equal(dupRes.status, 409);

  // Слишком короткий пароль
  const shortPass = createClient();
  assert.equal((await shortPass.post('/auth/register', { full_name: 'Иван Иванов', phone: '+79995550000', password: '123' })).status, 400);

  // Чужой заказ клиенту не виден
  const volkovCard = (await owner.get(`/clients?search=${encodeURIComponent('Волков')}`)).data.clients[0];
  const volkovOrders = (await owner.get(`/orders?client_id=${volkovCard.id}`)).data.orders;
  assert.ok(volkovOrders.length > 0);
  assert.equal((await reg.get(`/orders/${volkovOrders[0].id}`)).status, 403);

  // Новый клиент не зарегистрирован → бонусы в его заказе недоступны
  const order2 = (await manager.post('/orders', {
    client_id: clientId, car_id: carRes.data.car.id, description: 'Заказ после регистрации', items: [{ name: 'Работа', price: 1000, quantity: 1 }],
  })).data.order;
  // уже зарегистрирован — списание возможно в пределах лимита (но баланс 0 → 400 «Недостаточно бонусов»)
  const bonusRes = await manager.put(`/orders/${order2.id}/bonus`, { bonus_redeemed: 100 });
  assert.equal(bonusRes.status, 400);
});

// ════════════════════════════════════════════════════════════════════════════
//  4. Полный цикл заказа для зарегистрированного клиента
// ════════════════════════════════════════════════════════════════════════════

test('Заказ: создание → в работе → материалы → бонусы → готов → выдан; склад, бонусы, аналитика', async () => {
  const volkovCard = (await owner.get(`/clients?search=${encodeURIComponent('Волков')}`)).data.clients[0];
  const clientCard = (await owner.get(`/clients/${volkovCard.id}`)).data.client;
  const car = clientCard.cars[0];
  const balance0 = clientCard.bonus_balance;
  assert.equal(clientCard.registered, true);
  assert.ok(balance0 > 0, 'у Волкова должны быть бонусы из демо-данных');

  const mechanics = (await owner.get('/staff?role=mechanic')).data.staff;
  const m1 = mechanics.find((m) => m.login === 'mech1');
  const m2 = mechanics.find((m) => m.login === 'mech2');
  assert.ok(m1 && m2);

  const services = (await manager.get('/services')).data.services;
  const svc = services.find((s) => /масло/i.test(s.name)) || services[0];

  const materials = (await manager.get('/materials')).data.materials;
  const mat = materials.find((m) => m.name.includes('Масло моторное')) || materials.find((m) => m.stock >= 10) || materials[0];
  const qty = 2;
  const s0 = mat.stock;
  const stockOf = async (id) => (await manager.get('/materials')).data.materials.find((m) => m.id === id).stock;

  // ─── создание ───
  const createRes = await manager.post('/orders', {
    client_id: volkovCard.id,
    car_id: car.id,
    description: 'Тест: плановое ТО',
    mechanic_id: m1.id,
    items: [
      { name: 'Тестовая работа', price: 1000, quantity: 1 },
      { service_id: svc.id, quantity: 1 },
    ],
  });
  assert.equal(createRes.status, 201);
  const orderId = createRes.data.order.id;
  let o = createRes.data.order;
  assert.equal(o.status, 'accepted');
  assert.match(o.number, /^ЗН-\d{4}-\d{4}$/);
  assert.equal(o.totals.works_total, round2(1000 + svc.price));
  assert.equal(o.totals.bonus_redeemed, 0);
  assert.equal(o.mechanic.id, m1.id);
  assert.equal(o.permissions.can_edit_works, true);

  // механик сразу видит назначенный заказ в своём списке
  const mine = (await mech1.get('/orders?mechanic_id=me&active=1')).data.orders;
  assert.ok(mine.some((x) => x.id === orderId));
  const notMine = (await mech2.get('/orders?mechanic_id=me&active=1')).data.orders;
  assert.ok(!notMine.some((x) => x.id === orderId));

  // ─── статус «в работе» ───
  assert.equal((await mech2.post(`/orders/${orderId}/status`, { status: 'in_progress' })).status, 403, 'чужой механик не может менять статус');
  const inProg = await mech1.post(`/orders/${orderId}/status`, { status: 'in_progress', comment: 'Приступил к работе' });
  assert.equal(inProg.status, 200);
  o = inProg.data.order;
  assert.equal(o.status, 'in_progress');
  assert.equal(o.status_history.at(-1).to_status, 'in_progress');
  assert.equal(o.permissions.can_edit_materials, true);
  assert.equal(o.permissions.can_edit_works, false);
  assert.equal(o.permissions.can_edit_bonus, false);
  assert.equal(o.permissions.can_chat, true);
  assert.ok(o.permissions.transitions.some((t) => t.status === 'ready'));
  assert.ok(!o.permissions.transitions.some((t) => t.status === 'completed'));

  // механик не может менять состав работ и бонусы
  assert.equal((await mech1.post(`/orders/${orderId}/works`, { name: 'Лишняя работа', price: 100 })).status, 403);
  assert.equal((await mech1.put(`/orders/${orderId}/bonus`, { bonus_redeemed: 10 })).status, 403);

  // ─── материалы: списание, изменение, возврат ───
  assert.equal((await mech2.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: qty })).status, 403, 'чужой механик не может списывать материалы');

  const addMat = await mech1.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: qty });
  assert.equal(addMat.status, 201);
  o = addMat.data.order;
  let item = o.materials.find((x) => x.material_id === mat.id);
  assert.equal(item.quantity, qty);
  assert.equal(o.totals.materials_total, round2(mat.price * qty));
  assertClose(await stockOf(mat.id), s0 - qty, 'остаток после списания');

  // журнал движений склада
  const mv = (await manager.get(`/materials/movements?material_id=${mat.id}`)).data.movements;
  assert.equal(mv[0].type, 'writeoff');
  assertClose(mv[0].delta, -qty);
  assert.equal(mv[0].order_id, orderId);

  // нельзя списать больше, чем есть на складе
  const tooMany = await mech1.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: s0 + 1000 });
  assert.equal(tooMany.status, 409);
  assert.match(tooMany.data.error, /Недостаточно материала/);
  assertClose(await stockOf(mat.id), s0 - qty, 'остаток не должен измениться после ошибки');

  // увеличиваем количество → списывается разница
  const inc = await mech1.patch(`/orders/${orderId}/materials/${item.id}`, { quantity: qty + 1 });
  assert.equal(inc.status, 200);
  assertClose(await stockOf(mat.id), s0 - qty - 1, 'остаток после увеличения количества');

  // удаляем материал → возвращается весь объём
  const delMat = await mech1.del(`/orders/${orderId}/materials/${item.id}`);
  assert.equal(delMat.status, 200);
  assert.equal(delMat.data.order.materials.length, 0);
  assertClose(await stockOf(mat.id), s0, 'остаток после возврата');

  // снова добавляем материал для дальнейших расчётов
  const addAgain = await mech1.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: qty });
  assert.equal(addAgain.status, 201);
  o = addAgain.data.order;
  item = o.materials.find((x) => x.material_id === mat.id);
  assertClose(await stockOf(mat.id), s0 - qty);

  // ─── бонусы ───
  const subtotal1 = o.totals.subtotal; // 1000 + услуга + материал
  const maxBonus1 = Math.floor((subtotal1 * 30) / 100);
  assert.ok(balance0 >= maxBonus1, `баланса ${balance0} должно хватать на максимум ${maxBonus1}`);

  const overLimit = await manager.put(`/orders/${orderId}/bonus`, { bonus_redeemed: maxBonus1 + 1 });
  assert.equal(overLimit.status, 400);
  assert.match(overLimit.data.error, /не более/);

  const setBonus = await manager.put(`/orders/${orderId}/bonus`, { bonus_redeemed: maxBonus1 });
  assert.equal(setBonus.status, 200);
  o = setBonus.data.order;
  assert.equal(o.totals.bonus_redeemed, maxBonus1);
  assert.equal(o.totals.total, round2(subtotal1 - maxBonus1));
  assert.equal(o.client.bonus_balance, balance0 - maxBonus1);
  assert.equal((await owner.get(`/clients/${volkovCard.id}`)).data.client.bonus_balance, balance0 - maxBonus1);

  // если убрать работу, сумма уменьшится и списанные бонусы перестанут укладываться в лимит → 409
  const customWork = o.works.find((w) => w.name === 'Тестовая работа');
  assert.ok(customWork);
  const removeConflict = await manager.del(`/orders/${orderId}/works/${customWork.id}`);
  assert.equal(removeConflict.status, 409);
  assert.match(removeConflict.data.error, /уменьшите списание бонусов/);

  // уменьшаем бонусы до нового лимита — разница возвращается на счёт
  const subtotalAfterRemove = round2(subtotal1 - 1000);
  const maxBonus2 = Math.floor((subtotalAfterRemove * 30) / 100);
  const reduceBonus = await manager.put(`/orders/${orderId}/bonus`, { bonus_redeemed: maxBonus2 });
  assert.equal(reduceBonus.status, 200);
  assert.equal(reduceBonus.data.order.client.bonus_balance, balance0 - maxBonus2);

  // теперь работу можно удалить
  const removed = await manager.del(`/orders/${orderId}/works/${customWork.id}`);
  assert.equal(removed.status, 200);
  o = removed.data.order;
  assert.equal(o.works.length, 1);
  assert.equal(o.totals.works_total, round2(svc.price));
  assert.equal(o.totals.subtotal, subtotalAfterRemove);
  assert.equal(o.totals.bonus_redeemed, maxBonus2);
  const total2 = round2(subtotalAfterRemove - maxBonus2);
  assert.equal(o.totals.total, total2);

  // ─── «готов к выдаче»: уведомление в кабинете, без SMS ───
  const smsBefore = (await manager.get('/sms')).data.items.length;
  const ready = await mech1.post(`/orders/${orderId}/status`, { status: 'ready' });
  assert.equal(ready.status, 200);
  assert.equal(ready.data.order.status, 'ready');
  assert.ok(ready.data.order.ready_at);
  assert.ok(!ready.data.order.permissions.transitions.some((t) => t.status === 'completed'), 'механик не завершает заказ');

  assert.equal((await manager.get('/sms')).data.items.length, smsBefore, 'зарегистрированному клиенту SMS не отправляется');

  const notifsReady = (await clientVolkov.get('/notifications')).data;
  const readyNotif = notifsReady.items.find((n) => n.order_id === orderId && /готов/i.test(n.title));
  assert.ok(readyNotif, 'клиент должен получить уведомление о готовности в кабинете');
  assert.ok(notifsReady.unread >= 1);

  // механик не может завершить заказ (это право только менеджера/владельца)
  assert.equal((await mech1.post(`/orders/${orderId}/status`, { status: 'completed' })).status, 403);

  // ─── «выдан»: закрытие заказа и начисление бонусов ───
  const doneRes = await manager.post(`/orders/${orderId}/status`, { status: 'completed' });
  assert.equal(doneRes.status, 200);
  o = doneRes.data.order;
  assert.equal(o.status, 'completed');
  assert.ok(o.completed_at);
  assert.equal(o.permissions.transitions.length, 0);

  const accrual = Math.round((total2 * 5) / 100); // ставка по умолчанию — 5%
  const bonusAccount = (await clientVolkov.get('/bonus/transactions')).data;
  assert.equal(bonusAccount.balance, balance0 - maxBonus2 + accrual);
  assert.equal(bonusAccount.transactions[0].reason, 'accrual');
  assert.equal(bonusAccount.transactions[0].amount, accrual);
  assert.equal(bonusAccount.transactions[0].order_id, orderId);

  const notifsDone = (await clientVolkov.get('/notifications')).data.items;
  const doneNotif = notifsDone.find((n) => n.order_id === orderId && /выдан/i.test(n.title));
  assert.ok(doneNotif);
  assert.match(doneNotif.body, new RegExp(`Начислено ${accrual}`));

  // закрытый заказ редактировать нельзя
  assert.equal((await manager.post(`/orders/${orderId}/works`, { name: 'Поздняя работа', price: 100 })).status, 400);
  assert.equal((await manager.post(`/orders/${orderId}/status`, { status: 'in_progress' })).status, 409);
  assert.equal((await manager.patch(`/orders/${orderId}`, { description: 'Правка' })).status, 400);

  // ─── список клиента: фильтр «только активные» не показывает выданный заказ ───
  const active = (await clientVolkov.get('/orders?active=1')).data.orders;
  assert.ok(!active.some((x) => x.id === orderId), 'выданный заказ не должен попадать в активные');
  assert.ok(active.every((x) => ['accepted', 'in_progress', 'waiting_parts', 'ready'].includes(x.status)));
  const all = (await clientVolkov.get('/orders')).data.orders;
  assert.ok(all.some((x) => x.id === orderId));

  // ─── аналитика владельца ───
  const mk = monthKeyLocal();
  const summary = (await owner.get(`/analytics/summary?month=${mk}`)).data;
  assert.ok(summary.revenue >= total2);
  assert.ok(summary.orders_count >= 1);
  assert.equal(typeof summary.avg_check, 'number');
  const byMech1 = summary.by_mechanic.find((m) => m.mechanic_id === m1.id);
  assert.ok(byMech1.orders_count >= 1);
  assert.ok(byMech1.revenue >= total2);
  assert.ok(summary.by_mechanic.some((m) => m.mechanic_id === m2.id), 'в таблице показываются все механики');
  // Топ-5 услуг и материалов: списки отсортированы по выручке. В топ попадают только
  // пять позиций, поэтому наш заказ проверяем, если его услуга/материал оказались в списке
  assert.ok(Array.isArray(summary.top_services) && summary.top_services.length <= 5);
  for (let i = 1; i < summary.top_services.length; i++) {
    assert.ok(summary.top_services[i - 1].revenue >= summary.top_services[i].revenue, 'топ услуг отсортирован по убыванию выручки');
  }
  const svcTop = summary.top_services.find((t) => t.name === svc.name);
  if (svcTop) {
    assert.ok(svcTop.count >= 1);
    assert.ok(svcTop.revenue >= svc.price);
  }
  assert.ok(Array.isArray(summary.top_materials) && summary.top_materials.length <= 5);
  const matTop = summary.top_materials.find((t) => t.name === mat.name);
  if (matTop) {
    assert.ok(matTop.quantity >= qty);
    assert.ok(matTop.revenue >= mat.price * qty - 0.001);
  }
  // Сумма выручки по механикам (включая «Без механика») совпадает с общей выручкой периода
  const mechRevenue = round2(summary.by_mechanic.reduce((sum, m) => sum + m.revenue, 0));
  assertClose(mechRevenue, summary.revenue, 'выручка по механикам = общей выручке');
  assertClose(round2(summary.works_revenue + summary.materials_revenue - summary.bonus_redeemed), summary.revenue, 'выручка = работы + материалы − бонусы');

  const monthly = (await owner.get('/analytics/monthly?months=6')).data.months;
  assert.equal(monthly.length, 6);
  assert.equal(monthly.at(-1).month, mk);
  assert.ok(monthly.at(-1).revenue >= total2);

  // произвольный период (сегодня) и ошибки валидации периода
  const today = todayLocal();
  const range = (await owner.get(`/analytics/summary?from=${today}&to=${today}`)).data;
  assert.ok(range.revenue >= total2);
  assert.equal(range.period.month, null);
  assert.equal((await owner.get(`/analytics/summary?from=${today}&to=2020-01-01`)).status, 400);
  assert.equal((await owner.get(`/analytics/summary?from=${today}`)).status, 400);
  assert.equal((await owner.get('/analytics/summary?month=2026-13')).status, 400);
});

// ════════════════════════════════════════════════════════════════════════════
//  5. Незарегистрированный клиент: SMS, отмена и возврат материалов, чат
// ════════════════════════════════════════════════════════════════════════════

test('Незарегистрированный клиент: SMS о готовности, отмена с возвратом, SMS из чата', async () => {
  const card = (await owner.get(`/clients?search=${encodeURIComponent('Морозова')}`)).data.clients[0];
  assert.equal(card.registered, false);
  const clientCard = (await owner.get(`/clients/${card.id}`)).data.client;
  const car = clientCard.cars[0];

  const mechanics = (await owner.get('/staff?role=mechanic')).data.staff;
  const m2 = mechanics.find((m) => m.login === 'mech2');

  const materials = (await manager.get('/materials')).data.materials;
  const mat = materials.find((m) => m.name.includes('Масло моторное')) || materials.find((m) => m.stock >= 10) || materials[0];
  const stockOf = async (id) => (await manager.get('/materials')).data.materials.find((m) => m.id === id).stock;
  const s0 = await stockOf(mat.id);

  // ─── создание заказа ───
  const orderRes = await manager.post('/orders', {
    client_id: card.id,
    car_id: car.id,
    description: 'Тест: незарегистрированный клиент',
    mechanic_id: m2.id,
    items: [{ name: 'Работа', price: 500, quantity: 1 }],
  });
  assert.equal(orderRes.status, 201);
  const orderId = orderRes.data.order.id;

  // бонусы незарегистрированному клиенту недоступны
  const bonusTry = await manager.put(`/orders/${orderId}/bonus`, { bonus_redeemed: 10 });
  assert.equal(bonusTry.status, 400);
  assert.match(bonusTry.data.error, /не зарегистрирован/);

  // в работу → списание материала → готов
  assert.equal((await mech2.post(`/orders/${orderId}/status`, { status: 'in_progress' })).status, 200);
  const addMat = await mech2.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: 1 });
  assert.equal(addMat.status, 201);
  const item = addMat.data.order.materials[0];
  assertClose(await stockOf(mat.id), s0 - 1);

  const smsBefore = (await manager.get('/sms')).data.items.length;
  const ready = await mech2.post(`/orders/${orderId}/status`, { status: 'ready' });
  assert.equal(ready.status, 200);

  // SMS ушло клиенту
  const smsAfter = (await manager.get('/sms')).data.items;
  assert.equal(smsAfter.length, smsBefore + 1, 'незарегистрированному клиенту отправляется SMS');
  const sms = smsAfter[0];
  assert.equal(sms.order_id, orderId);
  assert.equal(sms.phone, clientCard.phone);
  assert.ok(sms.message.includes(orderRes.data.order.number), 'в SMS указан номер заказ-наряда');
  assert.match(sms.message, /готов/i);

  // механик не может завершить заказ
  assert.equal((await mech2.post(`/orders/${orderId}/status`, { status: 'completed' })).status, 403);

  // ─── отмена: материалы возвращаются на склад ───
  const cancel = await manager.post(`/orders/${orderId}/status`, { status: 'cancelled', comment: 'Клиент передумал' });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.data.order.status, 'cancelled');
  assert.ok(cancel.data.order.cancelled_at);
  assertClose(await stockOf(mat.id), s0, 'после отмены остаток восстановлен');
  const mv = (await manager.get(`/materials/movements?material_id=${mat.id}`)).data.movements;
  assert.equal(mv[0].type, 'return');
  assertClose(mv[0].delta, 1);
  assert.equal(mv[0].order_id, orderId);
  assert.equal(cancel.data.order.materials.length, 0);

  // отменённый заказ нельзя менять
  assert.equal((await mech2.post(`/orders/${orderId}/materials`, { material_id: mat.id, quantity: 1 })).status, 400);
  assert.equal((await manager.post(`/orders/${orderId}/status`, { status: 'in_progress' })).status, 409);

  // ─── чат: сообщение сотрудника без аккаунта уходит SMS ───
  const order2 = (await manager.post('/orders', {
    client_id: card.id,
    car_id: car.id,
    description: 'Уточнение по запчастям',
    mechanic_id: m2.id,
    items: [{ name: 'Работа', price: 300, quantity: 1 }],
  })).data.order;

  // чужой механик и чужой клиент не имеют доступа к чату и заказу
  assert.equal((await mech1.post(`/orders/${order2.id}/messages`, { text: 'Чужое сообщение' })).status, 403);
  assert.equal((await mech1.get(`/orders/${order2.id}/messages`)).status, 403);
  assert.equal((await clientVolkov.post(`/orders/${order2.id}/messages`, { text: 'Чужое сообщение' })).status, 403);
  assert.equal((await clientVolkov.get(`/orders/${order2.id}`)).status, 403);

  const smsBeforeChat = (await manager.get('/sms')).data.items.length;
  const msgText = 'Уточните, пожалуйста, нужны ли новые крепления';
  const msgRes = await manager.post(`/orders/${order2.id}/messages`, { text: msgText });
  assert.equal(msgRes.status, 201);
  assert.equal(msgRes.data.message.sender_role, 'manager');
  assert.equal(msgRes.data.message.text, msgText);

  const smsChat = (await manager.get('/sms')).data.items;
  assert.equal(smsChat.length, smsBeforeChat + 1);
  assert.equal(smsChat[0].order_id, order2.id);
  assert.ok(smsChat[0].message.includes(msgText));
  assert.ok(smsChat[0].message.includes(order2.number));

  // сообщение механика тоже уходит SMS, а в чате заказа сохраняется
  const mechMsg = await mech2.post(`/orders/${order2.id}/messages`, { text: 'Крепления в наличии' });
  assert.equal(mechMsg.status, 201);
  assert.equal((await manager.get('/sms')).data.items.length, smsBeforeChat + 2);
  const thread = (await mech2.get(`/orders/${order2.id}/messages`)).data.messages;
  assert.equal(thread.length, 2);
  assert.deepEqual(thread.map((m) => m.text), [msgText, 'Крепления в наличии']);

  // пустое сообщение не принимается
  assert.equal((await manager.post(`/orders/${order2.id}/messages`, { text: '   ' })).status, 400);
});

// ════════════════════════════════════════════════════════════════════════════
//  6. Настройки: процент начисления и дублирование SMS зарегистрированным
// ════════════════════════════════════════════════════════════════════════════

test('Настройки: изменённый процент начисления и SMS зарегистрированным клиентам', async () => {
  const card = (await owner.get(`/clients?search=${encodeURIComponent('Соколова')}`)).data.clients[0];
  const clientCard = (await owner.get(`/clients/${card.id}`)).data.client;
  const car = clientCard.cars[0];
  const balance0 = clientCard.bonus_balance;

  const mechanics = (await owner.get('/staff?role=mechanic')).data.staff;
  const m3 = mechanics.find((m) => m.login === 'mech3');

  // владелец меняет настройки: начисление 10% и дублирование SMS
  const upd = await owner.put('/settings', { bonus_accrual_percent: 10, sms_registered_clients: true });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.settings.bonus_accrual_percent, 10);
  assert.equal(upd.data.settings.sms_registered_clients, true);
  assert.equal((await manager.get('/settings')).data.settings.bonus_accrual_percent, 10);

  // некорректные значения отклоняются
  assert.equal((await owner.put('/settings', { bonus_accrual_percent: 150 })).status, 400);
  assert.equal((await owner.put('/settings', { bonus_max_redeem_percent: 30.5 })).status, 400);

  try {
    const order = (await manager.post('/orders', {
      client_id: card.id,
      car_id: car.id,
      description: 'Тест настроек бонусов',
      mechanic_id: m3.id,
      items: [{ name: 'Работа', price: 1000, quantity: 1 }],
    })).data.order;

    assert.equal((await mech3.post(`/orders/${order.id}/status`, { status: 'in_progress' })).status, 200);

    const smsBefore = (await manager.get('/sms')).data.items.length;
    assert.equal((await mech3.post(`/orders/${order.id}/status`, { status: 'ready' })).status, 200);

    // SMS ушло, хотя клиент зарегистрирован (включена настройка)
    const smsItems = (await manager.get('/sms')).data.items;
    assert.equal(smsItems.length, smsBefore + 1);
    assert.equal(smsItems[0].order_id, order.id);
    assert.equal(smsItems[0].phone, clientCard.phone);

    // и уведомление в кабинете тоже есть
    const notifs = (await clientSokolova.get('/notifications')).data.items;
    assert.ok(notifs.some((n) => n.order_id === order.id && /готов/i.test(n.title)));

    // завершение: бонусы начисляются по новому проценту — 10% от 1000 = 100
    const done = await manager.post(`/orders/${order.id}/status`, { status: 'completed' });
    assert.equal(done.status, 200);
    const after = (await owner.get(`/clients/${card.id}`)).data.client.bonus_balance;
    assert.equal(after, balance0 + 100);

    const acc = (await clientSokolova.get('/bonus/transactions')).data;
    assert.equal(acc.transactions[0].reason, 'accrual');
    assert.equal(acc.transactions[0].amount, 100);
  } finally {
    // возвращаем настройки по умолчанию, чтобы не влиять на другие тесты
    const reset = await owner.put('/settings', { bonus_accrual_percent: 5, sms_registered_clients: false });
    assert.equal(reset.status, 200);
    assert.equal(reset.data.settings.bonus_accrual_percent, 5);
    assert.equal(reset.data.settings.sms_registered_clients, false);
  }
});

// ════════════════════════════════════════════════════════════════════════════
//  7. Сотрудники и валидация запросов
// ════════════════════════════════════════════════════════════════════════════

test('Сотрудники: создание владельцем, отключение и завершение сессий', async () => {
  const created = await owner.post('/staff', {
    role: 'mechanic', login: 'mech_test', full_name: 'Тест Механиков', password: 'test123',
  });
  assert.equal(created.status, 201);
  const staffId = created.data.staff.id;
  assert.equal(created.data.staff.role, 'mechanic');
  assert.equal(created.data.staff.is_active, true);
  assert.equal(created.data.staff.password_hash, undefined);

  // повторный логин невозможен
  assert.equal((await owner.post('/staff', {
    role: 'mechanic', login: 'mech_test', full_name: 'Другой', password: 'test123',
  })).status, 409);

  const newStaff = await loginClient('mech_test', 'test123');
  assert.equal((await newStaff.get('/auth/me')).data.user.role, 'mechanic');

  // владелец не может отключить сам себя
  const ownerUser = (await owner.get('/auth/me')).data.user;
  assert.equal((await owner.patch(`/staff/${ownerUser.id}`, { is_active: false })).status, 400);

  // отключение сотрудника завершает его сессии
  const off = await owner.patch(`/staff/${staffId}`, { is_active: false });
  assert.equal(off.status, 200);
  assert.equal(off.data.staff.is_active, false);
  assert.equal((await newStaff.get('/auth/me')).status, 401);

  const retry = createClient();
  const blocked = await retry.post('/auth/login', { login: 'mech_test', password: 'test123' });
  assert.equal(blocked.status, 403);
  assert.match(blocked.data.error, /отключена/);

  // смена пароля и повторный вход
  assert.equal((await owner.patch(`/staff/${staffId}`, { is_active: true, password: 'newpass123' })).status, 200);
  const again = createClient();
  assert.equal((await again.post('/auth/login', { login: 'mech_test', password: 'test123' })).status, 401);
  assert.equal((await again.post('/auth/login', { login: 'mech_test', password: 'newpass123' })).status, 200);
});

test('Валидация запросов и обработка ошибок API', async () => {
  const volkov = (await owner.get(`/clients?search=${encodeURIComponent('Волков')}`)).data.clients[0];
  const sokolova = (await owner.get(`/clients?search=${encodeURIComponent('Соколова')}`)).data.clients[0];
  const volkovCard = (await owner.get(`/clients/${volkov.id}`)).data.client;
  const sokolovaCard = (await owner.get(`/clients/${sokolova.id}`)).data.client;

  // без работ и без описания заказ не создаётся
  const empty = await manager.post('/orders', { client_id: volkov.id, car_id: volkovCard.cars[0].id, description: '   ' });
  assert.equal(empty.status, 400);

  // автомобиль принадлежит другому клиенту
  const wrongCar = await manager.post('/orders', {
    client_id: volkov.id, car_id: sokolovaCard.cars[0].id, description: 'Чужой автомобиль', items: [{ name: 'Работа', price: 100 }],
  });
  assert.equal(wrongCar.status, 400);
  assert.match(wrongCar.data.error, /другому клиенту/);

  // несуществующий заказ, услуга, материал
  assert.equal((await manager.get('/orders/999999')).status, 404);
  assert.equal((await manager.post('/orders', {
    client_id: volkov.id, car_id: volkovCard.cars[0].id, items: [{ service_id: 999999, quantity: 1 }],
  })).status, 404);

  // дубликат клиента по телефону
  const dupClient = await manager.post('/clients', { full_name: 'Дубль Волков', phone: '+7 900 111-22-33' });
  assert.equal(dupClient.status, 409);

  // неизвестный метод API — JSON 404, некорректный JSON — 400
  const unknown = await manager.get('/no-such-endpoint');
  assert.equal(unknown.status, 404);
  assert.ok(unknown.data.error);
  const badJson = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{не json',
  });
  assert.equal(badJson.status, 400);
  assert.ok((await badJson.json()).error);

  // проверка работоспособности
  const health = await fetch(`${base}/health`).then((r) => r.json());
  assert.equal(health.ok, true);
});

// ════════════════════════════════════════════════════════════════════════════
//  8. SSE: события приходят в реальном времени
// ════════════════════════════════════════════════════════════════════════════

test('SSE: механик получает order_created, notification, order_updated и chat_message', async () => {
  const controller = new AbortController();
  let buffer = '';
  const decoder = new TextDecoder();

  const sseRes = await fetch(`${base}/events`, { headers: { Cookie: mech1.cookie }, signal: controller.signal });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
  const reader = sseRes.body.getReader();
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
      }
    } catch {
      /* соединение закрыто — это нормально */
    }
  })();

  async function waitFor(substr, timeoutMs = 3000) {
    const started = Date.now();
    while (!buffer.includes(substr)) {
      if (Date.now() - started > timeoutMs) {
        throw new Error(`SSE: не дождались «${substr}». Получено: ${buffer.slice(0, 500)}`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  try {
    await waitFor('event: connected');

    const volkov = (await owner.get(`/clients?search=${encodeURIComponent('Волков')}`)).data.clients[0];
    const card = (await owner.get(`/clients/${volkov.id}`)).data.client;
    const mechanics = (await owner.get('/staff?role=mechanic')).data.staff;
    const m1 = mechanics.find((m) => m.login === 'mech1');

    // менеджер создаёт заказ и назначает механика mech1
    const created = await manager.post('/orders', {
      client_id: volkov.id, car_id: card.cars[0].id, description: 'SSE-проверка', mechanic_id: m1.id,
      items: [{ name: 'Работа', price: 100, quantity: 1 }],
    });
    assert.equal(created.status, 201);
    const orderId = created.data.order.id;

    await waitFor('event: order_created');
    await waitFor('event: notification');
    assert.ok(buffer.includes(`"orderId":${orderId}`));

    // смена статуса
    assert.equal((await manager.post(`/orders/${orderId}/status`, { status: 'in_progress' })).status, 200);
    await waitFor('event: order_updated');
    assert.ok(buffer.includes('"status":"in_progress"'));

    // сообщение в чат
    assert.equal((await manager.post(`/orders/${orderId}/messages`, { text: 'SSE-сообщение' })).status, 201);
    await waitFor('event: chat_message');
    assert.ok(buffer.includes('SSE-сообщение'));
  } finally {
    controller.abort();
    await pump.catch(() => {});
  }
});
