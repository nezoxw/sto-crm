// Аналитика для владельца: /api/analytics/* (только роль owner)
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import * as analytics from '../services/analytics.js';

const router = Router();
router.use(requireAuth, requireRole('owner'));

// GET /api/analytics/summary?month=ГГГГ-ММ  или  ?from=ГГГГ-ММ-ДД&to=ГГГГ-ММ-ДД
router.get('/summary', (req, res) => {
  const { month, from, to } = req.query;
  res.json(analytics.getSummary({ month, from, to }));
});

// GET /api/analytics/monthly?months=6 — выручка по месяцам для графика
router.get('/monthly', (req, res) => {
  res.json(analytics.getMonthly({ months: req.query.months }));
});

export default router;
