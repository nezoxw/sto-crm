// Журнал исходящих SMS: /api/sms (владелец, менеджер)
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { listSmsLog } from '../services/notifications.js';

const router = Router();
router.use(requireAuth, requireRole('owner', 'manager'));

router.get('/', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  res.json({ items: listSmsLog(limit) });
});

export default router;
