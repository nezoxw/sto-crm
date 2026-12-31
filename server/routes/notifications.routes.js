// Уведомления в личном кабинете (для текущего пользователя): /api/notifications/*
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { ApiError, idParam } from '../lib/http.js';
import * as notifications from '../services/notifications.js';

const router = Router();
router.use(requireAuth);

// GET /api/notifications — последние 50 уведомлений и число непрочитанных
router.get('/', (req, res) => {
  res.json({ items: notifications.listNotifications(req.user.id), unread: notifications.unreadCount(req.user.id) });
});

// POST /api/notifications/read-all — отметить все прочитанными
router.post('/read-all', (req, res) => {
  notifications.markAllNotificationsRead(req.user.id);
  res.json({ ok: true, unread: 0 });
});

// POST /api/notifications/:id/read — отметить одно прочитанным
router.post('/:id/read', (req, res) => {
  const ok = notifications.markNotificationRead(req.user.id, idParam(req.params.id, 'Уведомление'));
  if (!ok) throw new ApiError(404, 'Уведомление не найдено');
  res.json({ ok: true, unread: notifications.unreadCount(req.user.id) });
});

export default router;
