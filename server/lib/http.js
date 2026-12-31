// HTTP-утилиты: ошибки с кодом ответа и проверка входных данных.

/** Ошибка, которую можно безопасно показать клиенту (status — HTTP-код). */
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Строковое поле: обрезает пробелы, проверяет длину. */
export function text(value, field, { min = 1, max = 300, optional = false } = {}) {
  if (value === undefined || value === null) {
    if (optional) return '';
    throw new ApiError(400, `Поле «${field}» обязательно`);
  }
  const result = String(value).trim();
  if (optional && result === '') return '';
  if (result.length < min) {
    throw new ApiError(400, min <= 1 ? `Поле «${field}» обязательно` : `Поле «${field}»: минимум ${min} символов`);
  }
  if (result.length > max) {
    throw new ApiError(400, `Поле «${field}»: максимум ${max} символов`);
  }
  return result;
}

/** Числовое поле с проверкой диапазона и (опционально) целочисленности. */
export function num(value, field, { min = -Infinity, max = Infinity, integer = false, optional = false, fallback = null } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return fallback;
    throw new ApiError(400, `Поле «${field}» обязательно`);
  }
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) throw new ApiError(400, `Поле «${field}» должно быть числом`);
  if (integer && !Number.isInteger(n)) throw new ApiError(400, `Поле «${field}» должно быть целым числом`);
  if (n < min) throw new ApiError(400, `Поле «${field}»: значение не может быть меньше ${min}`);
  if (n > max) throw new ApiError(400, `Поле «${field}»: значение не может быть больше ${max}`);
  return n;
}

/** Положительный целый идентификатор из параметров маршрута. */
export function idParam(value, field = 'Идентификатор') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(400, `${field}: некорректное значение`);
  return n;
}

/** Булево значение из JSON (true/false/1/0/"1"/"true"). */
export function flag(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return value === 1 || value === '1' || value === 'true' || value === 'on';
}

/** Денежное округление до копеек. */
export const roundMoney = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Округление количества (литры, штуки) до тысячных. */
export const roundQty = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
