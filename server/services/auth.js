// Аутентификация: вход, регистрация клиента, сессии, профиль пользователя.
import { db, nowIso, withTransaction } from '../db/db.js';
import { ApiError, text } from '../lib/http.js';
import { generateToken, hashPassword, normalizeLogin, normalizePhone, verifyPassword } from '../lib/security.js';
import { config } from '../config.js';

/** Публичные данные пользователя (без хеша пароля) + бонусный баланс и счётчик уведомлений. */
export function publicUser(userId) {
  const row = db.prepare(`
    SELECT u.id, u.role, u.login, u.full_name, u.phone, c.id AS client_id, c.phone AS client_phone
    FROM users u
    LEFT JOIN clients c ON c.user_id = u.id
    WHERE u.id = ?
  `).get(userId);
  if (!row) return null;

  const user = {
    id: row.id,
    role: row.role,
    login: row.login,
    full_name: row.full_name,
    phone: row.phone,
    client_id: row.client_id ?? null,
  };
  if (row.role === 'client' && row.client_id) {
    user.bonus_balance = db.prepare('SELECT COALESCE(SUM(amount), 0) AS balance FROM bonus_transactions WHERE client_id = ?').get(row.client_id).balance;
    user.client_phone = row.client_phone;
  }
  user.unread_notifications = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0').get(userId).n;
  return user;
}

/** Создаёт запись сессии и возвращает её токен. */
function createSession(userId) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + config.sessionTtlMs).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(token, userId, nowIso(), expiresAt);
  return token;
}

/** Вход по логину (для сотрудников) или телефону (для клиентов). */
export function login({ login: rawLogin, password }) {
  const loginValue = normalizeLogin(rawLogin);
  const pass = String(password ?? '');
  if (!loginValue || !pass) throw new ApiError(400, 'Введите логин и пароль');

  const user = db.prepare('SELECT id, role, password_hash, is_active FROM users WHERE login = ?').get(loginValue);
  // Одинаковый текст ошибки для неверного логина и пароля — не раскрываем, существует ли пользователь.
  if (!user || !verifyPassword(pass, user.password_hash)) {
    throw new ApiError(401, 'Неверный логин или пароль');
  }
  if (!user.is_active) throw new ApiError(403, 'Учётная запись отключена. Обратитесь к администратору');

  // Заодно удаляем просроченные сессии.
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
  const token = createSession(user.id);
  return { token, user: publicUser(user.id) };
}

/**
 * Регистрация клиента. Логин = нормализованный телефон.
 * Если менеджер уже создавал карточку клиента с таким телефоном (без аккаунта),
 * аккаунт привязывается к ней — история заказов и бонусы сохраняются.
 */
export function registerClient({ full_name, phone, password }) {
  const fullName = text(full_name, 'ФИО', { min: 2, max: 120 });
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedPhone) throw new ApiError(400, 'Укажите корректный номер телефона (например, +7 900 123-45-67)');
  const pass = String(password ?? '');
  if (pass.length < 6) throw new ApiError(400, 'Пароль должен содержать минимум 6 символов');
  if (pass.length > 100) throw new ApiError(400, 'Пароль слишком длинный');

  let userId;
  let token;
  withTransaction(() => {
    const existingUser = db.prepare('SELECT id FROM users WHERE login = ?').get(normalizedPhone);
    if (existingUser) throw new ApiError(409, 'Пользователь с таким телефоном уже зарегистрирован. Войдите в аккаунт.');

    const res = db.prepare('INSERT INTO users (role, login, full_name, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      'client', normalizedPhone, fullName, normalizedPhone, hashPassword(pass), nowIso(),
    );
    userId = Number(res.lastInsertRowid);

    const existingClient = db.prepare('SELECT id, user_id FROM clients WHERE phone = ?').get(normalizedPhone);
    if (existingClient) {
      if (existingClient.user_id) throw new ApiError(409, 'Этот телефон уже привязан к другому аккаунту');
      // Привязываем новый аккаунт к ранее созданной карточке клиента.
      db.prepare('UPDATE clients SET user_id = ? WHERE id = ?').run(userId, existingClient.id);
    } else {
      db.prepare('INSERT INTO clients (full_name, phone, user_id, created_at) VALUES (?, ?, ?, ?)').run(fullName, normalizedPhone, userId, nowIso());
    }

    token = createSession(userId);
  });

  return { token, user: publicUser(userId) };
}

/** Завершает сессию (удаляет токен из БД). */
export function logout(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}
