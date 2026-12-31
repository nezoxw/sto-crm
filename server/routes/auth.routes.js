// Маршруты аутентификации: /api/auth/*
import { Router } from 'express';
import { config } from '../config.js';
import { requireAuth } from '../lib/auth.js';
import * as authService from '../services/auth.js';
import { getSettings } from '../services/settings.js';

const router = Router();

/** Устанавливает httpOnly-cookie с токеном сессии (недоступна из JavaScript). */
function setSessionCookie(res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/',
    maxAge: config.sessionTtlMs,
  });
}

// POST /api/auth/login — вход по логину (сотрудники) или телефону (клиенты)
router.post('/login', (req, res) => {
  const { login, password } = req.body ?? {};
  const { token, user } = authService.login({ login, password });
  setSessionCookie(res, token);
  res.json({ user });
});

// POST /api/auth/register — регистрация клиента (автоматический вход после регистрации)
router.post('/register', (req, res) => {
  const { full_name, phone, password } = req.body ?? {};
  const { token, user } = authService.registerClient({ full_name, phone, password });
  setSessionCookie(res, token);
  res.status(201).json({ user });
});

// POST /api/auth/logout — завершение сессии
router.post('/logout', (req, res) => {
  authService.logout(req.sessionToken);
  res.clearCookie(config.cookieName, { path: '/' });
  res.json({ ok: true });
});

// GET /api/auth/me — текущий пользователь, настройки и счётчик непрочитанных уведомлений
router.get('/me', requireAuth, (req, res) => {
  res.json({ user: authService.publicUser(req.user.id), settings: getSettings() });
});

export default router;
