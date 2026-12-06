// settings.js — Настройки (#/settings)
// Подключение, валюты, категории, позиции плана, магазины и партнёры, о приложении

import { getMeta, setMeta, put, getActiveData, addToOutbox, getOrderLineTypes, getSuppliers, DEFAULT_ORDER_LINE_TYPES, DEFAULT_NEED_CATEGORIES } from '../db.js';
import { ping, init, sync, scheduleSyncAfterChange, pushAllLocalData } from '../sync.js';
import { showToast } from './toast.js';
import { formatDateTime } from '../dates.js';
import { getCurrentHash, isCurrentRender, nextRenderSeq } from '../router.js';

/**
 * Отрисовать настройки
 * @param {HTMLElement} container
 * @param {number} [renderId]
 */
export async function renderSettings(container, renderId) {
  if (!container) return;
  const thisRender = renderId || nextRenderSeq();

  const scriptUrl = await getMeta('scriptUrl') || '';
  const token = await getMeta('token') || '';
  const data = await getActiveData();
  if (!isCurrentRender(thisRender)) return;
  if (getCurrentHash() !== '#/settings') return;

  const { settings } = data;
  const fragment = document.createDocumentFragment();

  // === Подключение ===
  fragment.appendChild(_sectionConnection(scriptUrl, token));

  // === Валюты ===
  const curSection = await _sectionCurrencies(settings, data);
  if (!isCurrentRender(thisRender)) return;
  fragment.appendChild(curSection);

  // === Категории ===
  fragment.appendChild(_sectionCategories(settings, container));

  // === Позиции плана заказа ===
  fragment.appendChild(_sectionOrderLineTypes(settings, data, container));

  // === Магазины и партнёры ===
  fragment.appendChild(_sectionSuppliers(settings, container));

  // === О приложении ===
  const aboutSection = await _sectionAbout();
  if (!isCurrentRender(thisRender)) return;
  if (getCurrentHash() !== '#/settings') return;
  fragment.appendChild(aboutSection);

  container.innerHTML = '';
  container.appendChild(fragment);
}

// ============================================================
//  ПОДКЛЮЧЕНИЕ
// ============================================================

function _sectionConnection(scriptUrl, token) {
  const section = _createSection('Подключение');

  // URL
  const urlGroup = _field('URL скрипта (Apps Script)', 'url', 'settingsUrl', {
    value: scriptUrl,
    placeholder: 'https://script.google.com/macros/s/.../exec'
  });
  section.appendChild(urlGroup);

  // Токен
  const tokenGroup = _field('Токен (API_TOKEN)', 'password', 'settingsToken', {
    value: token,
    placeholder: 'Секретный токен'
  });
  section.appendChild(tokenGroup);

  // Сохранить
  const saveBtn = _btn('Сохранить подключение', 'btn-primary', async () => {
    const u = section.querySelector('[name="settingsUrl"]').value.trim();
    const t = section.querySelector('[name="settingsToken"]').value.trim();
    if (!u || !t) { showToast('Заполните URL и токен'); return; }
    await setMeta('scriptUrl', u);
    await setMeta('token', t);
    showToast('Подключение сохранено');
  });
  section.appendChild(saveBtn);

  // Кнопки действий
  const btns = document.createElement('div');
  btns.className = 'settings-buttons';

  btns.appendChild(_btn('Проверить связь', 'btn-secondary', async (btn) => {
    await setMeta('scriptUrl', section.querySelector('[name="settingsUrl"]').value.trim());
    await setMeta('token', section.querySelector('[name="settingsToken"]').value.trim());
    btn.disabled = true; btn.textContent = 'Проверка...';
    try {
      const res = await ping();
      if (res && res.apiVersion >= 2) {
        showToast('✓ Связь установлена (скрипт актуален)');
      } else {
        showToast('⚠ Связь есть, но скрипт в Google устарел! Обновите Code.gs и опубликуйте новую версию', { duration: 6000 });
      }
    }
    catch (e) { showToast('✗ ' + e.message); }
    finally { btn.disabled = false; btn.textContent = 'Проверить связь'; }
  }));

  btns.appendChild(_btn('Инициализировать таблицу', 'btn-secondary', async (btn) => {
    await setMeta('scriptUrl', section.querySelector('[name="settingsUrl"]').value.trim());
    await setMeta('token', section.querySelector('[name="settingsToken"]').value.trim());
    btn.disabled = true; btn.textContent = 'Инициализация...';
    try {
      await init();
      await sync();
      showToast('✓ Таблица готова, данные синхронизированы');
    } catch (e) { showToast('✗ ' + e.message); }
    finally { btn.disabled = false; btn.textContent = 'Инициализировать таблицу'; }
  }));

  section.appendChild(btns);

  const uploadBtn = _btn('↑ Выгрузить все локальные данные в таблицу', 'btn-secondary w-full mt-8', async (btn) => {
    btn.disabled = true;
    btn.textContent = 'Выгрузка...';
    try {
      await pushAllLocalData();
      showToast('✓ Все локальные данные выгружены в таблицу');
    } catch (e) {
      showToast('✗ ' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '↑ Выгрузить все локальные данные в таблицу';
    }
  });
  section.appendChild(uploadBtn);

  return section;
}

// ============================================================
//  ВАЛЮТЫ
// ============================================================

async function _sectionCurrencies(settings, data) {
  const section = _createSection('Валюты');

  const baseCurrency = _sv(settings, 'base_currency', 'MDL');
  const currencies = _svJSON(settings, 'currencies', ['MDL', 'USD', 'EUR']);

  const baseInfo = document.createElement('div');
  baseInfo.className = 'setting-info';
  baseInfo.textContent = `Базовая валюта: ${baseCurrency} (нельзя изменить после создания данных)`;
  section.appendChild(baseInfo);

  // Список валют
  const curList = document.createElement('div');
  curList.className = 'settings-list';

  for (const cur of currencies) {
    const item = document.createElement('div');
    item.className = 'settings-list-item';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = cur;
    item.appendChild(nameSpan);

    if (cur === baseCurrency) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = 'базовая';
      item.appendChild(badge);
    } else {
      // Кнопка удаления (только если нет записей в этой валюте)
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon';
      delBtn.textContent = '✕';
      delBtn.setAttribute('aria-label', `Удалить ${cur}`);
      delBtn.addEventListener('click', async () => {
        // Проверяем наличие записей
        const hasOps = data.ops.some(o => o.currency === cur);
        const hasDebts = data.debts.some(d => d.currency === cur);
        const hasOrders = data.orders.some(o => o.currency === cur);
        if (hasOps || hasDebts || hasOrders) {
          showToast(`Нельзя удалить ${cur}: есть записи в этой валюте`);
          return;
        }
        if (!confirm(`Удалить валюту ${cur}?`)) return;
        const updated = currencies.filter(c => c !== cur);
        await _saveSetting(settings, 'currencies', JSON.stringify(updated));
        showToast(`${cur} удалена`);
        // Перерисовать, если всё ещё на странице настроек
        const container = document.getElementById('app-content');
        if (container && getCurrentHash() === '#/settings') renderSettings(container);
      });
      item.appendChild(delBtn);
    }

    // Режим курса
    const rateRecord = data.rates.find(r => r.currency === cur);
    if (rateRecord && cur !== baseCurrency) {
      const modeSpan = document.createElement('span');
      modeSpan.className = 'setting-info-inline';
      modeSpan.textContent = rateRecord.mode === 'manual' ? 'вручную' : 'авто';
      item.appendChild(modeSpan);
    }

    curList.appendChild(item);
  }
  section.appendChild(curList);

  // Добавить валюту
  const addRow = document.createElement('div');
  addRow.className = 'add-row';

  const addInput = document.createElement('input');
  addInput.type = 'text';
  addInput.placeholder = 'Код ISO (напр. GBP)';
  addInput.maxLength = 3;
  addInput.style.textTransform = 'uppercase';
  addRow.appendChild(addInput);

  addRow.appendChild(_btn('Добавить', 'btn-secondary', async () => {
    const code = addInput.value.trim().toUpperCase();
    if (!code || code.length < 2 || code.length > 3) {
      showToast('Введите код валюты (2-3 буквы)');
      return;
    }
    if (currencies.includes(code)) {
      showToast(`${code} уже добавлена`);
      return;
    }
    const updated = [...currencies, code];
    await _saveSetting(settings, 'currencies', JSON.stringify(updated));
    // Создаём запись в rates для новой валюты
    const newRate = { currency: code, rate_auto: '', rate_auto_at: '', rate_manual: '', mode: 'auto', source: '' };
    await put('rates', newRate);
    await addToOutbox({ sheet: 'rates', data: newRate });
    scheduleSyncAfterChange();
    showToast(`${code} добавлена`);
    const container = document.getElementById('app-content');
    if (container && getCurrentHash() === '#/settings') renderSettings(container);
  }));

  section.appendChild(addRow);
  return section;
}

// ============================================================
//  КАТЕГОРИИ
// ============================================================

function _sectionCategories(settings, pageContainer) {
  const section = _createSection('Категории');

  // Доходы
  const incomeTitle = document.createElement('h4');
  incomeTitle.textContent = 'Доходы';
  section.appendChild(incomeTitle);
  section.appendChild(_categoryList(settings, 'categories_income', pageContainer));

  // Расходы
  const expenseTitle = document.createElement('h4');
  expenseTitle.textContent = 'Расходы';
  section.appendChild(expenseTitle);
  section.appendChild(_categoryList(settings, 'categories_expense', pageContainer));

  // Надо купить (мастерская)
  const needsTitle = document.createElement('h4');
  needsTitle.textContent = 'Надо купить (мастерская)';
  section.appendChild(needsTitle);
  section.appendChild(_categoryList(settings, 'need_categories', pageContainer, DEFAULT_NEED_CATEGORIES));

  return section;
}

function _categoryList(settings, settingKey, pageContainer, fallback = []) {
  const categories = _svJSON(settings, settingKey, fallback);
  const wrapper = document.createElement('div');

  const list = document.createElement('div');
  list.className = 'chips-list';

  for (const cat of categories) {
    const chip = document.createElement('span');
    chip.className = 'chip chip-editable';
    chip.textContent = cat;

    // Долгое нажатие / клик → переименовать или скрыть
    chip.addEventListener('click', async () => {
      const action = prompt(
        `Категория: «${cat}»\n\nВведите новое имя для переименования,\nили оставьте пустым и нажмите OK чтобы удалить:`,
        cat
      );
      if (action === null) return; // Отмена

      let updated;
      if (action.trim() === '') {
        // Удаление
        if (!confirm(`Удалить категорию «${cat}»?`)) return;
        updated = categories.filter(c => c !== cat);
      } else if (action.trim() !== cat) {
        // Переименование
        updated = categories.map(c => c === cat ? action.trim() : c);
      } else {
        return; // Без изменений
      }

      await _saveSetting(settings, settingKey, JSON.stringify(updated));
      showToast('Категории обновлены');
      if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
    });

    list.appendChild(chip);
  }
  wrapper.appendChild(list);

  // Добавить категорию
  const addRow = document.createElement('div');
  addRow.className = 'add-row';

  const addInput = document.createElement('input');
  addInput.type = 'text';
  addInput.placeholder = 'Новая категория';
  addRow.appendChild(addInput);

  addRow.appendChild(_btn('Добавить', 'btn-secondary', async () => {
    const name = addInput.value.trim();
    if (!name) { showToast('Введите название'); return; }
    if (categories.includes(name)) { showToast('Уже существует'); return; }
    const updated = [...categories, name];
    await _saveSetting(settings, settingKey, JSON.stringify(updated));
    showToast(`«${name}» добавлена`);
    if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
  }));

  wrapper.appendChild(addRow);
  return wrapper;
}

// ============================================================
//  ПОЗИЦИИ ПЛАНА ЗАКАЗА
// ============================================================

function _sectionOrderLineTypes(settings, data, pageContainer) {
  const section = _createSection('Позиции плана заказа');
  const types = getOrderLineTypes(settings);

  const info = document.createElement('div');
  info.className = 'setting-info';
  info.textContent = 'Нажмите на позицию для переименования или удаления. Тип «Моя работа» не считается денежным расходом.';
  section.appendChild(info);

  const list = document.createElement('div');
  list.className = 'chips-list';

  for (const t of types) {
    const chip = document.createElement('span');
    chip.className = 'chip chip-editable';
    chip.textContent = t.name;

    chip.addEventListener('click', () => {
      _openEditOrderLineTypeDialog(t, types, settings, data, pageContainer);
    });

    list.appendChild(chip);
  }
  section.appendChild(list);

  // Добавить новую позицию плана
  const addRow = document.createElement('div');
  addRow.className = 'add-row';

  const addInput = document.createElement('input');
  addInput.type = 'text';
  addInput.placeholder = 'Например: Транспортные расходы';
  addRow.appendChild(addInput);

  addRow.appendChild(_btn('Добавить', 'btn-secondary', async () => {
    const name = addInput.value.trim();
    if (!name) {
      showToast('Введите название');
      return;
    }
    if (types.some(t => t.name.toLowerCase() === name.toLowerCase())) {
      showToast('Такой тип уже существует');
      return;
    }

    // Используем понятное имя как ключ (если не конфликтует со стандартным ключом)
    let key = name;
    const isReservedKey = DEFAULT_ORDER_LINE_TYPES.some(d => d.key === key) || types.some(t => t.key === key);
    if (isReservedKey) {
      key = `custom_${Date.now().toString(36)}`;
    }

    const updated = [...types, { key, name }];
    await _saveSetting(settings, 'order_line_types', JSON.stringify(updated));
    showToast(`«${name}» добавлена`);
    if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
  }));

  section.appendChild(addRow);
  return section;
}

function _openEditOrderLineTypeDialog(typeItem, allTypes, settings, data, pageContainer) {
  const isSystemLabor = typeItem.key === 'labor_own';

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Позиция плана заказа';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  const nameGroup = _field('Название', 'text', 'type-name', {
    value: typeItem.name,
    required: true
  });
  form.appendChild(nameGroup);
  dialog.appendChild(form);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons flex-col gap-8';

  const saveBtn = _btn('Сохранить', 'btn-primary', async () => {
    const newName = form.querySelector('[name="type-name"]').value.trim();
    if (!newName) {
      showToast('Введите название');
      return;
    }
    if (allTypes.some(t => t.key !== typeItem.key && t.name.toLowerCase() === newName.toLowerCase())) {
      showToast('Такое название уже используется');
      return;
    }

    const updated = allTypes.map(t => t.key === typeItem.key ? { ...t, name: newName } : t);
    await _saveSetting(settings, 'order_line_types', JSON.stringify(updated));
    showToast('Позиции плана обновлены');
    _closeModal(overlay);
    if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
  });
  btnGroup.appendChild(saveBtn);

  if (!isSystemLabor) {
    const delBtn = _btn('Удалить', 'btn-danger', async () => {
      const usedCount = (data.order_lines || []).filter(l => l.type === typeItem.key).length;
      const msg = usedCount > 0
        ? `Удалить «${typeItem.name}» из списка выбора?\n(В заказах уже есть ${usedCount} поз. с этим типом — они останутся на месте)`
        : `Удалить позицию плана «${typeItem.name}»?`;
      if (!confirm(msg)) return;

      const updated = allTypes.filter(t => t.key !== typeItem.key);
      if (updated.length === 0) {
        showToast('Нельзя удалить последний тип');
        return;
      }
      await _saveSetting(settings, 'order_line_types', JSON.stringify(updated));
      showToast(`«${typeItem.name}» удалена`);
      _closeModal(overlay);
      if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
    });
    btnGroup.appendChild(delBtn);
  } else {
    const sysNote = document.createElement('div');
    sysNote.className = 'setting-info text-center';
    sysNote.textContent = 'Системный тип: можно переименовать, но нельзя удалить.';
    btnGroup.appendChild(sysNote);
  }

  dialog.appendChild(btnGroup);
  overlay.appendChild(dialog);
  overlay.addEventListener('click', e => { if (e.target === overlay) _closeModal(overlay); });
  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

// ============================================================
//  МАГАЗИНЫ И ПАРТНЁРЫ
// ============================================================

function _sectionSuppliers(settings, pageContainer) {
  const section = _createSection('Магазины и партнёры');
  const suppliers = getSuppliers(settings);

  const info = document.createElement('div');
  info.className = 'setting-info';
  info.textContent = 'База магазинов и партнёров для выбора при добавлении материалов и услуг в заказ.';
  section.appendChild(info);

  const list = document.createElement('div');
  list.className = 'settings-list';

  if (suppliers.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'setting-info';
    empty.textContent = 'Список пока пуст. Добавьте первый магазин или партнёра.';
    list.appendChild(empty);
  } else {
    for (const sup of suppliers) {
      const item = document.createElement('div');
      item.className = 'settings-list-item supplier-list-item';

      const textWrap = document.createElement('div');
      textWrap.className = 'supplier-item-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'supplier-item-name';
      nameEl.textContent = sup.name;
      textWrap.appendChild(nameEl);

      const metaParts = [];
      if (sup.phone) metaParts.push(sup.phone);
      if (sup.note) metaParts.push(sup.note);
      if (metaParts.length > 0) {
        const subEl = document.createElement('div');
        subEl.className = 'supplier-item-meta';
        subEl.textContent = metaParts.join(' · ');
        textWrap.appendChild(subEl);
      }

      item.appendChild(textWrap);

      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'flex-row gap-4';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-icon';
      editBtn.textContent = '✎';
      editBtn.setAttribute('aria-label', `Редактировать ${sup.name}`);
      editBtn.addEventListener('click', () => {
        _openSupplierDialog(sup, suppliers, settings, pageContainer);
      });
      actionsWrap.appendChild(editBtn);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon';
      delBtn.textContent = '✕';
      delBtn.setAttribute('aria-label', `Удалить ${sup.name}`);
      delBtn.addEventListener('click', async () => {
        if (!confirm(`Удалить «${sup.name}» из справочника?`)) return;
        const updated = suppliers.filter(s => s.id !== sup.id);
        await _saveSetting(settings, 'suppliers', JSON.stringify(updated));
        showToast(`«${sup.name}» удалён`);
        if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
      });
      actionsWrap.appendChild(delBtn);

      item.appendChild(actionsWrap);
      list.appendChild(item);
    }
  }

  section.appendChild(list);

  const addBtn = _btn('+ Добавить магазин / партнёра', 'btn-secondary w-full mt-8', () => {
    _openSupplierDialog(null, suppliers, settings, pageContainer);
  });
  section.appendChild(addBtn);

  return section;
}

function _openSupplierDialog(supplier, allSuppliers, settings, pageContainer) {
  const isEdit = Boolean(supplier);

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = isEdit ? 'Редактировать магазин / партнёра' : 'Новый магазин / партнёр';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  form.appendChild(_field('Название *', 'text', 'sup-name', {
    value: isEdit ? supplier.name : '',
    placeholder: 'Например: Эпицентр, Мастер ДСП'
  }));
  form.appendChild(_field('Телефон / контакт', 'tel', 'sup-phone', {
    value: isEdit ? supplier.phone : '',
    placeholder: 'Необязательно'
  }));

  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const noteLabel = document.createElement('label');
  noteLabel.textContent = 'Примечание (адрес, скидка, профиль)';
  noteGroup.appendChild(noteLabel);
  const noteArea = document.createElement('textarea');
  noteArea.name = 'sup-note';
  noteArea.rows = 2;
  noteArea.placeholder = 'Необязательно';
  noteArea.value = isEdit ? (supplier.note || '') : '';
  noteGroup.appendChild(noteArea);
  form.appendChild(noteGroup);

  dialog.appendChild(form);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = _btn(isEdit ? 'Сохранить' : 'Добавить', 'btn-primary w-full', async () => {
    const name = form.querySelector('[name="sup-name"]').value.trim();
    const phone = form.querySelector('[name="sup-phone"]').value.trim();
    const note = form.querySelector('[name="sup-note"]').value.trim();

    if (!name) {
      showToast('Укажите название');
      return;
    }

    const dup = allSuppliers.some(s =>
      (!isEdit || s.id !== supplier.id) &&
      s.name.toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      showToast('Такой магазин или партнёр уже есть');
      return;
    }

    let updated;
    if (isEdit) {
      updated = allSuppliers.map(s =>
        s.id === supplier.id ? { ...s, name, phone, note } : s
      );
    } else {
      updated = [
        ...allSuppliers,
        { id: crypto.randomUUID(), name, phone, note }
      ];
    }

    await _saveSetting(settings, 'suppliers', JSON.stringify(updated));
    showToast(isEdit ? 'Данные обновлены' : `«${name}» добавлен`);
    _closeModal(overlay);
    if (getCurrentHash() === '#/settings') renderSettings(pageContainer);
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(btnGroup);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', e => { if (e.target === overlay) _closeModal(overlay); });
  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

function _closeModal(overlay) {
  overlay.classList.remove('visible');
  setTimeout(() => overlay.remove(), 300);
}

// ============================================================
//  О ПРИЛОЖЕНИИ
// ============================================================

async function _sectionAbout() {
  const section = _createSection('О приложении');

  const ver = document.createElement('div');
  ver.className = 'setting-info';
  ver.textContent = 'Версия: 1.0.0';
  section.appendChild(ver);

  const since = await getMeta('since');
  const syncInfo = document.createElement('div');
  syncInfo.className = 'setting-info';
  syncInfo.textContent = since
    ? `Последняя синхронизация: ${formatDateTime(since)}`
    : 'Синхронизация не проводилась';
  section.appendChild(syncInfo);

  return section;
}

// ============================================================
//  УТИЛИТЫ
// ============================================================

function _createSection(title) {
  const s = document.createElement('div');
  s.className = 'settings-section';
  const h = document.createElement('h3');
  h.className = 'section-title';
  h.textContent = title;
  s.appendChild(h);
  return s;
}

function _field(label, type, name, attrs = {}) {
  const g = document.createElement('div');
  g.className = 'form-group';
  const l = document.createElement('label');
  l.textContent = label;
  g.appendChild(l);
  const i = document.createElement('input');
  i.type = type;
  i.name = name;
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
  g.appendChild(i);
  return g;
}

function _btn(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ${cls}`;
  b.textContent = text;
  b.addEventListener('click', () => onClick(b));
  return b;
}

function _sv(settings, key, def) {
  const s = settings.find(s => s.key === key);
  return s ? s.value : def;
}

function _svJSON(settings, key, def) {
  const s = settings.find(s => s.key === key);
  if (!s) return def;
  try { return JSON.parse(s.value); }
  catch { return def; }
}

async function _saveSetting(settings, key, value) {
  const record = { key, value };
  await put('settings', record);
  await addToOutbox({ sheet: 'settings', data: record });
  scheduleSyncAfterChange();
  // Обновляем в массиве settings тоже
  const existing = settings.find(s => s.key === key);
  if (existing) existing.value = value;
  else settings.push(record);
}
