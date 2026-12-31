// Точка входа: Express-приложение, REST API, раздача фронтенда, SSE.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, PUBLIC_DIR } from './config.js';
import { ApiError } from './lib/http.js';
import { authenticate } from './lib/auth.js';
import authRoutes from './routes/auth.routes.js';

export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(authenticate); // req.user для всех маршрутов, если есть cookie сессии

// Служебная проверка работоспособности
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use('/api/auth', authRoutes);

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
