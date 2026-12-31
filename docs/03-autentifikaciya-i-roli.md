# Этап 3. Аутентификация, сессии и роли

## 3.1. Что сделано

- Пароли хранятся только в виде хеша **scrypt** со случайной солью (`server/lib/security.js`).
- Вход по логину/паролю, регистрация клиента, выход, получение текущего пользователя (`/api/auth/*`).
- Сессии: случайный токен в `httpOnly`-cookie + запись в таблице `sessions` со сроком жизни 7 дней.
- Middleware авторизации: `authenticate` (подставляет `req.user`), `requireAuth` (401), `requireRole(...)` (403).
- Создан каркас Express-приложения `server/index.js`: JSON-парсер, API, статика, SPA-fallback, единый обработчик ошибок.

## 3.2. Файлы этапа

| Файл | Назначение |
|------|-----------|
| `server/lib/http.js` | Класс `ApiError`, функции проверки полей `text`, `num`, `idParam`, `flag`, округление денег и количеств. |
| `server/lib/security.js` | `hashPassword`, `verifyPassword`, `normalizePhone`, `normalizeLogin`, `generateToken`. |
| `server/lib/auth.js` | `parseCookies`, `authenticate`, `requireAuth`, `requireRole`, `isStaff`. |
| `server/services/settings.js` | Чтение/запись настроек (`getSettings`, `updateSettings`). |
| `server/services/auth.js` | `publicUser`, `login`, `registerClient`, `logout`. |
| `server/routes/auth.routes.js` | Эндпоинты `/login`, `/register`, `/logout`, `/me`. |
| `server/index.js` | Точка входа: Express, подключение маршрутов, обработка ошибок, запуск. |

## 3.3. Как хранятся пароли

```js
const salt = randomBytes(16).toString('hex');
const hash = scryptSync(password, salt, 64).toString('hex');
return `scrypt$${salt}$${hash}`;
```

- **scrypt** — криптостойкая функция вывода ключа из пароля (встроена в `node:crypto`), специально медленная, чтобы перебор был дорогим.
- У каждого пароля своя случайная соль — одинаковые пароли дают разные хеши.
- При проверке вычисляется хеш от введённого пароля с той же солью и сравнивается с сохранённым через `timingSafeEqual` (защита от атак по времени).
- Сам пароль нигде не сохраняется и не логируется.

## 3.4. Как устроены сессии

1. При успешном входе/регистрации сервер создаёт токен: `randomBytes(48).toString('hex')`.
2. Токен записывается в таблицу `sessions` вместе с `user_id` и `expires_at` (сейчас + 7 дней).
3. Браузеру отправляется cookie `sto_session=<токен>` с флагами `HttpOnly`, `SameSite=Lax`, `Path=/`.
   - `HttpOnly` — JavaScript на странице не может прочитать cookie (защита от XSS-кражи токена).
   - `SameSite=Lax` — cookie не уходит в запросах с чужих сайтов (защита от CSRF).
4. При каждом запросе `authenticate` читает cookie, ищет токен в `sessions` и проверяет `expires_at > сейчас` и `is_active = 1`. Если всё хорошо — заполняет `req.user`.
5. Выход удаляет строку из `sessions` и очищает cookie. Сессию можно отозвать в любой момент (просто удалив строку).

> Альтернатива — JWT — не используется, потому что отозвать JWT без чёрного списка нельзя, а сессии в БД проще и понятнее.

## 3.5. Эндпоинты

| Метод | Путь | Доступ | Описание |
|-------|------|--------|----------|
| POST | `/api/auth/login` | все | Вход: `{ login, password }`. Для клиентов логин — телефон в любом формате (`+7 900 111-22-33` → `79001112233`). |
| POST | `/api/auth/register` | все | Регистрация клиента: `{ full_name, phone, password }`. Создаёт `users` (role=client) и карточку в `clients`; если карточка с таким телефоном уже есть — привязывает аккаунт к ней. Сразу выполняет вход. |
| POST | `/api/auth/logout` | все | Удаляет сессию и cookie. |
| GET | `/api/auth/me` | авторизованные | Текущий пользователь, настройки, счётчик непрочитанных уведомлений. Для клиента — `client_id` и `bonus_balance`. |

Пример ответа `GET /api/auth/me` для клиента:

```json
{
  "user": {
    "id": 6, "role": "client", "login": "79001112233",
    "full_name": "Дмитрий Волков", "client_id": 1,
    "bonus_balance": 1594, "unread_notifications": 1
  },
  "settings": {
    "company_name": "Мастер Авто",
    "bonus_accrual_percent": 5,
    "bonus_max_redeem_percent": 30,
    "sms_registered_clients": false
  }
}
```

## 3.6. Разграничение доступа

```js
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new ApiError(401, 'Требуется авторизация'));
    if (!roles.includes(req.user.role)) return next(new ApiError(403, 'Недостаточно прав'));
    next();
  };
}
```

- `requireAuth` — только «пользователь вошёл» (например, `/api/auth/me`, `/api/events`).
- `requireRole('owner', 'manager')` — конкретные роли (например, создание заказа).
- Для «тонких» правил (механик меняет только свои заказы, клиент видит только свои) проверки находятся в сервисах (`server/services/orders.js`) — там, где известен объект заказа.

## 3.7. Регистрация и привязка к существующей карточке

```
Клиент вводит: ФИО, телефон, пароль
        │
        ▼
Нормализация телефона → 79003334455
        │
        ├─ users с таким login уже есть? → 409 «Уже зарегистрирован»
        │
        ├─ clients с таким phone есть, user_id = NULL?
        │        → UPDATE clients SET user_id = новый user  (история сохраняется!)
        │
        └─ иначе → INSERT clients (новый клиент)
```

Это важно для сценария: менеджер принял заказ от Олега Кузнецова по телефону, а через неделю Олег регистрируется на сайте — он сразу видит свой заказ, историю и может общаться с механиком.

## 3.8. Обработка ошибок

Все ошибки бизнес-логики выбрасываются как `ApiError(status, message)` — например, `new ApiError(401, 'Неверный логин или пароль')`. Express 5 сам передаёт их из синхронных и асинхронных обработчиков в единый error-middleware в `server/index.js`, который отвечает JSON `{ "error": "текст" }` с нужным HTTP-кодом. Непредвиденные ошибки логируются и отдают 500 без подробностей (чтобы не раскрывать внутренности).

## 3.9. Как объяснить преподавателю

> «Пароль не хранится — хранится scrypt-хеш со случайной солью. При входе создаётся случайный токен, он пишется в таблицу sessions и в httpOnly-cookie: JavaScript до него не дотянется, а сервер при каждом запросе проверяет токен и срок действия. Middleware authenticate заполняет req.user, requireRole ограничивает доступ по ролям, а более тонкие проверки (свой заказ или чужой) — в сервисах. Регистрация клиента использует телефон как логин и умеет привязываться к уже существующей карточке клиента».
