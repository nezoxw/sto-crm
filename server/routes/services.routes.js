// Прейскурант услуг: /api/services/*
import { Router } from 'express';
import { db, nowIso } from '../db/db.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { ApiError, idParam, num, roundMoney, text } from '../lib/http.js';

const router = Router();
router.use(requireAuth);

const format = (row) => ({ ...row, is_active: Boolean(row.is_active) });

// GET /api/services?all=1 — активные услуги; с all=1 (менеджер/владелец) — включая отключённые
router.get('/', (req, res) => {
  const showAll = req.query.all === '1' && ['owner', 'manager'].includes(req.user.role);
  const rows = db.prepare(`SELECT * FROM services ${showAll ? '' : 'WHERE is_active = 1'} ORDER BY name COLLATE NOCASE`).all();
  res.json({ services: rows.map(format) });
});

// POST /api/services — новая услуга
router.post('/', requireRole('owner', 'manager'), (req, res) => {
  const body = req.body ?? {};
  const name = text(body.name, 'Название услуги', { min: 2, max: 120 });
  const description = text(body.description, 'Описание', { optional: true, max: 500 });
  const price = roundMoney(num(body.price, 'Цена', { min: 0, max: 10_000_000 }));

  const result = db.prepare('INSERT INTO services (name, description, price, created_at) VALUES (?, ?, ?, ?)').run(name, description, price, nowIso());
  const service = db.prepare('SELECT * FROM services WHERE id = ?').get(Number(result.lastInsertRowid));
  res.status(201).json({ service: format(service) });
});

// PATCH /api/services/:id — изменение или отключение услуги
router.patch('/:id', requireRole('owner', 'manager'), (req, res) => {
  const id = idParam(req.params.id, 'Услуга');
  const current = db.prepare('SELECT * FROM services WHERE id = ?').get(id);
  if (!current) throw new ApiError(404, 'Услуга не найдена');

  const body = req.body ?? {};
  const name = body.name !== undefined ? text(body.name, 'Название услуги', { min: 2, max: 120 }) : current.name;
  const description = body.description !== undefined ? text(body.description, 'Описание', { optional: true, max: 500 }) : current.description;
  const price = body.price !== undefined ? roundMoney(num(body.price, 'Цена', { min: 0, max: 10_000_000 })) : current.price;
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : current.is_active;

  db.prepare('UPDATE services SET name = ?, description = ?, price = ?, is_active = ? WHERE id = ?').run(name, description, price, isActive, id);
  res.json({ service: format(db.prepare('SELECT * FROM services WHERE id = ?').get(id)) });
});

export default router;
