// Подключение к базе данных SQLite (встроенный модуль node:sqlite).
// При первом запуске файл БД создаётся автоматически, схема применяется из schema.sql.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Значения настроек по умолчанию (используются при первом запуске). */
export const DEFAULT_SETTINGS = {
  company_name: 'Мастер Авто',
  bonus_accrual_percent: '5',
  bonus_max_redeem_percent: '30',
  sms_registered_clients: '0',
};

// Создаём папку для файла БД (например, data/), если её нет.
if (config.dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
}

/** Единственное подключение к БД на всё приложение. */
export const db = new DatabaseSync(config.dbPath);

// Внешние ключи в SQLite по умолчанию выключены — включаем вручную.
db.exec('PRAGMA foreign_keys = ON;');
if (config.dbPath !== ':memory:') {
  // WAL ускоряет работу и позволяет читать БД во время записи.
  db.exec('PRAGMA journal_mode = WAL;');
}

// Применяем схему (все CREATE TABLE IF NOT EXISTS — безопасно при каждом запуске).
const schemaSql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schemaSql);

// Добавляем недостающие настройки, не перезаписывая существующие.
const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(key, value);
}

/** Текущее время в формате ISO 8601 (UTC) — в таком формате даты хранятся в БД. */
export const nowIso = () => new Date().toISOString();

/**
 * Выполняет функцию внутри транзакции.
 * Если функция выбросит ошибку — все изменения откатятся.
 * Важно: не вызывайте withTransaction вложенно (внутри другой транзакции).
 */
export function withTransaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* игнорируем ошибку отката */
    }
    throw err;
  }
}
