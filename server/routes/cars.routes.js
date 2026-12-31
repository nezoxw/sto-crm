// Маршруты автомобилей: /api/cars/*
import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { idParam } from '../lib/http.js';
import { updateCar } from '../services/clients.js';

const router = Router();
router.use(requireAuth);

// PATCH /api/cars/:id — редактирование автомобиля (менеджер, владелец)
router.patch('/:id', requireRole('owner', 'manager'), (req, res) => {
  const car = updateCar(idParam(req.params.id, 'Автомобиль'), req.body ?? {});
  res.json({ car });
});

export default router;
