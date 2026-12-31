// Бонусный счёт: /api/bonus/*
import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { idParam } from '../lib/http.js';
import * as bonus from '../services/bonus.js';

const router = Router();
router.use(requireAuth);

// GET /api/bonus/transactions — клиент получает свой счёт, сотрудник — счёт клиента ?client_id=
router.get('/transactions', (req, res) => {
  let clientId;
  if (req.user.role === 'client') {
    if (!req.user.client_id) return res.json({ balance: 0, transactions: [] });
    clientId = req.user.client_id;
  } else {
    clientId = idParam(req.query.client_id, 'Клиент');
  }
  res.json({ balance: bonus.getBalance(clientId), transactions: bonus.listTransactions(clientId) });
});

export default router;
