// Безопасность: хеширование паролей, нормализация логинов и телефонов, токены.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Хеширует пароль алгоритмом scrypt со случайной солью.
 * Формат хранения: "scrypt$<соль>$<хеш>". Сам пароль в базу не попадает.
 */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/** Проверяет пароль по сохранённому хешу. Сравнение устойчиво к атакам по времени. */
export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hash] = parts;
  const expected = Buffer.from(hash, 'hex');
  const actual = scryptSync(String(password), salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Приводит российский номер телефона к виду "79001112233" (11 цифр).
 * Возвращает null, если номер некорректен.
 */
export function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `7${digits}`;
  if (digits.length === 11 && digits.startsWith('8')) return `7${digits.slice(1)}`;
  if (digits.length === 11 && digits.startsWith('7')) return digits;
  return null;
}

/**
 * Нормализует логин: телефон (если в строке только цифры и знаки) — к 11 цифрам,
 * остальное — к нижнему регистру без пробелов по краям. Для клиентов логин = телефон.
 */
export function normalizeLogin(raw) {
  const value = String(raw ?? '').trim();
  if (/^[+\d\s()-]+$/.test(value)) {
    const phone = normalizePhone(value);
    if (phone) return phone;
  }
  return value.toLowerCase();
}

/** Генерирует случайный токен сессии (96 hex-символов). */
export function generateToken() {
  return randomBytes(48).toString('hex');
}
