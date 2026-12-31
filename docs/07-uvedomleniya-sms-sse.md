# Этап 7. Уведомления, SMS и реальное время (SSE)

## 7.1. Что сделано

- Уведомления в личном кабинете (`notifications`): создание, список, счётчик непрочитанных, отметка «прочитано».
- SMS-шлюз в режиме имитации: сообщения сохраняются в `sms_log`, печатаются в консоль и доступны в разделе «SMS-журнал».
- Правила уведомления клиента о готовности: **зарегистрированный — в кабинет, незарегистрированный — SMS** (плюс необязательная настройка SMS и для зарегистрированных).
- SSE-хаб (`server/lib/events.js`) и поток `/api/events`: браузер мгновенно получает события о новых заказах, смене статусов, сообщениях чата, уведомлениях и складе.

## 7.2. Файлы

| Файл | Назначение |
|------|-----------|
| `server/lib/events.js` | SSE-хаб: подключения, `sendToUser`, `sendToUsers`, `broadcastRoles`, `orderAudienceIds`. |
| `server/routes/events.routes.js` | `GET /api/events` — открытие SSE-потока. |
| `server/services/notifications.js` | Уведомления в кабинете, `sendSms`, правила `notifyOrderReady`, `notifyClientOrderStatus`, `notifyClientOrderCompleted`, `notifyMechanicAssigned`, `notifyClientChatSms`. |
| `server/routes/notifications.routes.js` | `/api/notifications/*`. |
| `server/routes/sms.routes.js` | `GET /api/sms` — журнал SMS. |

## 7.3. Кому и какое уведомление уходит

| Событие | Зарегистрированный клиент | Незарегистрированный клиент | Механик |
|---------|--------------------------|-----------------------------|---------|
| Заказ создан | Уведомление «Заказ-наряд принят» | — | Если назначен — «Вам назначен заказ-наряд …» |
| Статус `in_progress` | «Заказ-наряд … в работе» | — | — |
| Статус `waiting_parts` | «Ожидание запчастей» + комментарий | — | — |
| **Статус `ready`** | **«Ваш автомобиль готов!»** в кабинете | **SMS** «…готов к выдаче! Заказ-наряд … Ждём вас.» | — |
| Статус `completed` | «Заказ выдан» + «Начислено N бонусов» | — | — |
| Статус `cancelled` | «Заказ-наряд отменён» + комментарий | — | — |
| Назначен новый механик | — | — | «Вам назначен заказ-наряд …» |
| Сообщение в чате от сотрудника | — (увидит в чате) | **SMS** с текстом сообщения | — |

Важная настройка: `sms_registered_clients` (по умолчанию выключена). Если владелец её включит, зарегистрированный клиент при готовности получит и уведомление в кабинете, **и** SMS.

## 7.4. Функция `notifyOrderReady`

```js
export function notifyOrderReady({ order, client, car }) {
  const settings = getSettings();
  const label = `${car.brand} ${car.model}${car.plate ? ` (${car.plate})` : ''}`;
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
```

Вызывается из `changeStatus` при переходе в `ready` (после успешного коммита транзакции).

## 7.5. SMS-шлюз и как подключить реальный провайдер

Сейчас `sendSms` — имитация:

```js
export function sendSms({ phone, message, orderId = null }) {
  const res = db.prepare("INSERT INTO sms_log (phone, message, order_id, provider, status, created_at) VALUES (?, ?, ?, 'simulated', 'sent', ?)")
    .run(phone, message, orderId, nowIso());
  const sms = db.prepare('SELECT * FROM sms_log WHERE id = ?').get(Number(res.lastInsertRowid));
  console.log(`[SMS → ${phone}] ${message}`);
  broadcastRoles(['owner', 'manager'], 'sms_sent', { sms });
  return sms;
}
```

Все остальные модули вызывают только `sendSms`, поэтому для подключения реального шлюза достаточно заменить тело функции на HTTP-запрос к API провайдера (SMS.ru, SMSC, Twilio) и сохранять фактический статус доставки в `sms_log`. Например:

```js
const response = await fetch('https://sms.ru/sms/send?api_id=...&to=' + phone + '&msg=' + encodeURIComponent(message) + '&json=1');
```

Интерфейс и правила уведомлений при этом не меняются. Журнал SMS доступен владельцу и менеджеру в разделе «SMS-журнал» (`GET /api/sms`).

## 7.6. Уведомления в кабинете

- `createNotification(userId, { title, body, orderId })` — вставляет строку в `notifications` и сразу отправляет SSE-событие `notification` этому пользователю: `{ notification, unread }`. Счётчик на «колокольчике» обновляется без перезагрузки.
- `GET /api/notifications` → `{ items, unread }` (последние 50, новые сверху).
- `POST /api/notifications/:id/read` — отметить одно прочитанным (только своё).
- `POST /api/notifications/read-all` — отметить все прочитанными.

## 7.7. SSE: как это работает

**Server-Sent Events** — механизм, при котором браузер держит одно HTTP-соединение открытым, а сервер пишет в него текстовые события. В отличие от WebSocket, поток односторонний (сервер → браузер), зато не нужен отдельный протокол и библиотека: в браузере достаточно `new EventSource('/api/events')`.

### Подключение

```js
router.get('/', requireAuth, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.flushHeaders();
  res.write('retry: 3000\n\n'); // переподключение через 3 с при обрыве
  const connection = addClient(res, req.user);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000); // «сердцебиение»
  req.on('close', () => { clearInterval(ping); removeClient(connection); });
});
```

### Формат события

```
event: order_updated
data: {"orderId":18,"number":"ЗН-2026-0018","status":"ready"}

```

### События

| Событие | Кому | Данные | Когда |
|---------|------|--------|-------|
| `connected` | текущему соединению | `{ userId, role }` | При подключении |
| `order_created` | владельцы, менеджеры, назначенный механик | `{ orderId, number }` | Создан заказ |
| `order_updated` | все участники заказа (владельцы, менеджер, механик, клиент) | `{ orderId, number, status }` | Смена статуса, состава, механика, бонусов |
| `chat_message` | участники заказа | `{ orderId, message }` | Новое сообщение в чате |
| `notification` | адресат уведомления | `{ notification, unread }` | Создано уведомление в кабинете |
| `stock_updated` | все сотрудники | `{}` | Изменён остаток склада |
| `sms_sent` | владельцы, менеджеры | `{ sms }` | Отправлено SMS |

### Адресация в хабе

```js
function write(connection, event, data) {
  connection.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
export function sendToUser(userId, event, data) { /* все вкладки пользователя */ }
export function sendToUsers(userIds, event, data) { /* группе, дубли исключаются Set */ }
export function broadcastRoles(roles, event, data) { /* всем с ролью, например владельцам и менеджерам */ }
```

`orderAudienceIds(order)` собирает получателей события по заказу: все владельцы + менеджер заказа + назначенный механик + зарегистрированный клиент. Клиент, не участвующий в заказе, событий о нём не получает.

### Что делает фронтенд

`public/js/app.js` открывает `EventSource('/api/events')` после входа. При событии вызывается обработчик текущего экрана, и он точечно перезагружает данные: список заказов, карточка заказа, чат, счётчик уведомлений. Если соединение оборвалось, браузер сам переподключается (через 3 секунды), а при переподключении экран можно обновить вручную или по следующему событию.

## 7.8. Как объяснить преподавателю

> «Уведомления делятся на два канала. Зарегистрированному клиенту создаётся запись в notifications и отправляется SSE-событие — колокольчик обновляется сразу. Незарегистрированному отправляется SMS через функцию sendSms; сейчас это имитация с записью в журнал sms_log, но замена тела sendSms на запрос к SMS.ru подключит реальный шлюз без изменения остального кода. SSE — это открытое HTTP-соединение, в которое сервер пишет события в формате event/data; хаб хранит подключения и рассылает события по ролям или конкретным пользователям. Права соблюдаются: события по заказу получают только его участники».
