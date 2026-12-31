// Настройки приложения. Значения берутся из переменных окружения,
// а если их нет — используются значения по умолчанию.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Корень проекта (папка sto-crm) */
export const ROOT_DIR = path.resolve(__dirname, '..');
/** Папка со статикой фронтенда */
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

export const config = {
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '127.0.0.1',
  dbPath: process.env.STO_DB_PATH || path.join(ROOT_DIR, 'data', 'sto.db'),
  cookieName: 'sto_session',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // сессия живёт 7 дней
  isProduction: process.env.NODE_ENV === 'production',
};
