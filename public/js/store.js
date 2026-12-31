// Глобальное состояние приложения, переходы по hash-адресам и простая шина событий.
// Шина (bus) связывает SSE-события сервера с открытым экраном:
// app.js получает события из /api/events и вызывает bus.emit(), а экран подписывается через bus.on().

export const state = {
  user: null,        // { id, role, login, full_name, phone, client_id, bonus_balance?, ... }
  settings: null,    // { company_name, bonus_accrual_percent, bonus_max_redeem_percent, sms_registered_clients }
  unread: 0,         // число непрочитанных уведомлений (для «колокольчика»)
};

const listeners = new Map(); // event -> Set<handler>

export const bus = {
  /** Подписаться на событие. Возвращает функцию отписки. */
  on(event, handler) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(handler);
    return () => listeners.get(event)?.delete(handler);
  },

  /** Отправить событие подписчикам (ошибка одного обработчика не ломает остальные). */
  emit(event, data) {
    const set = listeners.get(event);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        handler(data);
      } catch (err) {
        console.error(`Ошибка обработчика события ${event}:`, err);
      }
    }
  },
};

/** Переход по hash-адресу (например, navigate('#/orders/5')). */
export function navigate(hash) {
  if (location.hash === hash) {
    // Адрес не изменился — принудительно перерисовываем текущий экран.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = hash;
  }
}

/** Адрес по умолчанию для роли. */
export function defaultHash(user) {
  return user?.role === 'owner' ? '#/analytics' : '#/orders';
}

export const isStaff = (user = state.user) => Boolean(user) && user.role !== 'client';
export const isManagerLike = (user = state.user) => Boolean(user) && (user.role === 'owner' || user.role === 'manager');
