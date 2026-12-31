// Склад: остатки материалов, приход товара, журнал движений (приход/списание/возврат).
// Смотреть могут все сотрудники; создавать материалы и оформлять приход — менеджер и владелец.
import { api, buildQuery } from '../api.js';
import { state, bus, isManagerLike } from '../store.js';
import {
  icon, esc, fmtMoney, fmtNum, fmtQty, fmtDateTime, debounce, toast, openModal, field,
} from '../ui.js';

const UNIT_SUGGESTIONS = ['шт', 'л', 'кг', 'м', 'компл', 'набор', 'упак'];

export async function renderWarehouse(container) {
  const canEdit = isManagerLike(state.user);
  let materials = [];
  let movements = [];
  let search = '';
  let showAll = false;
  let seq = 0;

  container.innerHTML = `
    <div id="wh-alerts"></div>
    <div class="toolbar card card-pad">
      <div class="search-box">${icon('search', 17)}<input id="wh-search" class="input" placeholder="Поиск по названию или артикулу…" autocomplete="off"></div>
      ${canEdit ? `<label class="check-inline"><input type="checkbox" id="wh-all"> Показывать отключённые</label>
        <button type="button" class="btn btn-primary" data-action="new-material">${icon('plus', 17)} Материал</button>` : ''}
    </div>
    <div id="wh-region"><div class="card loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#wh-region');
  const alerts = container.querySelector('#wh-alerts');

  function paintRegion() {
    // Предупреждение о низких остатках
    const low = materials.filter((m) => m.is_active && (m.is_low || m.is_out));
    alerts.innerHTML = low.length
      ? `<div class="low-stock-banner">${icon('alert', 18)}<span><b>Требуется закупка:</b> ${low.map((m) => `${esc(m.name)} — ${fmtQty(m.stock, m.unit)} (мин. ${fmtNum(m.min_stock)})`).join('; ')}</span></div>`
      : '';

    const materialsCard = `<section class="card">
      <div class="card-head"><h2>Материалы и запчасти</h2><span class="muted small">${materials.length} ${materials.length === 1 ? 'позиция' : 'позиций'}</span></div>
      <div class="table-wrap" style="margin-top:10px">
        ${materials.length === 0
          ? `<div class="empty-state"><div class="empty-icon">${icon('box', 26)}</div><h3>Материалов нет</h3><p>${search ? 'По запросу ничего не найдено.' : 'Добавьте материалы, чтобы списывать их в заказ-наряды.'}</p></div>`
          : `<table class="table">
              <thead><tr><th>Наименование</th><th class="right">Цена</th><th class="center">Остаток</th><th class="center">Минимум</th><th>Статус</th>${canEdit ? '<th class="right"></th>' : ''}</tr></thead>
              <tbody>
                ${materials.map((m) => {
                  const stockCls = m.is_out ? 'stock-out' : m.is_low ? 'stock-low' : '';
                  const statusHtml = !m.is_active
                    ? '<span class="badge st-completed">Отключён</span>'
                    : m.is_out
                      ? '<span class="badge st-cancelled">Нет в наличии</span>'
                      : m.is_low
                        ? '<span class="badge st-waiting_parts">Мало</span>'
                        : '<span class="badge st-completed">В наличии</span>';
                  return `<tr>
                    <td>
                      <div class="cell-main">${esc(m.name)}</div>
                      ${m.sku ? `<div class="cell-sub">Артикул: ${esc(m.sku)}</div>` : ''}
                    </td>
                    <td class="right nowrap">${fmtMoney(m.price)} <span class="muted small">/ ${esc(m.unit)}</span></td>
                    <td class="center nowrap"><b class="${stockCls}">${fmtNum(m.stock)}</b> <span class="muted small">${esc(m.unit)}</span></td>
                    <td class="center nowrap muted">${fmtNum(m.min_stock)}</td>
                    <td>${statusHtml}</td>
                    ${canEdit ? `<td class="right nowrap">
                      <button type="button" class="btn btn-outline btn-sm" data-action="receive" data-id="${m.id}">${icon('plus', 14)} Приход</button>
                      <button type="button" class="icon-btn" data-action="edit-material" data-id="${m.id}" title="Изменить материал">${icon('edit', 16)}</button>
                    </td>` : ''}
                  </tr>`;
                }).join('')}
              </tbody>
            </table>`}
      </div>
    </section>`;

    const movementsCard = `<section class="card">
      <div class="card-head"><h2>Журнал движений склада</h2><span class="muted small">Последние ${movements.length}</span></div>
      <div class="table-wrap" style="margin-top:10px">
        ${movements.length === 0
          ? '<div class="empty-state" style="padding:26px"><p style="margin:0">Движений пока не было.</p></div>'
          : `<table class="table table-compact">
              <thead><tr><th>Дата</th><th>Материал</th><th>Операция</th><th>Заказ</th><th>Сотрудник</th><th>Комментарий</th></tr></thead>
              <tbody>
                ${movements.map((mv) => {
                  const badge = mv.type === 'income' ? 'chip-green' : mv.type === 'writeoff' ? 'chip-red' : 'chip-blue';
                  const sign = mv.delta > 0 ? '+' : '−';
                  return `<tr>
                    <td class="nowrap muted small">${fmtDateTime(mv.created_at)}</td>
                    <td class="cell-main">${esc(mv.material_name)}</td>
                    <td class="nowrap"><span class="chip ${badge}">${esc(mv.type_label)}</span> <b class="${mv.delta > 0 ? 'delta-plus' : 'delta-minus'}">${sign}${fmtNum(Math.abs(mv.delta))} ${esc(mv.unit)}</b></td>
                    <td>${mv.order_id ? `<a href="#/orders/${mv.order_id}">${esc(mv.order_number)}</a>` : '<span class="muted">—</span>'}</td>
                    <td>${mv.user_name ? esc(mv.user_name) : '<span class="muted">—</span>'}</td>
                    <td class="muted small">${esc(mv.comment || '')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>`}
      </div>
    </section>`;

    region.innerHTML = materialsCard + '<div style="height:16px"></div>' + movementsCard;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const [mRes, mvRes] = await Promise.all([
        api.get('/materials' + buildQuery({ search, all: showAll ? 1 : undefined })),
        api.get('/materials/movements' + buildQuery({ limit: 50 })),
      ]);
      if (mySeq !== seq || !container.isConnected) return;
      materials = mRes.materials;
      movements = mvRes.movements;
      paintRegion();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="card empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  // ─── модальные окна (только менеджер/владелец) ───

  function openMaterialModal(material = null) {
    const units = [...new Set([...UNIT_SUGGESTIONS, material?.unit].filter(Boolean))];
    const unitOptions = units.map((u) => `<option value="${esc(u)}">`).join('');
    openModal({
      title: material ? 'Изменение материала' : 'Новый материал',
      submitLabel: material ? 'Сохранить' : 'Создать',
      body: `<div class="form-grid">
          ${field('Название', `<input class="input" name="name" value="${esc(material?.name || '')}" placeholder="Масло моторное 5W-40" maxlength="120">`)}
          ${field('Артикул', `<input class="input" name="sku" value="${esc(material?.sku || '')}" placeholder="M-010" maxlength="40">`)}
        </div>
        <div class="form-grid">
          ${field('Цена за единицу, ₽', `<input class="input" name="price" type="number" min="0" step="0.01" value="${esc(material?.price ?? '')}" placeholder="700">`)}
          ${field('Единица измерения', `<input class="input" name="unit" value="${esc(material?.unit || 'шт')}" list="wh-units" maxlength="20"><datalist id="wh-units">${unitOptions}</datalist>`)}
        </div>
        <div class="form-grid">
          ${material
            ? field('Минимальный остаток', `<input class="input" name="min_stock" type="number" min="0" step="0.001" value="${esc(material.min_stock)}">`, 'При остатке не выше этого значения позиция попадёт в список «Требуется закупка».')
            : field('Начальный остаток', '<input class="input" name="stock" type="number" min="0" step="0.001" value="0">', 'Если остаток больше нуля, в журнале появится приход «Начальный остаток».')}
          ${material
            ? `<label class="switch-row" style="align-self:end"><input type="checkbox" name="is_active" ${material.is_active ? 'checked' : ''}><span><b>Материал активен</b><span class="field-hint">Отключённый материал нельзя списать в новые заказы; в старых заказах он сохраняется.</span></span></label>`
            : ''}
        </div>
        ${material ? `<div class="modal-note">Остаток меняется только через приход и списание в заказы — так журнал движений всегда сходится с остатком.</div>` : ''}`,
      onSubmit: async (data, { form }) => {
        const payload = {
          name: data.name,
          sku: data.sku,
          unit: data.unit,
          price: data.price,
          min_stock: data.min_stock === '' ? 0 : data.min_stock,
        };
        if (material) {
          payload.is_active = form.elements.is_active.checked;
          await api.patch(`/materials/${material.id}`, payload);
          toast('Материал обновлён');
        } else {
          payload.stock = data.stock === '' ? 0 : data.stock;
          await api.post('/materials', payload);
          toast('Материал добавлен на склад');
        }
        await load();
      },
    });
  }

  function openReceiveModal(material) {
    openModal({
      title: `Приход: ${material.name}`,
      submitLabel: 'Оприходовать',
      body: `<div class="modal-note">Текущий остаток: <b>${fmtQty(material.stock, material.unit)}</b>. После прихода остаток и журнал движений обновятся.</div>
        ${field(`Количество, ${material.unit}`, '<input class="input" name="quantity" type="number" min="0.001" step="0.001" value="1">')}
        ${field('Комментарий (необязательно)', '<input class="input" name="comment" maxlength="300" placeholder="Например: поставка от ООО «Автозапчасти», накладная №15">')}`,
      onSubmit: async (data) => {
        const quantity = Number(String(data.quantity).replace(',', '.'));
        if (!Number.isFinite(quantity) || quantity <= 0) throw new Error('Укажите количество больше нуля');
        await api.post(`/materials/${material.id}/receive`, { quantity, comment: data.comment?.trim() || undefined });
        toast('Приход оформлен');
        await load();
      },
    });
  }

  // ─── события ───
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'new-material') return openMaterialModal(null);
    if (btn.dataset.action === 'edit-material') {
      const m = materials.find((x) => x.id === Number(btn.dataset.id));
      if (m) openMaterialModal(m);
      return;
    }
    if (btn.dataset.action === 'receive') {
      const m = materials.find((x) => x.id === Number(btn.dataset.id));
      if (m) openReceiveModal(m);
    }
  });

  const searchInput = container.querySelector('#wh-search');
  const onSearch = debounce(() => {
    search = searchInput.value.trim();
    load();
  }, 300);
  searchInput.addEventListener('input', onSearch);

  const allCheckbox = container.querySelector('#wh-all');
  if (allCheckbox) {
    allCheckbox.addEventListener('change', () => {
      showAll = allCheckbox.checked;
      load();
    });
  }

  await load();
  if (!container.isConnected) return;

  // Остатки изменились (списание в заказе, приход, возврат) — обновляем экран
  const refresh = debounce(() => load(), 350);
  const offs = [bus.on('stock_updated', refresh)];
  return () => {
    seq++;
    onSearch.cancel();
    refresh.cancel();
    offs.forEach((off) => off());
  };
}
