// Заказ-наряды: /api/orders/*
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { idParam } from '../lib/http.js';
import * as orders from '../services/orders.js';

const router = Router();
router.use(requireAuth);

// ─── список и создание ───
// Клиент получает только свои заказы, сотрудники — все (с фильтрами)
router.get('/', (req, res) => {
  res.json({ orders: orders.listOrders(req.user, req.query) });
});

router.post('/', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ order: orders.createOrder(req.body ?? {}, req.user) });
});

// ─── карточка и общие поля ───
router.get('/:id', (req, res) => {
  res.json({ order: orders.getOrderFull(idParam(req.params.id, 'Заказ-наряд'), req.user) });
});

router.patch('/:id', requireRole('owner', 'manager'), (req, res) => {
  res.json({ order: orders.updateOrder(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});

// ─── статусы ───
router.post('/:id/status', (req, res) => {
  res.json({ order: orders.changeStatus(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});

// ─── работы ───
router.post('/:id/works', requireRole('owner', 'manager'), (req, res) => {
  res.status(201).json({ order: orders.addWork(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});
router.patch('/:id/works/:workId', requireRole('owner', 'manager'), (req, res) => {
  res.json({ order: orders.updateWork(idParam(req.params.id, 'Заказ-наряд'), idParam(req.params.workId, 'Работа'), req.body ?? {}, req.user) });
});
router.delete('/:id/works/:workId', requireRole('owner', 'manager'), (req, res) => {
  res.json({ order: orders.removeWork(idParam(req.params.id, 'Заказ-наряд'), idParam(req.params.workId, 'Работа'), req.user) });
});

// ─── материалы (права проверяет сервис: назначенный механик, менеджер, владелец) ───
router.post('/:id/materials', (req, res) => {
  res.status(201).json({ order: orders.addOrderMaterial(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});
router.patch('/:id/materials/:itemId', (req, res) => {
  res.json({ order: orders.updateOrderMaterial(idParam(req.params.id, 'Заказ-наряд'), idParam(req.params.itemId, 'Материал'), req.body ?? {}, req.user) });
});
router.delete('/:id/materials/:itemId', (req, res) => {
  res.json({ order: orders.removeOrderMaterial(idParam(req.params.id, 'Заказ-наряд'), idParam(req.params.itemId, 'Материал'), req.user) });
});

// ─── бонусы ───
router.put('/:id/bonus', requireRole('owner', 'manager'), (req, res) => {
  res.json({ order: orders.setOrderBonus(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});

// ─── чат ───
router.get('/:id/messages', (req, res) => {
  res.json({ messages: orders.listOrderMessages(idParam(req.params.id, 'Заказ-наряд'), req.user) });
});
router.post('/:id/messages', (req, res) => {
  res.status(201).json({ message: orders.sendOrderMessage(idParam(req.params.id, 'Заказ-наряд'), req.body ?? {}, req.user) });
});

export default router;
