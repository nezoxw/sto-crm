// Прейскурант услуг СТО.
// Смотреть могут все пользователи (механик и клиент — только активные услуги),
// создавать, изменять и отключать — менеджер и владелец.
import { api, buildQuery } from '../api.js';
import { state, isManagerLike } from '../store.js';
import { icon, esc, fmtMoney, debounce, toast, openModal, field } from '../ui.js';

export async function renderServices(container) {
  const canEdit = isManagerLike(state.user);
  let services = [];
  let search = '';
  let showAll = false;
  let seq = 0;

  container.innerHTML = `
    <div class="toolbar card card-pad">
      <div class="search-box">${icon('search', 17)}<input id="svc-search" class="input" placeholder="Поиск по названию услуги…" autocomplete="off"></div>
      ${canEdit ? `<label class="check-inline"><input type="checkbox" id="svc-all"> Показывать отключённые</label>
        <button type="button" class="btn btn-primary" data-action="new-service">${icon('plus', 17)} Новая услуга</button>` : ''}
      <span class="muted small" id="svc-count"></span>
    </div>
    <div id="svc-region" class="card table-wrap"><div class="loader-card">Загрузка…</div></div>`;

  const region = container.querySelector('#svc-region');
  const countEl = container.querySelector('#svc-count');

  function paintRows() {
    countEl.textContent = services.length ? `${services.length} ${services.length === 1 ? 'услуга' : 'услуг'}` : '';
    if (services.length === 0) {
      region.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('list', 26)}</div>
        <h3>Услуги не найдены</h3>
        <p>${search ? 'Попробуйте изменить запрос.' : canEdit ? 'Добавьте услуги в прайс, чтобы выбирать их при оформлении заказов.' : 'Прайс-лист пока пуст.'}</p>
        ${canEdit ? `<button type="button" class="btn btn-primary" data-action="new-service">${icon('plus', 17)} Новая услуга</button>` : ''}
      </div>`;
      return;
    }
    region.innerHTML = `<table class="table">
      <thead><tr><th>Услуга</th><th class="right">Цена</th><th>Статус</th>${canEdit ? '<th class="right"></th>' : ''}</tr></thead>
      <tbody>
        ${services.map((s) => `<tr>
          <td>
            <div class="cell-main">${esc(s.name)}</div>
            ${s.description ? `<div class="cell-sub">${esc(s.description)}</div>` : ''}
          </td>
          <td class="right nowrap"><b>${fmtMoney(s.price)}</b></td>
          <td>${s.is_active ? '<span class="chip chip-green">В прайсе</span>' : '<span class="chip">Отключена</span>'}</td>
          ${canEdit ? `<td class="right nowrap">
            <button type="button" class="icon-btn" data-action="edit-service" data-id="${s.id}" title="Изменить услугу">${icon('edit', 16)}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-service" data-id="${s.id}">${s.is_active ? 'Отключить' : 'Включить'}</button>
          </td>` : ''}
        </tr>`).join('')}
      </tbody>
    </table>`;
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const data = await api.get('/services' + buildQuery({ all: canEdit && showAll ? 1 : undefined }));
      if (mySeq !== seq || !container.isConnected) return;
      const q = search.toLowerCase();
      services = q ? data.services.filter((s) => s.name.toLowerCase().includes(q) || (s.description || '').toLowerCase().includes(q)) : data.services;
      paintRows();
    } catch (err) {
      if (mySeq !== seq || !container.isConnected) return;
      region.innerHTML = `<div class="empty-state"><p>${esc(err.message)}</p></div>`;
    }
  }

  function openServiceModal(service = null) {
    openModal({
      title: service ? 'Изменение услуги' : 'Новая услуга',
      submitLabel: service ? 'Сохранить' : 'Добавить в прайс',
      body: `${field('Название услуги', `<input class="input" name="name" value="${esc(service?.name || '')}" placeholder="Замена масла в двигателе" maxlength="120">`)}
        ${field('Описание (необязательно)', `<textarea class="textarea" name="description" rows="2" maxlength="500" placeholder="Что входит в услугу">${esc(service?.description || '')}</textarea>`)}
        ${field('Цена, ₽', `<input class="input" name="price" type="number" min="0" step="0.01" value="${esc(service?.price ?? '')}" placeholder="1200">`)}`,
      onSubmit: async (data) => {
        const payload = { name: data.name, description: String(data.description || '').trim(), price: data.price };
        if (service) {
          await api.patch(`/services/${service.id}`, payload);
          toast('Услуга обновлена');
        } else {
          await api.post('/services', payload);
          toast('Услуга добавлена в прайс');
        }
        await load();
      },
    });
  }

  async function toggleService(id) {
    const service = services.find((s) => s.id === id);
    if (!service) return;
    try {
      await api.patch(`/services/${id}`, { is_active: !service.is_active });
      toast(service.is_active ? 'Услуга отключена — в новых заказах её не будет' : 'Услуга снова доступна');
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'new-service') return openServiceModal(null);
    if (btn.dataset.action === 'edit-service') {
      const s = services.find((x) => x.id === Number(btn.dataset.id));
      if (s) openServiceModal(s);
      return;
    }
    if (btn.dataset.action === 'toggle-service') return toggleService(Number(btn.dataset.id));
  });

  const searchInput = container.querySelector('#svc-search');
  const onSearch = debounce(() => {
    search = searchInput.value.trim();
    load();
  }, 250);
  searchInput.addEventListener('input', onSearch);

  const allCheckbox = container.querySelector('#svc-all');
  if (allCheckbox) {
    allCheckbox.addEventListener('change', () => {
      showAll = allCheckbox.checked;
      load();
    });
  }

  await load();
  return () => {
    seq++;
    onSearch.cancel();
  };
}
