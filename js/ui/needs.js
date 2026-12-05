// needs.js — Страница «Надо купить» (#/needs)
// Список покупок для мастерской: инструменты, расходники, электрика, сантехника, еда и т.д.

import { getActiveData, put, addToOutbox, getNeedCategories, getSuppliers } from '../db.js';
import { scheduleSyncAfterChange } from '../sync.js';
import { getCurrentHash, isCurrentRender, nextRenderSeq } from '../router.js';
import { showToast } from './toast.js';
import { formatDate, compareDatesDesc } from '../dates.js';
import { openForm } from './form.js';

let currentStatusFilter = 'pending'; // 'pending' | 'bought'
let currentCategoryFilter = 'all';

/**
 * Проверить, является ли позиция закрытой (купленной)
 */
export function isNeedClosed(item) {
  return item && (item.status === 'bought_expense' || item.status === 'bought_no_expense');
}

/**
 * Сгруппировать и отфильтровать список «Надо купить» (экспортируется для тестов)
 */
export function groupWorkshopNeeds(needs = [], settings = [], { statusFilter = 'pending', categoryFilter = 'all' } = {}) {
  const configuredCats = getNeedCategories(settings);

  const active = needs.filter(n => n && n.deleted !== true && String(n.deleted).toUpperCase() !== 'TRUE');
  const pendingItems = active.filter(n => !isNeedClosed(n));
  const boughtItems = active.filter(n => isNeedClosed(n));

  let list = statusFilter === 'bought' ? boughtItems : pendingItems;
  if (categoryFilter && categoryFilter !== 'all') {
    list = list.filter(n => String(n.category || 'Прочее') === categoryFilter);
  }

  if (statusFilter === 'bought') {
    list = [...list].sort((a, b) => compareDatesDesc(a.closed_at || a.updated_at, b.closed_at || b.updated_at));
  } else {
    list = [...list].sort((a, b) => compareDatesDesc(a.created_at, b.created_at));
  }

  const grouped = {};
  for (const item of list) {
    const cat = String(item.category || 'Прочее').trim() || 'Прочее';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(item);
  }

  const extraCats = Object.keys(grouped).filter(c => !configuredCats.includes(c));
  const orderedCategories = [...configuredCats, ...extraCats].filter(c => grouped[c] && grouped[c].length > 0);

  return {
    pendingCount: pendingItems.length,
    boughtCount: boughtItems.length,
    configuredCats,
    orderedCategories,
    grouped,
    filteredItems: list
  };
}

/**
 * Сформировать текст списка «Надо купить» для отправки в WhatsApp
 */
export function formatNeedsWhatsAppText(orderedCategories, grouped) {
  const lines = [];
  lines.push('🛒 *Надо купить (мастерская)*');
  lines.push('──────────────────────');

  let count = 0;
  for (const cat of orderedCategories) {
    const items = grouped[cat];
    if (!items || items.length === 0) continue;
    lines.push('');
    lines.push(`*📌 ${cat}:*`);
    for (const item of items) {
      count++;
      const qtyPart = item.qty ? ` — ${item.qty}` : '';
      const supPart = item.supplier ? ` · 🏪 ${item.supplier}` : '';
      lines.push(`▫️ *${item.name}*${qtyPart}${supPart}`);
      if (item.note && String(item.note).trim()) {
        lines.push(`   💬 _${String(item.note).trim()}_`);
      }
    }
  }

  lines.push('');
  lines.push('──────────────────────');
  lines.push(`Всего позиций: ${count}`);
  return lines.join('\n');
}

/**
 * Отрисовать страницу «Надо купить»
 */
export async function renderNeeds(container, renderId) {
  if (!container) return;
  const thisRender = renderId || nextRenderSeq();

  try {
    const data = await getActiveData();
    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/needs') return;

    const { needs = [], settings = [] } = data;
    const {
      pendingCount,
      boughtCount,
      configuredCats,
      orderedCategories,
      grouped,
      filteredItems
    } = groupWorkshopNeeds(needs, settings, {
      statusFilter: currentStatusFilter,
      categoryFilter: currentCategoryFilter
    });

    const fragment = document.createDocumentFragment();

    // === Панель управления ===
    const controlRow = document.createElement('div');
    controlRow.className = 'orders-control-row';

    const statusChips = document.createElement('div');
    statusChips.className = 'chips-row';

    const pendingChip = document.createElement('button');
    pendingChip.type = 'button';
    pendingChip.className = 'chip' + (currentStatusFilter === 'pending' ? ' active' : '');
    pendingChip.textContent = `Купить (${pendingCount})`;
    pendingChip.addEventListener('click', () => {
      currentStatusFilter = 'pending';
      renderNeeds(container);
    });
    statusChips.appendChild(pendingChip);

    const boughtChip = document.createElement('button');
    boughtChip.type = 'button';
    boughtChip.className = 'chip' + (currentStatusFilter === 'bought' ? ' active' : '');
    boughtChip.textContent = `Куплено (${boughtCount})`;
    boughtChip.addEventListener('click', () => {
      currentStatusFilter = 'bought';
      renderNeeds(container);
    });
    statusChips.appendChild(boughtChip);

    controlRow.appendChild(statusChips);

    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'flex-row gap-8 align-center';

    if (currentStatusFilter === 'pending' && filteredItems.length > 0) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-sm';
      copyBtn.textContent = '📋';
      copyBtn.title = 'Скопировать список для WhatsApp';
      copyBtn.setAttribute('aria-label', 'Скопировать список');
      copyBtn.addEventListener('click', async () => {
        const text = formatNeedsWhatsAppText(orderedCategories, grouped);
        const ok = await _copyToClipboard(text);
        showToast(ok ? 'Список скопирован!' : 'Не удалось скопировать');
      });
      actionsGroup.appendChild(copyBtn);
    }

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary btn-sm';
    addBtn.textContent = '+ Добавить';
    addBtn.addEventListener('click', () => {
      _openNeedDialog(null, settings, container);
    });
    actionsGroup.appendChild(addBtn);

    controlRow.appendChild(actionsGroup);
    fragment.appendChild(controlRow);

    // === Фильтр по категории ===
    const allUsedCats = [...new Set([
      ...configuredCats,
      ...needs.map(n => String(n.category || 'Прочее').trim()).filter(Boolean)
    ])];

    const filterBar = document.createElement('div');
    filterBar.className = 'needs-filter-bar mb-12';

    const catSelect = document.createElement('select');
    catSelect.className = 'needs-cat-select';
    catSelect.setAttribute('aria-label', 'Фильтр по категории');

    const optAll = document.createElement('option');
    optAll.value = 'all';
    optAll.textContent = 'Все категории';
    catSelect.appendChild(optAll);

    for (const cat of allUsedCats) {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      if (currentCategoryFilter === cat) opt.selected = true;
      catSelect.appendChild(opt);
    }

    catSelect.addEventListener('change', () => {
      currentCategoryFilter = catSelect.value;
      renderNeeds(container);
    });
    filterBar.appendChild(catSelect);
    fragment.appendChild(filterBar);

    // === Список позиций ===
    const listWrap = document.createElement('div');
    listWrap.className = 'needs-list';

    if (filteredItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'card text-center p-16';
      const emptyText = document.createElement('p');
      emptyText.className = 'placeholder-text';
      emptyText.textContent = currentStatusFilter === 'pending'
        ? 'Список покупок пуст. Нажмите «+ Добавить», чтобы ничего не забыть купить для мастерской.'
        : 'Пока нет купленных позиций.';
      empty.appendChild(emptyText);
      listWrap.appendChild(empty);
    } else if (currentStatusFilter === 'bought') {
      for (const item of filteredItems) {
        listWrap.appendChild(_createNeedCard(item, settings, data, container));
      }
    } else {
      for (const cat of orderedCategories) {
        const catItems = grouped[cat];
        if (!catItems || catItems.length === 0) continue;

        const catTitle = document.createElement('div');
        catTitle.className = 'plan-group-title';
        catTitle.textContent = `${cat} (${catItems.length})`;
        listWrap.appendChild(catTitle);

        for (const item of catItems) {
          listWrap.appendChild(_createNeedCard(item, settings, data, container));
        }
      }
    }

    fragment.appendChild(listWrap);

    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/needs') return;

    container.innerHTML = '';
    container.appendChild(fragment);
  } catch (err) {
    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/needs') return;
    console.error('Ошибка отрисовки «Надо купить»:', err);
    container.innerHTML = '';
    const errEl = document.createElement('p');
    errEl.className = 'placeholder-text';
    errEl.textContent = 'Ошибка загрузки данных';
    container.appendChild(errEl);
  }
}

/**
 * Карточка позиции в «Надо купить»
 */
function _createNeedCard(item, settings, data, pageContainer) {
  const closed = isNeedClosed(item);
  const card = document.createElement('div');
  card.className = 'need-card card' + (closed ? ' is-closed' : '');

  // Верхняя часть (кликабельная — открывает редактирование)
  const body = document.createElement('div');
  body.className = 'need-card-body';
  body.addEventListener('click', () => {
    _openNeedDialog(item, settings, pageContainer);
  });

  const topRow = document.createElement('div');
  topRow.className = 'need-card-top';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'need-card-title-wrap';

  const nameEl = document.createElement('span');
  nameEl.className = 'need-card-name';
  nameEl.textContent = item.name || 'Без названия';
  titleWrap.appendChild(nameEl);

  if (item.qty) {
    const qtyBadge = document.createElement('span');
    qtyBadge.className = 'badge';
    qtyBadge.textContent = String(item.qty);
    titleWrap.appendChild(qtyBadge);
  }

  if (item.supplier) {
    const supBadge = document.createElement('span');
    supBadge.className = 'plan-supplier-tag';
    supBadge.textContent = `🏪 ${item.supplier}`;
    titleWrap.appendChild(supBadge);
  }

  topRow.appendChild(titleWrap);

  // Кнопка быстрого удаления
  const delIconBtn = document.createElement('button');
  delIconBtn.type = 'button';
  delIconBtn.className = 'btn-icon need-del-btn';
  delIconBtn.textContent = '✕';
  delIconBtn.title = 'Удалить';
  delIconBtn.setAttribute('aria-label', `Удалить ${item.name}`);
  delIconBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    await _deleteNeed(item, pageContainer);
  });
  topRow.appendChild(delIconBtn);

  body.appendChild(topRow);

  // Подстрока (категория в закрытом виде / примечание / дата)
  const metaParts = [];
  if (closed && item.category) metaParts.push(item.category);
  if (closed) {
    metaParts.push(item.status === 'bought_expense' ? '💳 В расходах' : '✓ Без расходов');
    if (item.closed_at) metaParts.push(formatDate(item.closed_at.slice(0, 10)));
  } else if (item.created_at) {
    metaParts.push(`Добавлено ${formatDate(item.created_at.slice(0, 10))}`);
  }

  if (metaParts.length > 0) {
    const metaEl = document.createElement('div');
    metaEl.className = 'need-card-meta';
    metaEl.textContent = metaParts.join(' · ');
    body.appendChild(metaEl);
  }

  if (item.note && String(item.note).trim()) {
    const noteEl = document.createElement('div');
    noteEl.className = 'need-card-note';
    noteEl.textContent = `💬 ${String(item.note).trim()}`;
    body.appendChild(noteEl);
  }

  card.appendChild(body);

  // Кнопки закрытия / возврата
  const actions = document.createElement('div');
  actions.className = 'need-card-actions';

  if (!closed) {
    // 1. Купил — добавить к расходам
    const buyExpenseBtn = document.createElement('button');
    buyExpenseBtn.type = 'button';
    buyExpenseBtn.className = 'btn btn-primary btn-sm need-act-btn';
    buyExpenseBtn.textContent = '💳 Купил (в расходы)';
    buyExpenseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      _closeNeedWithExpense(item, settings, pageContainer);
    });
    actions.appendChild(buyExpenseBtn);

    // 2. Купил — не добавлять к расходам
    const buyNoExpenseBtn = document.createElement('button');
    buyNoExpenseBtn.type = 'button';
    buyNoExpenseBtn.className = 'btn btn-secondary btn-sm need-act-btn';
    buyNoExpenseBtn.textContent = '✓ Купил (без расх.)';
    buyNoExpenseBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await _closeNeedWithoutExpense(item, pageContainer);
    });
    actions.appendChild(buyNoExpenseBtn);
  } else {
    // Вернуть в список «Надо купить»
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'btn btn-secondary btn-sm need-act-btn';
    restoreBtn.textContent = '↩ Вернуть в список';
    restoreBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      item.status = 'pending';
      item.closed_at = '';
      item.op_id = '';
      item.updated_at = new Date().toISOString();
      await put('needs', item);
      await addToOutbox({ sheet: 'needs', data: item });
      scheduleSyncAfterChange();
      showToast('Возвращено в список покупок');
      renderNeeds(pageContainer);
    });
    actions.appendChild(restoreBtn);
  }

  card.appendChild(actions);
  return card;
}

/**
 * Закрыть позицию с добавлением расхода через форму
 */
function _closeNeedWithExpense(item, settings, pageContainer) {
  // Пытаемся подобрать подходящую категорию расходов (например, «Инструмент» -> «инструмент»)
  let matchedExpenseCat = '';
  try {
    const expRow = settings.find(s => s.key === 'categories_expense');
    const expCats = expRow ? JSON.parse(expRow.value) : [];
    const needCatLower = String(item.category || '').trim().toLowerCase();
    const exact = expCats.find(c => String(c).toLowerCase() === needCatLower);
    if (exact) {
      matchedExpenseCat = exact;
    } else if (needCatLower === 'расходники' || needCatLower === 'электрика' || needCatLower === 'сантехника') {
      const mat = expCats.find(c => String(c).toLowerCase() === 'материалы');
      if (mat) matchedExpenseCat = mat;
    }
  } catch (_) {}

  const prevState = {
    status: item.status,
    closed_at: item.closed_at || '',
    op_id: item.op_id || ''
  };

  openForm('expense', {
    purpose: item.qty ? `${item.name} (${item.qty})` : item.name,
    counterparty: item.supplier || '',
    category: matchedExpenseCat,
    note: item.note || '',
    hideSaveMore: true,
    onSave: async (opRecord) => {
      const now = new Date().toISOString();
      item.status = 'bought_expense';
      item.op_id = opRecord.id;
      item.closed_at = now;
      item.updated_at = now;
      await put('needs', item);
      await addToOutbox({ sheet: 'needs', data: item });
    },
    onUndo: async () => {
      item.status = prevState.status || 'pending';
      item.closed_at = prevState.closed_at;
      item.op_id = prevState.op_id;
      item.updated_at = new Date().toISOString();
      await put('needs', item);
      await addToOutbox({ sheet: 'needs', data: item });
    }
  });
}

/**
 * Закрыть позицию без добавления в расходы
 */
async function _closeNeedWithoutExpense(item, pageContainer) {
  const now = new Date().toISOString();
  item.status = 'bought_no_expense';
  item.closed_at = now;
  item.op_id = '';
  item.updated_at = now;

  await put('needs', item);
  await addToOutbox({ sheet: 'needs', data: item });
  scheduleSyncAfterChange();
  showToast('Куплено (без расходов)');
  renderNeeds(pageContainer);
}

/**
 * Мягко удалить позицию
 */
async function _deleteNeed(item, pageContainer) {
  if (!confirm(`Удалить «${item.name}» из списка?`)) return;
  item.deleted = true;
  item.updated_at = new Date().toISOString();

  await put('needs', item);
  await addToOutbox({ sheet: 'needs', data: item });
  scheduleSyncAfterChange();
  showToast('Позиция удалена');
  renderNeeds(pageContainer);
}

/**
 * Диалог добавления / редактирования позиции «Надо купить»
 */
function _openNeedDialog(existingItem, settings, pageContainer) {
  const isEdit = Boolean(existingItem);
  const categories = getNeedCategories(settings);
  const suppliers = getSuppliers(settings);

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
  title.textContent = isEdit ? 'Редактировать покупку' : 'Что надо купить';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  // Категория
  const catGroup = document.createElement('div');
  catGroup.className = 'form-group';
  const catLabel = document.createElement('label');
  catLabel.textContent = 'Категория';
  catGroup.appendChild(catLabel);

  const catSelect = document.createElement('select');
  catSelect.name = 'need-category';
  const defaultCat = isEdit
    ? (existingItem.category || categories[0])
    : (currentCategoryFilter !== 'all' ? currentCategoryFilter : categories[0]);

  const catList = categories.includes(defaultCat) || !defaultCat
    ? categories
    : [...categories, defaultCat];

  for (const c of catList) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    if (c === defaultCat) opt.selected = true;
    catSelect.appendChild(opt);
  }
  catGroup.appendChild(catSelect);
  form.appendChild(catGroup);

  // Название
  form.appendChild(_fieldGroup('Что купить *', 'text', 'need-name', {
    value: isEdit ? (existingItem.name || '') : '',
    placeholder: 'Например: Свёрла по металлу, чай, изолента',
    required: true
  }));

  // Количество
  form.appendChild(_fieldGroup('Количество', 'text', 'need-qty', {
    value: isEdit ? (existingItem.qty || '') : '',
    placeholder: 'Например: 2 шт, 1 уп (необязательно)'
  }));

  // Магазин / партнёр
  const supGroup = document.createElement('div');
  supGroup.className = 'form-group';
  const supLabel = document.createElement('label');
  supLabel.textContent = 'Магазин / партнёр';
  supGroup.appendChild(supLabel);

  const supSelect = document.createElement('select');
  supSelect.name = 'need-supplier';
  const noSup = document.createElement('option');
  noSup.value = '';
  noSup.textContent = suppliers.length > 0 ? '— не выбран —' : '— не выбран (добавьте в Настройках) —';
  supSelect.appendChild(noSup);

  const curSup = isEdit ? String(existingItem.supplier || '').trim() : '';
  let foundSup = false;
  for (const s of suppliers) {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.phone ? `${s.name} (${s.phone})` : s.name;
    if (curSup && s.name === curSup) {
      opt.selected = true;
      foundSup = true;
    }
    supSelect.appendChild(opt);
  }
  if (curSup && !foundSup) {
    const opt = document.createElement('option');
    opt.value = curSup;
    opt.textContent = curSup;
    opt.selected = true;
    supSelect.appendChild(opt);
  }
  supGroup.appendChild(supSelect);
  form.appendChild(supGroup);

  // Примечание
  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const noteLabel = document.createElement('label');
  noteLabel.textContent = 'Примечание';
  noteGroup.appendChild(noteLabel);
  const noteArea = document.createElement('textarea');
  noteArea.name = 'need-note';
  noteArea.rows = 2;
  noteArea.placeholder = 'Модель, размер, детали';
  noteArea.value = isEdit ? (existingItem.note || '') : '';
  noteGroup.appendChild(noteArea);
  form.appendChild(noteGroup);

  dialog.appendChild(form);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons flex-col gap-8';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = isEdit ? 'Сохранить' : 'Добавить в список';
  saveBtn.addEventListener('click', async () => {
    const name = form.querySelector('[name="need-name"]').value.trim();
    const category = catSelect.value;
    const qty = form.querySelector('[name="need-qty"]').value.trim();
    const supplier = supSelect.value;
    const note = noteArea.value.trim();

    if (!name) {
      showToast('Укажите, что нужно купить');
      return;
    }

    const now = new Date().toISOString();
    const record = isEdit
      ? {
          ...existingItem,
          name,
          category,
          qty,
          supplier,
          note,
          updated_at: now
        }
      : {
          id: crypto.randomUUID(),
          name,
          category,
          qty,
          supplier,
          note,
          status: 'pending',
          op_id: '',
          closed_at: '',
          created_at: now,
          updated_at: now,
          deleted: false
        };

    await put('needs', record);
    await addToOutbox({ sheet: 'needs', data: record });
    scheduleSyncAfterChange();

    showToast(isEdit ? 'Позиция обновлена' : 'Добавлено в список');
    _closeModal(overlay);
    renderNeeds(pageContainer);
  });
  btnGroup.appendChild(saveBtn);

  if (isEdit) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Удалить';
    delBtn.addEventListener('click', async () => {
      await _deleteNeed(existingItem, pageContainer);
      _closeModal(overlay);
    });
    btnGroup.appendChild(delBtn);
  }

  dialog.appendChild(btnGroup);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');

  if (!isEdit) {
    setTimeout(() => {
      const nameInput = form.querySelector('[name="need-name"]');
      if (nameInput) nameInput.focus();
    }, 250);
  }
}

function _closeModal(overlay) {
  overlay.classList.remove('visible');
  setTimeout(() => overlay.remove(), 300);
}

function _fieldGroup(label, type, name, attrs = {}) {
  const g = document.createElement('div');
  g.className = 'form-group';
  const l = document.createElement('label');
  l.textContent = label;
  g.appendChild(l);
  const i = document.createElement('input');
  i.type = type;
  i.name = name;
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'required') i.required = v;
    else if (k === 'value') i.value = v;
    else i.setAttribute(k, v);
  }
  g.appendChild(i);
  return g;
}

async function _copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (_) {
    ok = false;
  }
  ta.remove();
  return ok;
}
