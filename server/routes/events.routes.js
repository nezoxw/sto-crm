// SSE-поток событий: GET /api/events
// Браузер открывает соединение через EventSource и получает события:
// order_created, order_updated, chat_message, notification, stock_updated, sms_sent.
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { addClient, removeClient } from '../lib/events.js';

const router = Router();

router.get('/', requireAuth, (req, res) => {
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();

  // Если соединение оборвалось, браузер переподключится через 3 секунды
  res.write('retry: 3000\n\n');
  res.write(`event: connected\ndata: ${JSON.stringify({ userId: req.user.id, role: req.user.role })}\n\n`);

  const connection = addClient(res, req.user);

  // Комментарий-пинг каждые 25 секунд, чтобы прокси не закрывали «тихое» соединение
  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      /* соединение уже закрыто — сработает обработчик close */
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(ping);
    removeClient(connection);
  });
});

export default router;
