// Точка входа: Express-приложение, REST API, раздача фронтенда, SSE.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, PUBLIC_DIR } from './config.js';
import { ApiError } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import authRoutes from './routes/auth.routes.js';
import staffRoutes from './routes/staff.routes.js';
import clientsRoutes from './routes/clients.routes.js';
import carsRoutes from './routes/cars.routes.js';
import servicesRoutes from './routes/services.routes.js';
import materialsRoutes from './routes/materials.routes.js';
import ordersRoutes from './routes/orders.routes.js';
import notificationsRoutes from './routes/notifications.routes.js';
import bonusRoutes from './routes/bonus.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import analyticsRoutes from './routes/analytics.routes.js';
import smsRoutes from './routes/sms.routes.js';
import eventsRoutes from './routes/events.routes.js';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(authenticate); // req.user для всех маршрутов, если есть cookie сессии

// Служебная проверка работоспособности
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use('/api/auth', authRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/clients', clientsRoutes);
app.use('/api/cars', carsRoutes);
app.use('/api/services', servicesRoutes);
app.use('/api/materials', materialsRoutes);
app.use('/api/orders', ordersRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/bonus', bonusRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/sms', smsRoutes);
app.use('/api/events', eventsRoutes);

// Неизвестный метод API — 404 в формате JSON
app.use('/api', (req, res, next) => next(new ApiError(404, 'Метод API не найден')));

// Статика фронтенда (index.html, css, js)
app.use(express.static(PUBLIC_DIR));

// SPA-fallback: любой GET не из /api отдаёт index.html (если он уже создан)
app.use((req, res, next) => {
  if (req.method !== 'GET') return next();
  const indexFile = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
  res.status(404).json({ error: 'Фронтенд ещё не собран (нет public/index.html)' });
});

// Единый обработчик ошибок: превращает исключения в JSON { error: "..." }
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ApiError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некорректный JSON в теле запроса' });
  console.error('[Ошибка сервера]', err);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

// Запуск сервера только при прямом вызове `node server/index.js`
// (при импорте из тестов сервер не стартует — тесты сами поднимают его на свободном порту).
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  app.listen(config.port, config.host, () => {
    console.log('┌──────────────────────────────────────────────────────┐');
    console.log('│  CRM для СТО «Мастер Авто» запущена                  │');
    console.log(`│  Откройте в браузере: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}       │`);
    console.log('└──────────────────────────────────────────────────────┘');
  });
}
