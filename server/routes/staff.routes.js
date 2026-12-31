// Сотрудники (владелец, менеджеры, механики): /api/staff/*
import { Router } from 'express';
import { db, nowIso } from '../db/db.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { ApiError, idParam, text } from '../lib/http.js';
import { hashPassword, normalizeLogin, normalizePhone } from '../lib/security.js';

const router = Router();
router.use(requireAuth);

const STAFF_ROLES = ['owner', 'manager', 'mechanic'];
const format = (row) => ({ ...row, is_active: Boolean(row.is_active) });

const STAFF_SELECT = 'SELECT id, role, login, full_name, phone, is_active, created_at FROM users';

// GET /api/staff?role=mechanic — список сотрудников (владелец, менеджер)
router.get('/', requireRole('owner', 'manager'), (req, res) => {
  const { role } = req.query;
  if (role && !STAFF_ROLES.includes(role)) throw new ApiError(400, 'Некорректная роль');
  const rows = role
    ? db.prepare(`${STAFF_SELECT} WHERE role = ? AND is_active = 1 ORDER BY full_name COLLATE NOCASE`).all(role)
    : db.prepare(`${STAFF_SELECT} WHERE role IN ('owner', 'manager', 'mechanic') ORDER BY role, full_name COLLATE NOCASE`).all();
  res.json({ staff: rows.map(format) });
});

// POST /api/staff — создать сотрудника (только владелец)
router.post('/', requireRole('owner'), (req, res) => {
  const body = req.body ?? {};
  const role = String(body.role || '');
  if (!STAFF_ROLES.includes(role)) throw new ApiError(400, 'Роль должна быть: owner, manager или mechanic');

  const login = normalizeLogin(body.login);
  if (!login || login.length < 2 || login.length > 50) throw new ApiError(400, 'Логин: от 2 до 50 символов');
  const fullName = text(body.full_name, 'ФИО', { min: 2, max: 120 });
  const password = String(body.password ?? '');
  if (password.length < 6) throw new ApiError(400, 'Пароль должен содержать минимум 6 символов');

  let phone = null;
  if (body.phone !== undefined && body.phone !== null && String(body.phone).trim() !== '') {
    phone = normalizePhone(body.phone);
    if (!phone) throw new ApiError(400, 'Некорректный телефон сотрудника');
  }

  if (db.prepare('SELECT id FROM users WHERE login = ?').get(login)) {
    throw new ApiError(409, `Логин «${login}» уже занят`);
  }

  const result = db.prepare('INSERT INTO users (role, login, full_name, phone, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    role, login, fullName, phone, hashPassword(password), nowIso(),
  );
  const staff = db.prepare(`${STAFF_SELECT} WHERE id = ?`).get(Number(result.lastInsertRowid));
  res.status(201).json({ staff: format(staff) });
});

// PATCH /api/staff/:id — изменить ФИО, телефон, активность или пароль (только владелец)
router.patch('/:id', requireRole('owner'), (req, res) => {
  const id = idParam(req.params.id, 'Сотрудник');
  const current = db.prepare("SELECT * FROM users WHERE id = ? AND role IN ('owner', 'manager', 'mechanic')").get(id);
  if (!current) throw new ApiError(404, 'Сотрудник не найден');

  const body = req.body ?? {};
  const fullName = body.full_name !== undefined ? text(body.full_name, 'ФИО', { min: 2, max: 120 }) : current.full_name;

  let phone = current.phone;
  if (body.phone !== undefined) {
    if (body.phone === null || String(body.phone).trim() === '') {
      phone = null;
    } else {
      phone = normalizePhone(body.phone);
      if (!phone) throw new ApiError(400, 'Некорректный телефон сотрудника');
    }
  }

  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : current.is_active;
  if (id === req.user.id && !isActive) throw new ApiError(400, 'Нельзя отключить собственную учётную запись');

  let passwordHash = current.password_hash;
  if (body.password !== undefined && body.password !== null && String(body.password) !== '') {
    const password = String(body.password);
    if (password.length < 6) throw new ApiError(400, 'Пароль должен содержать минимум 6 символов');
    passwordHash = hashPassword(password);
  }

  db.prepare('UPDATE users SET full_name = ?, phone = ?, is_active = ?, password_hash = ? WHERE id = ?').run(fullName, phone, isActive, passwordHash, id);

  // Если сотрудника отключили — завершаем все его сессии
  if (!isActive) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);

  const staff = db.prepare(`${STAFF_SELECT} WHERE id = ?`).get(id);
  res.json({ staff: format(staff) });
});

export default router;
