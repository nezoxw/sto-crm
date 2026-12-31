// Настройки системы: /api/settings/*
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { getSettings, updateSettings } from '../services/settings.js';

const router = Router();
router.use(requireAuth);

// GET /api/settings — сотрудникам (нужно для подсказок по лимитам бонусов)
router.get('/', requireRole('owner', 'manager', 'mechanic'), (req, res) => {
  res.json({ settings: getSettings() });
});

// PUT /api/settings — только владелец
router.put('/', requireRole('owner'), (req, res) => {
  res.json({ settings: updateSettings(req.body ?? {}) });
});

export default router;
