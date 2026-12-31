-- ============================================================================
-- Схема базы данных CRM для СТО «Мастер Авто» (SQLite)
-- Все даты хранятся строками в формате ISO 8601 (UTC): 2026-12-31T10:00:00.000Z
-- Такой формат корректно сравнивается обычными операторами >=, < и сортируется.
-- ============================================================================

-- Учётные записи всех ролей: владелец, менеджер, механик и зарегистрированный клиент.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  role          TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'mechanic', 'client')),
  login         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name     TEXT NOT NULL,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Активные сессии: случайный токен из cookie указывает на пользователя.
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

-- Карточки клиентов СТО. У зарегистрированного клиента заполнен user_id.
CREATE TABLE IF NOT EXISTS clients (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name  TEXT NOT NULL,
  phone      TEXT NOT NULL UNIQUE,
  user_id    INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Автомобили клиентов.
CREATE TABLE IF NOT EXISTS cars (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  brand      TEXT NOT NULL,
  model      TEXT NOT NULL,
  year       INTEGER,
  plate      TEXT,
  vin        TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Прейскурант услуг (работ).
CREATE TABLE IF NOT EXISTS services (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       REAL NOT NULL CHECK (price >= 0),
  is_active   INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Запчасти и расходные материалы на складе.
CREATE TABLE IF NOT EXISTS materials (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  sku        TEXT UNIQUE,
  name       TEXT NOT NULL,
  unit       TEXT NOT NULL DEFAULT 'шт',
  price      REAL NOT NULL CHECK (price >= 0),
  stock      REAL NOT NULL DEFAULT 0 CHECK (stock >= 0),
  min_stock  REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Заказ-наряды.
-- Статусы: accepted (принят), in_progress (в работе), waiting_parts (ждём запчасти),
--          ready (готов к выдаче), completed (выдан), cancelled (отменён).
CREATE TABLE IF NOT EXISTS orders (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  number          TEXT UNIQUE,
  client_id       INTEGER NOT NULL REFERENCES clients(id),
  car_id          INTEGER NOT NULL REFERENCES cars(id),
  manager_id      INTEGER REFERENCES users(id),
  mechanic_id     INTEGER REFERENCES users(id),
  status          TEXT NOT NULL DEFAULT 'accepted'
                  CHECK (status IN ('accepted', 'in_progress', 'waiting_parts', 'ready', 'completed', 'cancelled')),
  description     TEXT NOT NULL DEFAULT '',
  bonus_redeemed  INTEGER NOT NULL DEFAULT 0 CHECK (bonus_redeemed >= 0),
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ready_at        TEXT,
  completed_at    TEXT,
  cancelled_at    TEXT
);

-- Работы в заказе (снимок названия и цены на момент добавления).
CREATE TABLE IF NOT EXISTS order_services (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  service_id INTEGER REFERENCES services(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  price      REAL NOT NULL CHECK (price >= 0),
  quantity   INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Материалы, списанные в заказ (снимок названия, единицы и цены).
CREATE TABLE IF NOT EXISTS order_materials (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  name        TEXT NOT NULL,
  unit        TEXT NOT NULL,
  price       REAL NOT NULL CHECK (price >= 0),
  quantity    REAL NOT NULL CHECK (quantity > 0),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Движения по складу: delta > 0 — приход/возврат, delta < 0 — списание.
CREATE TABLE IF NOT EXISTS stock_movements (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('income', 'writeoff', 'return')),
  delta       REAL NOT NULL,
  order_id    INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- История смены статусов заказа.
CREATE TABLE IF NOT EXISTS order_status_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  comment     TEXT NOT NULL DEFAULT '',
  changed_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Сообщения чата по заказу.
CREATE TABLE IF NOT EXISTS messages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id       INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text           TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Уведомления в личном кабинете (для зарегистрированных клиентов и сотрудников).
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_id   INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Журнал SMS (имитация SMS-шлюза: сообщения сохраняются и показываются в интерфейсе).
CREATE TABLE IF NOT EXISTS sms_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  phone      TEXT NOT NULL,
  message    TEXT NOT NULL,
  order_id   INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  provider   TEXT NOT NULL DEFAULT 'simulated',
  status     TEXT NOT NULL DEFAULT 'sent',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Журнал бонусных операций. Баланс клиента = SUM(amount).
-- amount > 0 — начисление/возврат, amount < 0 — списание.
CREATE TABLE IF NOT EXISTS bonus_transactions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id  INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  order_id   INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  amount     INTEGER NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('accrual', 'redeem', 'refund', 'adjustment')),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Настройки системы (ключ — значение).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Индексы для ускорения выборок по часто используемым полям.
CREATE INDEX IF NOT EXISTS idx_orders_client     ON orders(client_id);
CREATE INDEX IF NOT EXISTS idx_orders_car        ON orders(car_id);
CREATE INDEX IF NOT EXISTS idx_orders_mechanic   ON orders(mechanic_id);
CREATE INDEX IF NOT EXISTS idx_orders_status     ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_completed  ON orders(completed_at);
CREATE INDEX IF NOT EXISTS idx_order_services_order   ON order_services(order_id);
CREATE INDEX IF NOT EXISTS idx_order_materials_order  ON order_materials(order_id);
CREATE INDEX IF NOT EXISTS idx_messages_order    ON messages(order_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_bonus_client      ON bonus_transactions(client_id);
CREATE INDEX IF NOT EXISTS idx_stock_material    ON stock_movements(material_id);
CREATE INDEX IF NOT EXISTS idx_sms_created       ON sms_log(created_at);
