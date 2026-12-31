// Разбор cookie и middleware авторизации.
import { config } from '../config.js';
import { db, nowIso } from '../db/db.js';
import { ApiError } from './http.js';

/** Превращает строку "a=1; b=2" в объект { a: '1', b: '2' }. */
export function parseCookies(header = '') {
  const result = {};
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      result[key] = part.slice(index + 1).trim();
    }
  }
  return result;
}

/**
 * Глобальный middleware: если в cookie есть действующий токен сессии,
 * подставляет в req.user данные пользователя (иначе req.user остаётся undefined).
 */
export function authenticate(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[config.cookieName];
  if (token) {
    const row = db.prepare(`
      SELECT u.id, u.role, u.login, u.full_name, u.phone, u.is_active, c.id AS client_id
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN clients c ON c.user_id = u.id
      WHERE s.token = ? AND s.expires_at > ?
    `).get(token, nowIso());
    if (row && row.is_active) {
      req.user = {
        id: row.id,
        role: row.role,
        login: row.login,
        full_name: row.full_name,
        phone: row.phone,
        client_id: row.client_id ?? null,
      };
      req.sessionToken = token;
    }
  }
  next();
}

/** Пускает дальше только авторизованных пользователей. */
export function requireAuth(req, res, next) {
  if (!req.user) return next(new ApiError(401, 'Требуется авторизация'));
  next();
}

/** Пускает дальше только пользователей с одной из указанных ролей. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(new ApiError(401, 'Требуется авторизация'));
    if (!roles.includes(req.user.role)) return next(new ApiError(403, 'Недостаточно прав для этого действия'));
    next();
  };
}

/** Является ли пользователь сотрудником СТО (владелец, менеджер или механик). */
export const isStaff = (user) => Boolean(user) && user.role !== 'client';
