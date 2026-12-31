// Маршруты клиентов и их автомобилей: /api/clients/*
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { idParam } from '../lib/http.js';
import * as clientsService from '../services/clients.js';

const router = Router();
router.use(requireAuth);

// GET /api/clients?search= — список клиентов (сотрудники)
router.get('/', requireRole('owner', 'manager', 'mechanic'), (req, res) => {
  res.json({ clients: clientsService.listClients({ search: req.query.search || '' }) });
});

// POST /api/clients — новый клиент (менеджер, владелец)
router.post('/', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ client: clientsService.createClient(req.body ?? {}) });
});

// GET /api/clients/:id — карточка клиента (сотрудники; клиент — только свою)
router.get('/:id', (req, res) => {
  const client = clientsService.getClientFull(idParam(req.params.id, 'Клиент'), req.user);
  res.json({ client });
});

// PATCH /api/clients/:id — изменение ФИО/телефона (менеджер, владелец)
router.patch('/:id', requireRole('owner', 'manager'), (req, res) => {
  res.json({ client: clientsService.updateClient(idParam(req.params.id, 'Клиент'), req.body ?? {}) });
});

// POST /api/clients/:id/cars — добавить автомобиль клиенту (менеджер, владелец)
router.post('/:id/cars', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ car: clientsService.addCar(idParam(req.params.id, 'Клиент'), req.body ?? {}) });
});

export default router;
