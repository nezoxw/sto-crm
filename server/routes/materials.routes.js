// Склад и материалы: /api/materials/*
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { idParam } from '../lib/http.js';
import * as inventory from '../services/inventory.js';

const router = Router();
router.use(requireAuth);

// GET /api/materials?search= — список материалов с остатками (все сотрудники)
router.get('/', requireRole('owner', 'manager', 'mechanic'), (req, res) => {
  const includeInactive = req.query.all === '1' && ['owner', 'manager'].includes(req.user.role);
  res.json({ materials: inventory.listMaterials({ search: req.query.search || '', includeInactive }) });
});

// GET /api/materials/movements?material_id= — журнал движений склада
router.get('/movements', requireRole('owner', 'manager', 'mechanic'), (req, res) => {
  const materialId = req.query.material_id ? idParam(req.query.material_id, 'Материал') : null;
  res.json({ movements: inventory.listMovements({ materialId, limit: req.query.limit }) });
});

// POST /api/materials — новый материал (менеджер, владелец)
router.post('/', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ material: inventory.createMaterial(req.body ?? {}, req.user) });
});

// PATCH /api/materials/:id — изменение карточки материала
router.patch('/:id', requireRole('owner', 'manager'), (req, res) => {
  res.json({ material: inventory.updateMaterial(idParam(req.params.id, 'Материал'), req.body ?? {}) });
});

// POST /api/materials/:id/receive — приход товара на склад
router.post('/:id/receive', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ material: inventory.receiveStock(idParam(req.params.id, 'Материал'), req.body ?? {}, req.user) });
});

export default router;
