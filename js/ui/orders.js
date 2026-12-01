// orders.js — Раздел «Заказы» (#/orders и #/orders/:id)
// Список заказов, фильтры, создание, карточка заказа, план/факт, позиции, завершение с долгом

import { getActiveData, put, addToOutbox, getAll, getOrderLineTypes, getOrderLineTypeName, getSuppliers } from '../db.js';
import { calcOrderSummary } from '../calc.js';
import { scheduleSyncAfterChange } from '../sync.js';
import { navigate, getCurrentHash, isCurrentRender, nextRenderSeq } from '../router.js';
import { showToast } from './toast.js';
import { formatDate, isDateBeforeToday, compareDatesDesc, getTodayDateString } from '../dates.js';
import { openForm } from './form.js';

const fmtAmount = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const STATUS_NAMES = {
  planned: 'Запланирован',
  in_progress: 'В работе',
  done: 'Завершён',
  cancelled: 'Отменён'
};

const STATUS_BADGES = {
  planned: 'badge',
  in_progress: 'badge badge-warning',
  done: 'badge badge-income',
  cancelled: 'badge text-secondary'
};

// Состояние фильтра списка заказов: 'active' | 'done' | 'all'
let currentOrderFilter = 'active';

// Режим выбора заказов для списка закупок
let purchaseSelectMode = false;
let selectedOrderIds = new Set();

// ============================================================
//  1. СПИСОК ЗАКАЗОВ (#/orders)
// ============================================================

/**
 * Отрисовать список заказов
 * @param {HTMLElement} container
 * @param {number} [renderId]
 */
export async function renderOrders(container, renderId) {
  if (!container) return;
  const thisRender = renderId || nextRenderSeq();

  try {
    const data = await getActiveData();
    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/orders') return;

    const { orders, order_lines, ops, rates, settings } = data;
    const baseCurrency = _getSetting(settings, 'base_currency', 'MDL');

    const fragment = document.createDocumentFragment();

    // === Панель управления: Фильтр и кнопки «Закупки», «+ Новый заказ» ===
    const controlRow = document.createElement('div');
    controlRow.className = 'orders-control-row';

    const filterGroup = document.createElement('div');
    filterGroup.className = 'chips-row';

    const activeChip = document.createElement('button');
    activeChip.type = 'button';
    activeChip.className = 'chip' + (currentOrderFilter === 'active' ? ' active' : '');
    activeChip.textContent = 'Активные';
    activeChip.addEventListener('click', () => {
      currentOrderFilter = 'active';
      renderOrders(container);
    });
    filterGroup.appendChild(activeChip);

    const doneChip = document.createElement('button');
    doneChip.type = 'button';
    doneChip.className = 'chip' + (currentOrderFilter === 'done' ? ' active' : '');
    doneChip.textContent = 'Завершённые';
    doneChip.addEventListener('click', () => {
      currentOrderFilter = 'done';
      renderOrders(container);
    });
    filterGroup.appendChild(doneChip);

    const allChip = document.createElement('button');
    allChip.type = 'button';
    allChip.className = 'chip' + (currentOrderFilter === 'all' ? ' active' : '');
    allChip.textContent = 'Все';
    allChip.addEventListener('click', () => {
      currentOrderFilter = 'all';
      renderOrders(container);
    });
    filterGroup.appendChild(allChip);

    controlRow.appendChild(filterGroup);

    const actionsGroup = document.createElement('div');
    actionsGroup.className = 'flex-row gap-8 align-center';

    const purchaseBtn = document.createElement('button');
    purchaseBtn.type = 'button';
    purchaseBtn.className = 'btn btn-secondary btn-sm';
    purchaseBtn.textContent = '🛒 Закупки';
    purchaseBtn.title = 'Сформировать общий список закупок';
    purchaseBtn.addEventListener('click', () => {
      purchaseSelectMode = true;
      selectedOrderIds.clear();
      renderOrders(container);
    });
    actionsGroup.appendChild(purchaseBtn);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary btn-sm';
    addBtn.textContent = '+ Заказ';
    addBtn.addEventListener('click', () => {
      _openNewOrderDialog(settings, data, container);
    });
    actionsGroup.appendChild(addBtn);

    controlRow.appendChild(actionsGroup);
    fragment.appendChild(controlRow);

    // === Фильтрация заказов ===
    let filteredOrders = [...orders];
    if (currentOrderFilter === 'active') {
      filteredOrders = filteredOrders.filter(o => o.status === 'planned' || o.status === 'in_progress');
    } else if (currentOrderFilter === 'done') {
      filteredOrders = filteredOrders.filter(o => o.status === 'done' || o.status === 'cancelled');
    }

    // === Панель режима выбора для закупок ===
    if (purchaseSelectMode) {
      const selBar = document.createElement('div');
      selBar.className = 'purchase-select-bar card mb-12';

      const selInfo = document.createElement('div');
      selInfo.className = 'purchase-select-info';

      const selTitle = document.createElement('div');
      selTitle.className = 'font-bold font-sm';
      selTitle.textContent = 'Выбор заказов для закупок';
      selInfo.appendChild(selTitle);

      const selCount = document.createElement('div');
      selCount.className = 'text-secondary font-xs';
      selCount.textContent = `Выбрано: ${selectedOrderIds.size} из ${filteredOrders.length}`;
      selInfo.appendChild(selCount);
      selBar.appendChild(selInfo);

      const selActions = document.createElement('div');
      selActions.className = 'flex-row gap-8';

      // Выбрать все / снять все
      const allSelected = filteredOrders.length > 0 && filteredOrders.every(o => selectedOrderIds.has(o.id));
      const toggleAllBtn = document.createElement('button');
      toggleAllBtn.type = 'button';
      toggleAllBtn.className = 'btn btn-secondary btn-sm';
      toggleAllBtn.textContent = allSelected ? 'Снять все' : 'Все';
      toggleAllBtn.addEventListener('click', () => {
        if (allSelected) {
          selectedOrderIds.clear();
        } else {
          filteredOrders.forEach(o => selectedOrderIds.add(o.id));
        }
        renderOrders(container);
      });
      selActions.appendChild(toggleAllBtn);

      // Кнопка отмены
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary btn-sm';
      cancelBtn.textContent = 'Отмена';
      cancelBtn.addEventListener('click', () => {
        purchaseSelectMode = false;
        selectedOrderIds.clear();
        renderOrders(container);
      });
      selActions.appendChild(cancelBtn);

      // Кнопка Сформировать
      const buildBtn = document.createElement('button');
      buildBtn.type = 'button';
      buildBtn.className = 'btn btn-primary btn-sm';
      buildBtn.textContent = `Сформировать (${selectedOrderIds.size})`;
      if (selectedOrderIds.size === 0) buildBtn.disabled = true;
      buildBtn.addEventListener('click', () => {
        const chosen = orders.filter(o => selectedOrderIds.has(o.id));
        if (chosen.length === 0) {
          showToast('Выберите хотя бы один заказ');
          return;
        }
        _openPurchaseListDialog(chosen, data, container);
      });
      selActions.appendChild(buildBtn);

      selBar.appendChild(selActions);
      fragment.appendChild(selBar);
    }

    // Сортировка: сначала просроченные активные, затем по дате создания / начала (свежие сверху)
    filteredOrders.sort((a, b) => {
      const aIsActive = (a.status === 'planned' || a.status === 'in_progress');
      const bIsActive = (b.status === 'planned' || b.status === 'in_progress');
      const aOverdue = aIsActive && isDateBeforeToday(a.due_date);
      const bOverdue = bIsActive && isDateBeforeToday(b.due_date);
      if (aOverdue && !bOverdue) return -1;
      if (!aOverdue && bOverdue) return 1;
      return compareDatesDesc(a.start_date || a.created_at, b.start_date || b.created_at);
    });

    // === Список карточек заказов ===
    const list = document.createElement('div');
    list.className = 'orders-list';

    if (filteredOrders.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'placeholder-text';
      empty.textContent = currentOrderFilter === 'active'
        ? 'Нет активных заказов'
        : (currentOrderFilter === 'done' ? 'Нет завершённых заказов' : 'Заказов пока нет');
      list.appendChild(empty);
    } else {
      const onToggle = (orderId) => {
        if (selectedOrderIds.has(orderId)) {
          selectedOrderIds.delete(orderId);
        } else {
          selectedOrderIds.add(orderId);
        }
        renderOrders(container);
      };

      for (const order of filteredOrders) {
        list.appendChild(_createOrderListItem(
          order,
          order_lines,
          ops,
          rates,
          baseCurrency,
          purchaseSelectMode,
          selectedOrderIds.has(order.id),
          onToggle
        ));
      }
    }

    fragment.appendChild(list);

    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/orders') return;

    container.innerHTML = '';
    container.appendChild(fragment);

  } catch (err) {
    if (!isCurrentRender(thisRender)) return;
    if (getCurrentHash() !== '#/orders') return;
    console.error('Ошибка отрисовки заказов:', err);
    container.innerHTML = '';
    const errEl = document.createElement('p');
    errEl.className = 'placeholder-text';
    errEl.textContent = 'Ошибка загрузки данных';
    container.appendChild(errEl);
  }
}

/**
 * Карточка заказа в списке
 */
function _createOrderListItem(order, orderLines, ops, rates, baseCurrency, isSelectMode = false, isSelected = false, onToggle = null) {
  const item = document.createElement('div');
  item.className = 'order-item card' + (isSelected ? ' order-item-selected' : '');

  const summary = calcOrderSummary(order, orderLines, ops, rates, baseCurrency);
  const cur = order.currency;
  const price = parseFloat(order.price) || 0;
  const isOverdue = (order.status === 'planned' || order.status === 'in_progress') && isDateBeforeToday(order.due_date);

  // 1. Верхняя строка: Название + статус
  const topRow = document.createElement('div');
  topRow.className = 'order-top-row';

  if (isSelectMode) {
    const checkEl = document.createElement('div');
    checkEl.className = 'order-checkbox' + (isSelected ? ' checked' : '');
    checkEl.innerHTML = isSelected ? '✓' : '';
    topRow.appendChild(checkEl);
  }

  const titleEl = document.createElement('span');
  titleEl.className = 'order-title';
  titleEl.textContent = order.name || 'Без названия';
  topRow.appendChild(titleEl);

  const badgeEl = document.createElement('span');
  badgeEl.className = STATUS_BADGES[order.status] || 'badge';
  badgeEl.textContent = STATUS_NAMES[order.status] || order.status;
  topRow.appendChild(badgeEl);

  item.appendChild(topRow);

  // Клиент
  const clientEl = document.createElement('div');
  clientEl.className = 'order-client';
  clientEl.textContent = order.client ? `Клиент: ${order.client}` : 'Клиент не указан';
  item.appendChild(clientEl);

  // 2. Строка «Получено / Цена»
  const recRow = document.createElement('div');
  recRow.className = 'order-metric-row';
  const recLabel = document.createElement('span');
  recLabel.className = 'order-metric-label';
  recLabel.textContent = 'Получено / Цена';
  const recVal = document.createElement('span');
  recVal.className = 'order-metric-value amount';
  recVal.textContent = `${fmtAmount.format(summary.received)} / ${fmtAmount.format(price)} ${cur}`;
  recRow.appendChild(recLabel);
  recRow.appendChild(recVal);
  item.appendChild(recRow);

  // 3. Строка «Затраты факт / план»
  const costRow = document.createElement('div');
  costRow.className = 'order-metric-row';
  const costLabel = document.createElement('span');
  costLabel.className = 'order-metric-label';
  costLabel.textContent = 'Затраты факт / план';
  const costVal = document.createElement('span');
  costVal.className = 'order-metric-value amount';
  costVal.textContent = `${fmtAmount.format(summary.totalFactCosts)} / ${fmtAmount.format(summary.plannedCosts)} ${cur}`;
  costRow.appendChild(costLabel);
  costRow.appendChild(costVal);
  item.appendChild(costRow);

  // Полоска прогресса затрат
  const progressWrap = document.createElement('div');
  progressWrap.className = 'progress-bar-wrap';
  const progressFill = document.createElement('div');
  progressFill.className = 'progress-bar-fill';

  const planCost = summary.plannedCosts > 0 ? summary.plannedCosts : 1;
  const pct = Math.min(100, Math.round((summary.totalFactCosts / planCost) * 100));
  progressFill.style.width = `${pct}%`;

  if (summary.totalFactCosts > summary.plannedCosts && summary.plannedCosts > 0) {
    progressFill.classList.add('overrun');
  }
  progressWrap.appendChild(progressFill);
  item.appendChild(progressWrap);

  // 4. Нижняя строка: Прибыль + Срок
  const botRow = document.createElement('div');
  botRow.className = 'order-bottom-row';

  const profitEl = document.createElement('div');
  const profitColor = summary.actualProfit >= 0 ? 'text-income' : 'text-expense';
  profitEl.innerHTML = `Прибыль: <strong class="${profitColor}">${fmtAmount.format(summary.actualProfit)} ${cur}</strong> <span class="text-secondary">(план ${fmtAmount.format(summary.plannedProfit)})</span>`;
  botRow.appendChild(profitEl);

  if (order.due_date) {
    const dueEl = document.createElement('div');
    dueEl.className = isOverdue ? 'text-expense font-bold' : '';
    dueEl.textContent = isOverdue ? `Просрочен: ${formatDate(order.due_date)}` : `до ${formatDate(order.due_date)}`;
    botRow.appendChild(dueEl);
  }

  item.appendChild(botRow);

  // Клик открывает детальную карточку или переключает выбор
  item.addEventListener('click', () => {
    if (isSelectMode) {
      if (onToggle) onToggle(order.id);
    } else {
      navigate(`#/orders/${order.id}`);
    }
  });

  return item;
}

// ============================================================
//  2. ДЕТАЛЬНАЯ КАРТОЧКА ЗАКАЗА (#/orders/:id)
// ============================================================

export async function renderOrderCard(container, params, renderId) {
  if (!container) return;
  const thisRender = renderId || nextRenderSeq();

  const orderId = params && params.id;
  if (!orderId) {
    navigate('#/orders');
    return;
  }

  try {
    const data = await getActiveData();
    if (!isCurrentRender(thisRender)) return;
    if (!getCurrentHash().startsWith('#/orders/')) return;

    const { orders, order_lines, ops, rates, settings } = data;
    const baseCurrency = _getSetting(settings, 'base_currency', 'MDL');

    const order = orders.find(o => o.id === orderId);
    if (!order) {
      if (!isCurrentRender(thisRender)) return;
      if (!getCurrentHash().startsWith('#/orders/')) return;
      const errBox = document.createElement('div');
      errBox.className = 'card text-center p-16';
      errBox.innerHTML = '<p class="placeholder-text">Заказ не найден или был удалён</p>';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'btn btn-primary mt-12';
      backBtn.textContent = '← К списку заказов';
      backBtn.addEventListener('click', () => navigate('#/orders'));
      errBox.appendChild(backBtn);
      container.innerHTML = '';
      container.appendChild(errBox);
      return;
    }

    const fragment = document.createDocumentFragment();

    const lines = order_lines.filter(l => l.order_id === order.id);
    const orderOps = ops.filter(o => o.order_id === order.id && !o.debt_id);
    const summary = calcOrderSummary(order, order_lines, ops, rates, baseCurrency);
    const cur = order.currency;

    // --- Кнопка возврата «Назад» ---
    const navBar = document.createElement('div');
    navBar.className = 'flex-between mb-12';
    const backLink = document.createElement('button');
    backLink.type = 'button';
    backLink.className = 'btn-link';
    backLink.textContent = '← Все заказы';
    backLink.addEventListener('click', () => navigate('#/orders'));
    navBar.appendChild(backLink);

    fragment.appendChild(navBar);

    // --- ШАПКА ЗАКАЗА ---
    const headerCard = document.createElement('div');
    headerCard.className = 'order-detail-header card';

    const hTop = document.createElement('div');
    hTop.className = 'flex-between align-start mb-8';

    const titleGroup = document.createElement('div');
    const titleEl = document.createElement('h2');
    titleEl.className = 'section-title mb-4';
    titleEl.textContent = order.name || 'Заказ без названия';
    titleGroup.appendChild(titleEl);

    const clientEl = document.createElement('div');
    clientEl.className = 'text-secondary font-medium';
    clientEl.textContent = order.client ? `Клиент: ${order.client}` : 'Без клиента';
    titleGroup.appendChild(clientEl);
    hTop.appendChild(titleGroup);

    const statusBadge = document.createElement('span');
    statusBadge.className = STATUS_BADGES[order.status] || 'badge';
    statusBadge.textContent = STATUS_NAMES[order.status] || order.status;
    hTop.appendChild(statusBadge);
    headerCard.appendChild(hTop);

    // Цена и даты
    const metaRow = document.createElement('div');
    metaRow.className = 'flex-between text-secondary font-sm mt-8 border-top pt-8';
    metaRow.innerHTML = `
      <div>Цена: <strong class="text-primary amount">${fmtAmount.format(order.price)} ${cur}</strong></div>
      <div>Срок: <strong>${order.due_date ? formatDate(order.due_date) : 'не указан'}</strong></div>
    `;
    headerCard.appendChild(metaRow);

    if (order.note) {
      const noteEl = document.createElement('div');
      noteEl.className = 'text-secondary font-sm mt-8';
      noteEl.textContent = `Примечание: ${order.note}`;
      headerCard.appendChild(noteEl);
    }

    // Кнопка редактирования шапки
    const editHeaderBtn = document.createElement('button');
    editHeaderBtn.type = 'button';
    editHeaderBtn.className = 'btn btn-secondary btn-sm mt-12 w-full';
    editHeaderBtn.textContent = '✎ Редактировать данные заказа';
    editHeaderBtn.addEventListener('click', () => {
      _openEditOrderHeaderDialog(order, orderOps, settings, data, container);
    });
    headerCard.appendChild(editHeaderBtn);

    fragment.appendChild(headerCard);

    // --- СВОДКА «ПЛАН / ФАКТ / РАЗНИЦА» ---
    const summaryCard = document.createElement('div');
    summaryCard.className = 'summary-table-wrap card';

    const sumTitle = document.createElement('h3');
    sumTitle.className = 'section-title mb-8';
    sumTitle.textContent = 'Сводка по заказу';
    summaryCard.appendChild(sumTitle);

    // 1. Цена и получено
    summaryCard.appendChild(_summaryRow('Цена заказа', `${fmtAmount.format(order.price)} ${cur}`));
    summaryCard.appendChild(_summaryRow('Получено от клиента', `${fmtAmount.format(summary.received)} ${cur}`, 'text-income'));
    if (order.status === 'planned' || order.status === 'in_progress') {
      summaryCard.appendChild(_summaryRow('Осталось получить', `${fmtAmount.format(summary.expectedIncome)} ${cur}`, 'text-warning'));
    }

    // 2. Затраты (план, факт, отклонение)
    const costDiff = summary.totalFactCosts - summary.plannedCosts;
    const costDiffClass = costDiff > 0 ? 'text-expense' : (costDiff < 0 ? 'text-income' : '');
    const costDiffSign = costDiff > 0 ? '+' : '';
    summaryCard.appendChild(_summaryRow('Плановые затраты', `${fmtAmount.format(summary.plannedCosts)} ${cur}`));
    summaryCard.appendChild(_summaryRow('Фактические затраты', `${fmtAmount.format(summary.totalFactCosts)} ${cur}`, summary.totalFactCosts > summary.plannedCosts ? 'text-expense font-bold' : ''));
    if (summary.plannedCosts > 0 || summary.totalFactCosts > 0) {
      summaryCard.appendChild(_summaryRow('Отклонение по затратам', `${costDiffSign}${fmtAmount.format(costDiff)} ${cur} (${costDiff > 0 ? 'перерасход' : 'экономия'})`, costDiffClass));
    }

    // 3. Прибыль (деньги)
    summaryCard.appendChild(_summaryRow('Плановая прибыль (деньги)', `${fmtAmount.format(summary.plannedProfit)} ${cur}`));
    summaryCard.appendChild(_summaryRow('Фактическая прибыль', `${fmtAmount.format(summary.actualProfit)} ${cur}`, summary.actualProfit >= 0 ? 'text-income font-bold' : 'text-expense font-bold', true));

    // 4. Моя работа (labor_own)
    if (summary.laborOwnPlan > 0 || lines.some(l => l.type === 'labor_own')) {
      const laborLines = lines.filter(l => l.type === 'labor_own');
      const laborFactSum = laborLines.reduce((s, l) => s + (parseFloat(l.fact_amount) || 0), 0);
      summaryCard.appendChild(_summaryRow('Моя работа (план)', `${fmtAmount.format(summary.laborOwnPlan)} ${cur}`));
      summaryCard.appendChild(_summaryRow('Моя работа (факт/оценка)', `${fmtAmount.format(laborFactSum)} ${cur}`));
      summaryCard.appendChild(_summaryRow('Прибыль сверх моей работы (план)', `${fmtAmount.format(summary.profitAboveLabor)} ${cur}`));
      const actualAboveLabor = summary.actualProfit - laborFactSum;
      summaryCard.appendChild(_summaryRow('Прибыль сверх моей работы (факт)', `${fmtAmount.format(actualAboveLabor)} ${cur}`, actualAboveLabor >= 0 ? 'text-income font-bold' : 'text-expense font-bold', true));
    }

    // 5. Ожидаемые суммы
    if (order.status === 'planned' || order.status === 'in_progress') {
      summaryCard.appendChild(_summaryRow('Ожидается потратить', `${fmtAmount.format(summary.expectedExpense)} ${cur}`, 'text-secondary'));
    }

    fragment.appendChild(summaryCard);

    // --- ПОЗИЦИИ ПЛАНА ПО ТИПАМ ---
    const planSection = document.createElement('div');
    planSection.className = 'section';

    const planHeader = document.createElement('div');
    planHeader.className = 'section-header flex-between mb-8';

    const planTitleWrap = document.createElement('div');
    planTitleWrap.className = 'flex-row align-center gap-8';

    const planTitle = document.createElement('h3');
    planTitle.className = 'section-title mb-0';
    planTitle.textContent = 'Позиции плана';
    planTitleWrap.appendChild(planTitle);

    const purchasableLines = lines.filter(l => l.type !== 'labor_own');
    if (purchasableLines.length > 0) {
      const doneCount = purchasableLines.filter(l => _isTrueFlag(l.purchased)).length;
      const progBadge = document.createElement('span');
      progBadge.className = 'plan-progress-badge';
      progBadge.textContent = `${doneCount}/${purchasableLines.length} куплено`;
      planTitleWrap.appendChild(progBadge);
    }

    planHeader.appendChild(planTitleWrap);

    const addLineBtn = document.createElement('button');
    addLineBtn.type = 'button';
    addLineBtn.className = 'btn btn-primary btn-sm';
    addLineBtn.textContent = '+ Позиция';
    addLineBtn.addEventListener('click', () => {
      _openAddOrderLineDialog(order, settings, data, container);
    });
    planHeader.appendChild(addLineBtn);
    planSection.appendChild(planHeader);

    if (lines.length === 0) {
      const noLines = document.createElement('p');
      noLines.className = 'placeholder-text';
      noLines.textContent = 'Позиций плана пока нет. Добавьте материалы, услуги или оценку своей работы.';
      planSection.appendChild(noLines);
    } else {
      // Группируем по типам
      const grouped = {};
      for (const line of lines) {
        const t = line.type || 'other';
        if (!grouped[t]) grouped[t] = [];
        grouped[t].push(line);
      }

      // Порядок вывода групп: сначала типы из настроек, затем нестандартные (если остались в данных)
      const configuredTypes = getOrderLineTypes(settings).map(t => t.key);
      const extraTypes = Object.keys(grouped).filter(t => !configuredTypes.includes(t));
      const orderTypes = [...configuredTypes, ...extraTypes];
      for (const t of orderTypes) {
        if (!grouped[t] || grouped[t].length === 0) continue;

        const gTitle = document.createElement('div');
        gTitle.className = 'plan-group-title';
        gTitle.textContent = getOrderLineTypeName(t, settings);
        planSection.appendChild(gTitle);

        for (const line of grouped[t]) {
          planSection.appendChild(_createPlanLineItem(line, order, summary, ops, data, container));
        }
      }
    }

    fragment.appendChild(planSection);

    // --- ВНЕПЛАНОВЫЕ РАСХОДЫ ---
    const unplannedOps = orderOps.filter(o => o.type === 'expense' && !o.order_line_id);
    if (unplannedOps.length > 0) {
      const unSection = document.createElement('div');
      unSection.className = 'section card p-12 mb-16';

      const unHeader = document.createElement('div');
      unHeader.className = 'flex-between mb-8';
      unHeader.innerHTML = `<h4 class="font-bold text-expense">⚠️ Внеплановые расходы (${unplannedOps.length})</h4><span class="amount font-bold text-expense">${fmtAmount.format(summary.unplannedFact)} ${cur}</span>`;
      unSection.appendChild(unHeader);

      const unDesc = document.createElement('p');
      unDesc.className = 'text-secondary font-sm mb-8';
      unDesc.textContent = 'Эти расходы привязаны к заказу, но не привязаны ни к одной позиции плана.';
      unSection.appendChild(unDesc);

      for (const op of unplannedOps) {
        const opRow = document.createElement('div');
        opRow.className = 'flex-between py-6 border-top align-center font-sm';

        const info = document.createElement('div');
        info.innerHTML = `<strong>${fmtAmount.format(op.amount)} ${op.currency}</strong> · ${op.purpose || 'Расход'} <span class="text-secondary">(${formatDate(op.date)})</span>`;
        opRow.appendChild(info);

        const linkBtn = document.createElement('button');
        linkBtn.type = 'button';
        linkBtn.className = 'btn btn-secondary btn-sm';
        linkBtn.textContent = 'Привязать к позиции';
        linkBtn.addEventListener('click', () => {
          _openLinkOpToLineDialog(op, lines, order, settings, container);
        });
        opRow.appendChild(linkBtn);

        unSection.appendChild(opRow);
      }

      fragment.appendChild(unSection);
    }

    // --- ПОСТУПЛЕНИЯ ОТ КЛИЕНТА ---
    const receiptsOps = orderOps.filter(o => o.type === 'income');
    const recSection = document.createElement('div');
    recSection.className = 'section card p-12 mb-16';

    const recHeader = document.createElement('div');
    recHeader.className = 'flex-between mb-8';
    recHeader.innerHTML = `<h4 class="font-bold text-income">Поступления от клиента (${receiptsOps.length})</h4><span class="amount font-bold text-income">${fmtAmount.format(summary.received)} ${cur}</span>`;
    recSection.appendChild(recHeader);

    if (receiptsOps.length === 0) {
      const noRec = document.createElement('p');
      noRec.className = 'text-secondary font-sm mb-8';
      noRec.textContent = 'Оплат от клиента пока не зафиксировано.';
      recSection.appendChild(noRec);
    } else {
      for (const op of receiptsOps) {
        const opRow = document.createElement('div');
        opRow.className = 'flex-between py-6 border-top font-sm';
        opRow.innerHTML = `
          <div><strong>${fmtAmount.format(op.amount)} ${op.currency}</strong> · ${op.purpose || 'Оплата'} <span class="text-secondary">(${formatDate(op.date)})</span></div>
        `;
        recSection.appendChild(opRow);
      }
    }

    const addRecBtn = document.createElement('button');
    addRecBtn.type = 'button';
    addRecBtn.className = 'btn btn-primary btn-sm mt-8';
    addRecBtn.textContent = '+ Поступление от клиента';
    addRecBtn.addEventListener('click', () => {
      openForm('income', {
        orderId: order.id,
        counterparty: order.client || '',
        currency: order.currency
      });
    });
    recSection.appendChild(addRecBtn);

    fragment.appendChild(recSection);

    // --- КНОПКИ ДЕЙСТВИЙ НАД ЗАКАЗОМ ---
    const actionsBox = document.createElement('div');
    actionsBox.className = 'order-actions modal-buttons flex-col gap-8 mb-24';

    // 0. Список закупок для этого заказа
    const purchaseBtn = document.createElement('button');
    purchaseBtn.type = 'button';
    purchaseBtn.className = 'btn btn-secondary';
    purchaseBtn.textContent = '🛒 Список закупок к заказу';
    purchaseBtn.addEventListener('click', () => {
      _openPurchaseListDialog([order], data, container);
    });
    actionsBox.appendChild(purchaseBtn);

    // 1. Завершить заказ
    if (order.status !== 'done') {
      const completeBtn = document.createElement('button');
      completeBtn.type = 'button';
      completeBtn.className = 'btn btn-primary';
      completeBtn.textContent = '✓ Завершить заказ';
      completeBtn.addEventListener('click', () => {
        _completeOrder(order, summary, container);
      });
      actionsBox.appendChild(completeBtn);
    }

    // 2. Копировать как новый заказ
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-secondary';
    copyBtn.textContent = '📋 Копировать как новый заказ';
    copyBtn.addEventListener('click', () => {
      _copyOrder(order, lines);
    });
    actionsBox.appendChild(copyBtn);

    // 3. Отменить заказ
    if (order.status !== 'cancelled' && order.status !== 'done') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-secondary';
      cancelBtn.textContent = 'Отменить заказ';
      cancelBtn.addEventListener('click', async () => {
        if (!confirm('Отменить этот заказ? Ожидаемые суммы станут равны 0.')) return;
        order.status = 'cancelled';
        order.updated_at = new Date().toISOString();
        await put('orders', order);
        await addToOutbox({ sheet: 'orders', data: order });
        scheduleSyncAfterChange();
        showToast('Заказ отменён');
        renderOrderCard(container, params);
      });
      actionsBox.appendChild(cancelBtn);
    }

    // 4. Удалить заказ
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn btn-danger';
    deleteBtn.textContent = 'Удалить заказ';
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Удалить заказ "${order.name}" и все его плановые позиции? (Связанные фактические операции в кассе сохранятся)`)) return;
      const now = new Date().toISOString();

      order.deleted = true;
      order.updated_at = now;
      await put('orders', order);
      await addToOutbox({ sheet: 'orders', data: order });

      // Удаляем позиции плана
      for (const line of lines) {
        line.deleted = true;
        line.updated_at = now;
        await put('order_lines', line);
        await addToOutbox({ sheet: 'order_lines', data: line });
      }

      scheduleSyncAfterChange();
      showToast('Заказ удалён');
      navigate('#/orders');
    });
    actionsBox.appendChild(deleteBtn);

    fragment.appendChild(actionsBox);

    if (!isCurrentRender(thisRender)) return;
    if (!getCurrentHash().startsWith('#/orders/')) return;

    container.innerHTML = '';
    container.appendChild(fragment);

  } catch (err) {
    if (!isCurrentRender(thisRender)) return;
    if (!getCurrentHash().startsWith('#/orders/')) return;
    console.error('Ошибка отрисовки карточки заказа:', err);
    container.innerHTML = '';
    const errEl = document.createElement('p');
    errEl.className = 'placeholder-text';
    errEl.textContent = 'Ошибка загрузки карточки заказа';
    container.appendChild(errEl);
  }
}

/**
 * Строка таблицы сводки
 */
function _summaryRow(label, value, valueClass = '', isHighlight = false) {
  const row = document.createElement('div');
  row.className = 'summary-row' + (isHighlight ? ' summary-highlight' : '');
  const l = document.createElement('span');
  l.className = 'text-secondary';
  l.textContent = label;
  const v = document.createElement('span');
  v.className = 'amount' + (valueClass ? ` ${valueClass}` : '');
  v.textContent = value;
  row.appendChild(l);
  row.appendChild(v);
  return row;
}

/**
 * Элемент позиции плана
 */
function _createPlanLineItem(line, order, summary, allOps, fullData, pageContainer) {
  const isLabor = line.type === 'labor_own';
  const isPurchased = !isLabor && _isTrueFlag(line.purchased);

  const item = document.createElement('div');
  item.className = 'plan-item' + (isPurchased ? ' is-purchased' : '');

  const cur = line.currency || order.currency;
  const planAmt = parseFloat(line.plan_amount) || 0;

  let factAmt = 0;
  if (isLabor) {
    factAmt = parseFloat(line.fact_amount) || 0;
  } else {
    factAmt = summary.factByLine[line.id] || 0;
  }

  const deviation = factAmt - planAmt;

  const rowWrap = document.createElement('div');
  rowWrap.className = 'plan-item-row-layout';

  if (!isLabor) {
    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'plan-item-check' + (isPurchased ? ' checked' : '');
    checkBtn.textContent = isPurchased ? '✓' : '';
    checkBtn.setAttribute('aria-label', isPurchased ? 'Снять отметку «Закуплено»' : 'Отметить как «Закуплено»');
    checkBtn.title = isPurchased ? 'Закуплено (нажмите, чтобы снять)' : 'Отметить как «Закуплено»';
    checkBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      line.purchased = !_isTrueFlag(line.purchased);
      line.updated_at = new Date().toISOString();
      await put('order_lines', line);
      await addToOutbox({ sheet: 'order_lines', data: line });
      scheduleSyncAfterChange();
      showToast(line.purchased ? 'Отмечено: закуплено' : 'Отметка «Закуплено» снята');
      renderOrderCard(pageContainer, { id: order.id });
    });
    rowWrap.appendChild(checkBtn);
  }

  const contentWrap = document.createElement('div');
  contentWrap.className = 'plan-item-content';

  // Верхняя строка: Название + План/Факт
  const top = document.createElement('div');
  top.className = 'plan-item-top';

  const nameEl = document.createElement('span');
  nameEl.className = 'plan-item-name';
  const nameText = document.createElement('span');
  nameText.className = 'plan-item-title-text';
  nameText.textContent = line.name || 'Позиция без названия';
  nameEl.appendChild(nameText);
  if (line.supplier) {
    const supTag = document.createElement('span');
    supTag.className = 'plan-supplier-tag';
    supTag.textContent = `🏪 ${line.supplier}`;
    nameEl.appendChild(supTag);
  }
  top.appendChild(nameEl);

  const amountEl = document.createElement('span');
  amountEl.className = 'font-bold amount';
  amountEl.textContent = `${fmtAmount.format(factAmt)} / ${fmtAmount.format(planAmt)} ${cur}`;
  top.appendChild(amountEl);
  contentWrap.appendChild(top);

  // Нижняя строка: Qty/Unit + статус/отклонение
  const bot = document.createElement('div');
  bot.className = 'plan-item-bot';

  const qtyEl = document.createElement('span');
  if (line.qty && line.unit_price) {
    qtyEl.textContent = `${line.qty} ${line.unit || 'шт'} × ${fmtAmount.format(line.unit_price)} ${cur}`;
  } else if (line.qty) {
    qtyEl.textContent = `${line.qty} ${line.unit || 'шт'}`;
  } else {
    qtyEl.textContent = isLabor ? 'Оценка труда' : 'План';
  }
  bot.appendChild(qtyEl);

  const rightStatus = document.createElement('span');
  rightStatus.className = 'flex-row align-center gap-6';

  if (isPurchased) {
    const pBadge = document.createElement('span');
    pBadge.className = 'plan-purchased-badge';
    pBadge.textContent = '✓ Закуплено';
    rightStatus.appendChild(pBadge);
  }

  if (deviation > 0 && !isLabor) {
    const devEl = document.createElement('span');
    devEl.className = 'text-expense font-bold';
    devEl.textContent = `+${fmtAmount.format(deviation)} (перерасход)`;
    rightStatus.appendChild(devEl);
  } else if (deviation < 0 && factAmt > 0 && !isLabor) {
    const devEl = document.createElement('span');
    devEl.className = 'text-income';
    devEl.textContent = `${fmtAmount.format(deviation)} (экономия)`;
    rightStatus.appendChild(devEl);
  }
  bot.appendChild(rightStatus);
  contentWrap.appendChild(bot);

  rowWrap.appendChild(contentWrap);
  item.appendChild(rowWrap);

  // Тап открывает карточку позиции
  item.addEventListener('click', () => {
    _openLineDetailsDialog(line, order, factAmt, planAmt, deviation, allOps, fullData, pageContainer);
  });

  return item;
}

// ============================================================
//  3. МОДАЛЬНЫЕ ОКНА И ДЕЙСТВИЯ
// ============================================================

/**
 * Диалог создания нового заказа
 */
function _openNewOrderDialog(settings, fullData, container) {
  const currencies = _getSettingJSON(settings, 'currencies', ['MDL', 'USD', 'EUR']);
  const baseCurrency = _getSetting(settings, 'base_currency', 'MDL');
  const pastClients = [...new Set(fullData.orders.map(o => o.client).filter(Boolean))];

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Новый заказ';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  // Название
  form.appendChild(_fieldGroup('Название заказа', 'text', 'order-name', {
    placeholder: 'Например: Кухня для Ивана',
    required: true
  }));

  // Клиент
  const clientGroup = _fieldGroup('Клиент', 'text', 'order-client', {
    placeholder: 'Имя / компания',
    list: 'dl-order-clients'
  });
  clientGroup.appendChild(_createDatalist('dl-order-clients', pastClients));
  form.appendChild(clientGroup);

  // Валюта заказа (чипы)
  const curGroup = document.createElement('div');
  curGroup.className = 'form-group';
  const curLabel = document.createElement('label');
  curLabel.textContent = 'Валюта заказа';
  curGroup.appendChild(curLabel);

  const curChips = document.createElement('div');
  curChips.className = 'currency-chips';
  let selectedCurrency = currencies[0] || baseCurrency;

  for (const cur of currencies) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'currency-chip' + (cur === selectedCurrency ? ' active' : '');
    chip.textContent = cur;
    chip.addEventListener('click', () => {
      selectedCurrency = cur;
      curChips.querySelectorAll('.currency-chip').forEach(c =>
        c.classList.toggle('active', c.textContent === cur)
      );
    });
    curChips.appendChild(chip);
  }
  curGroup.appendChild(curChips);
  form.appendChild(curGroup);

  // Цена для клиента
  form.appendChild(_fieldGroup('Цена для клиента', 'number', 'order-price', {
    inputmode: 'decimal',
    step: '0.01',
    min: '0',
    placeholder: '0,00',
    required: true
  }));

  // Дата начала и срок
  const todayStr = getTodayDateString();
  form.appendChild(_fieldGroup('Дата начала', 'date', 'order-start-date', { value: todayStr }));
  form.appendChild(_fieldGroup('Срок сдачи (необязательно)', 'date', 'order-due-date', {}));

  // Примечание
  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const nLabel = document.createElement('label');
  nLabel.textContent = 'Примечание';
  noteGroup.appendChild(nLabel);
  const nInput = document.createElement('textarea');
  nInput.name = 'order-note';
  nInput.rows = 2;
  noteGroup.appendChild(nInput);
  form.appendChild(noteGroup);

  // Кнопка сохранения
  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Создать заказ';
  saveBtn.addEventListener('click', async () => {
    const name = form.querySelector('[name="order-name"]').value.trim();
    const client = form.querySelector('[name="order-client"]').value.trim();
    const price = parseFloat(form.querySelector('[name="order-price"]').value) || 0;
    const startDate = form.querySelector('[name="order-start-date"]').value || todayStr;
    const dueDate = form.querySelector('[name="order-due-date"]').value || '';
    const note = form.querySelector('[name="order-note"]').value.trim();

    if (!name) {
      showToast('Укажите название заказа');
      return;
    }

    const now = new Date().toISOString();
    const orderId = crypto.randomUUID();

    const newOrder = {
      id: orderId,
      name,
      client,
      status: 'planned',
      currency: selectedCurrency,
      price,
      start_date: startDate,
      due_date: dueDate,
      closed_at: '',
      note,
      created_at: now,
      updated_at: now,
      deleted: false
    };

    await put('orders', newOrder);
    await addToOutbox({ sheet: 'orders', data: newOrder });
    scheduleSyncAfterChange();

    showToast('Заказ создан');
    _closeModal(overlay);
    navigate(`#/orders/${orderId}`);
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(form);
  dialog.appendChild(btnGroup);

  // Крестик закрытия
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Редактирование шапки заказа
 */
function _openEditOrderHeaderDialog(order, orderOps, settings, fullData, pageContainer) {
  const currencies = _getSettingJSON(settings, 'currencies', ['MDL', 'USD', 'EUR']);
  const pastClients = [...new Set(fullData.orders.map(o => o.client).filter(Boolean))];
  const hasOps = orderOps.length > 0;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Редактировать заказ';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  form.appendChild(_fieldGroup('Название', 'text', 'order-name', { value: order.name, required: true }));

  const clientGroup = _fieldGroup('Клиент', 'text', 'order-client', { value: order.client || '', list: 'dl-order-clients-edit' });
  clientGroup.appendChild(_createDatalist('dl-order-clients-edit', pastClients));
  form.appendChild(clientGroup);

  // Статус
  const statusGroup = document.createElement('div');
  statusGroup.className = 'form-group';
  const stLabel = document.createElement('label');
  stLabel.textContent = 'Статус';
  statusGroup.appendChild(stLabel);
  const stSelect = document.createElement('select');
  stSelect.name = 'order-status';
  for (const [sKey, sName] of Object.entries(STATUS_NAMES)) {
    const opt = document.createElement('option');
    opt.value = sKey;
    opt.textContent = sName;
    if (order.status === sKey) opt.selected = true;
    stSelect.appendChild(opt);
  }
  statusGroup.appendChild(stSelect);
  form.appendChild(statusGroup);

  // Валюта (заблокирована, если уже есть операции по заказу)
  const curGroup = document.createElement('div');
  curGroup.className = 'form-group';
  const cLabel = document.createElement('label');
  cLabel.textContent = hasOps ? 'Валюта (заблокирована: есть операции)' : 'Валюта';
  curGroup.appendChild(cLabel);
  const curSelect = document.createElement('select');
  curSelect.name = 'order-currency';
  if (hasOps) curSelect.disabled = true;
  for (const cur of currencies) {
    const opt = document.createElement('option');
    opt.value = cur;
    opt.textContent = cur;
    if (order.currency === cur) opt.selected = true;
    curSelect.appendChild(opt);
  }
  curGroup.appendChild(curSelect);
  form.appendChild(curGroup);

  form.appendChild(_fieldGroup('Цена для клиента', 'number', 'order-price', {
    inputmode: 'decimal',
    step: '0.01',
    value: order.price
  }));

  form.appendChild(_fieldGroup('Дата начала', 'date', 'order-start-date', { value: order.start_date || '' }));
  form.appendChild(_fieldGroup('Срок сдачи', 'date', 'order-due-date', { value: order.due_date || '' }));

  // Примечание
  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const nLabel = document.createElement('label');
  nLabel.textContent = 'Примечание';
  noteGroup.appendChild(nLabel);
  const nInput = document.createElement('textarea');
  nInput.name = 'order-note';
  nInput.rows = 2;
  nInput.value = order.note || '';
  noteGroup.appendChild(nInput);
  form.appendChild(noteGroup);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Сохранить';
  saveBtn.addEventListener('click', async () => {
    const name = form.querySelector('[name="order-name"]').value.trim();
    const client = form.querySelector('[name="order-client"]').value.trim();
    const status = form.querySelector('[name="order-status"]').value;
    const price = parseFloat(form.querySelector('[name="order-price"]').value) || 0;
    const startDate = form.querySelector('[name="order-start-date"]').value || '';
    const dueDate = form.querySelector('[name="order-due-date"]').value || '';
    const note = form.querySelector('[name="order-note"]').value.trim();

    if (!name) {
      showToast('Укажите название заказа');
      return;
    }

    order.name = name;
    order.client = client;
    order.status = status;
    if (!hasOps) {
      order.currency = form.querySelector('[name="order-currency"]').value;
    }
    order.price = price;
    order.start_date = startDate;
    order.due_date = dueDate;
    order.note = note;
    order.updated_at = new Date().toISOString();

    await put('orders', order);
    await addToOutbox({ sheet: 'orders', data: order });
    scheduleSyncAfterChange();

    showToast('Заказ обновлён');
    _closeModal(overlay);
    renderOrderCard(pageContainer, { id: order.id });
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(form);
  dialog.appendChild(btnGroup);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Добавить позицию плана
 */
function _openAddOrderLineDialog(order, settings, fullData, pageContainer) {
  const currencies = _getSettingJSON(settings, 'currencies', ['MDL', 'USD', 'EUR']);
  const orderLineTypes = getOrderLineTypes(settings);
  const suppliers = getSuppliers(settings);

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Новая позиция плана';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  // Тип
  const typeGroup = document.createElement('div');
  typeGroup.className = 'form-group';
  const tLabel = document.createElement('label');
  tLabel.textContent = 'Тип позиции';
  typeGroup.appendChild(tLabel);

  const tSelect = document.createElement('select');
  tSelect.name = 'line-type';
  for (const tItem of orderLineTypes) {
    const opt = document.createElement('option');
    opt.value = tItem.key;
    opt.textContent = tItem.name;
    tSelect.appendChild(opt);
  }
  typeGroup.appendChild(tSelect);
  form.appendChild(typeGroup);

  // Название
  form.appendChild(_fieldGroup('Название позиции', 'text', 'line-name', {
    placeholder: 'Например: ДСП, ручки, монтаж',
    required: true
  }));

  // Магазин / партнёр (скрывается для labor_own)
  const supGroup = document.createElement('div');
  supGroup.className = 'form-group' + (tSelect.value === 'labor_own' ? ' hidden' : '');
  const supLabel = document.createElement('label');
  supLabel.textContent = 'Магазин / партнёр';
  supGroup.appendChild(supLabel);

  const supSelect = document.createElement('select');
  supSelect.name = 'line-supplier';
  const noSupOpt = document.createElement('option');
  noSupOpt.value = '';
  noSupOpt.textContent = suppliers.length > 0 ? '— не выбран —' : '— не выбран (добавьте в Настройках) —';
  supSelect.appendChild(noSupOpt);

  for (const s of suppliers) {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.phone ? `${s.name} (${s.phone})` : s.name;
    supSelect.appendChild(opt);
  }
  supGroup.appendChild(supSelect);
  form.appendChild(supGroup);

  tSelect.addEventListener('change', () => {
    supGroup.classList.toggle('hidden', tSelect.value === 'labor_own');
  });

  // Количество и единица
  const qtyRow = document.createElement('div');
  qtyRow.className = 'flex-row gap-8';
  qtyRow.appendChild(_fieldGroup('Количество', 'number', 'line-qty', { inputmode: 'decimal', step: '0.01', placeholder: '1' }));
  qtyRow.appendChild(_fieldGroup('Ед. изм.', 'text', 'line-unit', { placeholder: 'шт, м, ч' }));
  form.appendChild(qtyRow);

  // Цена за единицу
  form.appendChild(_fieldGroup('Цена за ед.', 'number', 'line-unit-price', { inputmode: 'decimal', step: '0.01', placeholder: '0,00' }));

  // Валюта позиции
  const curGroup = document.createElement('div');
  curGroup.className = 'form-group';
  const cLabel = document.createElement('label');
  cLabel.textContent = 'Валюта';
  curGroup.appendChild(cLabel);
  const curSelect = document.createElement('select');
  curSelect.name = 'line-currency';
  for (const cur of currencies) {
    const opt = document.createElement('option');
    opt.value = cur;
    opt.textContent = cur;
    if (cur === order.currency) opt.selected = true;
    curSelect.appendChild(opt);
  }
  curGroup.appendChild(curSelect);
  form.appendChild(curGroup);

  // Сумма плана
  form.appendChild(_fieldGroup('Плановая сумма', 'number', 'line-plan-amount', {
    inputmode: 'decimal',
    step: '0.01',
    placeholder: '0,00',
    required: true
  }));

  // Автоматический пересчёт: если заполнены qty и unit_price -> вычисляем plan_amount
  const qtyInput = form.querySelector('[name="line-qty"]');
  const unitPriceInput = form.querySelector('[name="line-unit-price"]');
  const planInput = form.querySelector('[name="line-plan-amount"]');

  function _recalcPlan() {
    const q = parseFloat(qtyInput.value);
    const p = parseFloat(unitPriceInput.value);
    if (!isNaN(q) && !isNaN(p) && q > 0 && p > 0) {
      planInput.value = (q * p).toFixed(2);
    }
  }
  qtyInput.addEventListener('input', _recalcPlan);
  unitPriceInput.addEventListener('input', _recalcPlan);

  // Примечание
  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const nLabel = document.createElement('label');
  nLabel.textContent = 'Примечание';
  noteGroup.appendChild(nLabel);
  const nInput = document.createElement('textarea');
  nInput.name = 'line-note';
  nInput.rows = 2;
  noteGroup.appendChild(nInput);
  form.appendChild(noteGroup);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Добавить позицию';
  saveBtn.addEventListener('click', async () => {
    const type = tSelect.value;
    const name = form.querySelector('[name="line-name"]').value.trim();
    const supplier = type === 'labor_own' ? '' : supSelect.value;
    const qty = parseFloat(qtyInput.value) || '';
    const unit = form.querySelector('[name="line-unit"]').value.trim();
    const unitPrice = parseFloat(unitPriceInput.value) || '';
    const currency = curSelect.value;
    const planAmount = parseFloat(planInput.value) || 0;
    const note = form.querySelector('[name="line-note"]').value.trim();

    if (!name) {
      showToast('Укажите название позиции');
      return;
    }
    if (planAmount <= 0) {
      showToast('Укажите плановую сумму');
      return;
    }

    const now = new Date().toISOString();
    const newLine = {
      id: crypto.randomUUID(),
      order_id: order.id,
      type,
      name,
      supplier,
      qty,
      unit,
      unit_price: unitPrice,
      plan_amount: planAmount,
      currency,
      fact_amount: 0,
      purchased: false,
      note,
      sort: Date.now(),
      created_at: now,
      updated_at: now,
      deleted: false
    };

    await put('order_lines', newLine);
    await addToOutbox({ sheet: 'order_lines', data: newLine });
    scheduleSyncAfterChange();

    showToast('Позиция добавлена');
    _closeModal(overlay);
    renderOrderCard(pageContainer, { id: order.id });
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(form);
  dialog.appendChild(btnGroup);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Карточка позиции плана (детализация, список расходов, кнопка «+ Факт»)
 */
function _openLineDetailsDialog(line, order, factAmt, planAmt, deviation, allOps, fullData, pageContainer) {
  const settings = (fullData && fullData.settings) || [];
  const isLabor = line.type === 'labor_own';
  const cur = line.currency || order.currency;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog modal-wide';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = line.name || 'Позиция плана';
  dialog.appendChild(title);

  const sub = document.createElement('div');
  sub.className = 'modal-subtitle';
  const typeLabel = getOrderLineTypeName(line.type, settings);
  sub.textContent = `${typeLabel}${line.supplier ? ` · 🏪 ${line.supplier}` : ''} · План: ${fmtAmount.format(planAmt)} ${cur}`;
  dialog.appendChild(sub);

  // Сводка по позиции
  const statCard = document.createElement('div');
  statCard.className = 'card bg-subtle p-12 mb-12';
  const devColor = deviation > 0 ? 'text-expense font-bold' : (deviation < 0 ? 'text-income font-bold' : '');
  const devSign = deviation > 0 ? '+' : '';
  statCard.innerHTML = `
    <div class="flex-between py-2 font-sm"><span>План:</span> <strong>${fmtAmount.format(planAmt)} ${cur}</strong></div>
    <div class="flex-between py-2 font-sm"><span>Факт:</span> <strong class="${deviation > 0 ? 'text-expense' : ''}">${fmtAmount.format(factAmt)} ${cur}</strong></div>
    ${!isLabor ? `<div class="flex-between py-2 font-sm"><span>Отклонение:</span> <strong class="${devColor}">${devSign}${fmtAmount.format(deviation)} ${cur}</strong></div>` : ''}
  `;
  dialog.appendChild(statCard);

  // Если labor_own — поле редактирования фактической оценки труда
  if (isLabor) {
    const laborBox = document.createElement('div');
    laborBox.className = 'form-group border p-12 radius-sm mb-12';
    const lLabel = document.createElement('label');
    lLabel.textContent = `Фактическая оценка труда (${cur})`;
    laborBox.appendChild(lLabel);

    const lInput = document.createElement('input');
    lInput.type = 'number';
    lInput.inputMode = 'decimal';
    lInput.step = '0.01';
    lInput.value = line.fact_amount || '';
    lInput.placeholder = '0,00';
    laborBox.appendChild(lInput);

    const saveLaborBtn = document.createElement('button');
    saveLaborBtn.type = 'button';
    saveLaborBtn.className = 'btn btn-primary btn-sm mt-8';
    saveLaborBtn.textContent = 'Сохранить оценку';
    saveLaborBtn.addEventListener('click', async () => {
      line.fact_amount = parseFloat(lInput.value) || 0;
      line.updated_at = new Date().toISOString();
      await put('order_lines', line);
      await addToOutbox({ sheet: 'order_lines', data: line });
      scheduleSyncAfterChange();
      showToast('Оценка труда сохранена');
      _closeModal(overlay);
      renderOrderCard(pageContainer, { id: order.id });
    });
    laborBox.appendChild(saveLaborBtn);
    dialog.appendChild(laborBox);

  } else {
    // Список связанных операций расхода
    const linkedOps = allOps.filter(o => o.order_line_id === line.id && o.type === 'expense');

    const opsTitle = document.createElement('h4');
    opsTitle.className = 'section-title font-sm mb-8';
    opsTitle.textContent = `Связанные расходы (${linkedOps.length})`;
    dialog.appendChild(opsTitle);

    const opsList = document.createElement('div');
    opsList.className = 'mb-12 max-h-40 overflow-y';

    if (linkedOps.length === 0) {
      const noOps = document.createElement('p');
      noOps.className = 'text-secondary font-sm';
      noOps.textContent = 'Расходов по этой позиции пока не зафиксировано.';
      opsList.appendChild(noOps);
    } else {
      for (const op of linkedOps) {
        const row = document.createElement('div');
        row.className = 'flex-between py-6 border-top font-sm';
        row.innerHTML = `
          <div><strong>${fmtAmount.format(op.amount)} ${op.currency}</strong> · ${op.purpose || 'Расход'} <span class="text-secondary">(${formatDate(op.date)})</span></div>
        `;
        opsList.appendChild(row);
      }
    }
    dialog.appendChild(opsList);

    // Кнопка «+ Факт» (ТЗ: добавление факта в 2 нажатия!)
    const addFactBtn = document.createElement('button');
    addFactBtn.type = 'button';
    addFactBtn.className = 'btn btn-primary w-full mb-8';
    addFactBtn.textContent = '+ Добавить факт (расход)';
    addFactBtn.addEventListener('click', () => {
      _closeModal(overlay);
      openForm('expense', {
        orderId: order.id,
        orderLineId: line.id,
        currency: line.currency || order.currency,
        purpose: line.name,
        counterparty: line.supplier || ''
      });
    });
    dialog.appendChild(addFactBtn);

    // Кнопка «Закуплено / снять отметку»
    const lineIsPurchased = _isTrueFlag(line.purchased);
    const togglePurchasedBtn = document.createElement('button');
    togglePurchasedBtn.type = 'button';
    togglePurchasedBtn.className = 'btn btn-secondary w-full mb-8';
    togglePurchasedBtn.textContent = lineIsPurchased ? '☑ Закуплено (нажмите, чтобы снять)' : '☐ Отметить как «Закуплено»';
    togglePurchasedBtn.addEventListener('click', async () => {
      line.purchased = !lineIsPurchased;
      line.updated_at = new Date().toISOString();
      await put('order_lines', line);
      await addToOutbox({ sheet: 'order_lines', data: line });
      scheduleSyncAfterChange();
      showToast(line.purchased ? 'Отмечено: закуплено' : 'Отметка «Закуплено» снята');
      _closeModal(overlay);
      renderOrderCard(pageContainer, { id: order.id });
    });
    dialog.appendChild(togglePurchasedBtn);
  }

  // Кнопки редактирования и удаления позиции
  const actionRow = document.createElement('div');
  actionRow.className = 'flex-row gap-8 mt-12';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'btn btn-secondary flex-1';
  editBtn.textContent = '✎ Изменить';
  editBtn.addEventListener('click', () => {
    _closeModal(overlay);
    _openEditOrderLineDialog(line, order, settings, pageContainer);
  });
  actionRow.appendChild(editBtn);

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn btn-danger flex-1';
  delBtn.textContent = 'Удалить';
  delBtn.addEventListener('click', async () => {
    if (!confirm(`Удалить позицию "${line.name}"?`)) return;
    line.deleted = true;
    line.updated_at = new Date().toISOString();
    await put('order_lines', line);
    await addToOutbox({ sheet: 'order_lines', data: line });
    scheduleSyncAfterChange();
    showToast('Позиция удалена');
    _closeModal(overlay);
    renderOrderCard(pageContainer, { id: order.id });
  });
  actionRow.appendChild(delBtn);

  dialog.appendChild(actionRow);

  // Крестик закрытия
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Редактирование существующей позиции плана
 */
function _openEditOrderLineDialog(line, order, settings, pageContainer) {
  const orderLineTypes = getOrderLineTypes(settings);
  const suppliers = getSuppliers(settings);

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Редактировать позицию';
  dialog.appendChild(title);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  // Тип позиции
  const typeGroup = document.createElement('div');
  typeGroup.className = 'form-group';
  const tLabel = document.createElement('label');
  tLabel.textContent = 'Тип позиции';
  typeGroup.appendChild(tLabel);

  const tSelect = document.createElement('select');
  tSelect.name = 'line-type';
  const currentType = line.type || 'other';
  const hasCurrentType = orderLineTypes.some(t => t.key === currentType);
  for (const tItem of orderLineTypes) {
    const opt = document.createElement('option');
    opt.value = tItem.key;
    opt.textContent = tItem.name;
    if (tItem.key === currentType) opt.selected = true;
    tSelect.appendChild(opt);
  }
  if (!hasCurrentType) {
    const opt = document.createElement('option');
    opt.value = currentType;
    opt.textContent = currentType;
    opt.selected = true;
    tSelect.appendChild(opt);
  }
  typeGroup.appendChild(tSelect);
  form.appendChild(typeGroup);

  form.appendChild(_fieldGroup('Название позиции', 'text', 'line-name', { value: line.name, required: true }));

  // Магазин / партнёр
  const supGroup = document.createElement('div');
  supGroup.className = 'form-group' + (tSelect.value === 'labor_own' ? ' hidden' : '');
  const supLabel = document.createElement('label');
  supLabel.textContent = 'Магазин / партнёр';
  supGroup.appendChild(supLabel);

  const supSelect = document.createElement('select');
  supSelect.name = 'line-supplier';
  const noSupOpt = document.createElement('option');
  noSupOpt.value = '';
  noSupOpt.textContent = suppliers.length > 0 ? '— не выбран —' : '— не выбран (добавьте в Настройках) —';
  supSelect.appendChild(noSupOpt);

  const curSupplier = String(line.supplier || '').trim();
  let foundSupplier = false;
  for (const s of suppliers) {
    const opt = document.createElement('option');
    opt.value = s.name;
    opt.textContent = s.phone ? `${s.name} (${s.phone})` : s.name;
    if (curSupplier && s.name === curSupplier) {
      opt.selected = true;
      foundSupplier = true;
    }
    supSelect.appendChild(opt);
  }
  if (curSupplier && !foundSupplier) {
    const opt = document.createElement('option');
    opt.value = curSupplier;
    opt.textContent = curSupplier;
    opt.selected = true;
    supSelect.appendChild(opt);
  }
  supGroup.appendChild(supSelect);
  form.appendChild(supGroup);

  tSelect.addEventListener('change', () => {
    supGroup.classList.toggle('hidden', tSelect.value === 'labor_own');
  });

  const qtyRow = document.createElement('div');
  qtyRow.className = 'flex-row gap-8';
  qtyRow.appendChild(_fieldGroup('Количество', 'number', 'line-qty', { value: line.qty || '', inputmode: 'decimal', step: '0.01' }));
  qtyRow.appendChild(_fieldGroup('Ед. изм.', 'text', 'line-unit', { value: line.unit || '' }));
  form.appendChild(qtyRow);

  form.appendChild(_fieldGroup('Цена за ед.', 'number', 'line-unit-price', { value: line.unit_price || '', inputmode: 'decimal', step: '0.01' }));

  form.appendChild(_fieldGroup('Плановая сумма', 'number', 'line-plan-amount', {
    value: line.plan_amount,
    inputmode: 'decimal',
    step: '0.01',
    required: true
  }));

  const qtyInput = form.querySelector('[name="line-qty"]');
  const unitPriceInput = form.querySelector('[name="line-unit-price"]');
  const planInput = form.querySelector('[name="line-plan-amount"]');

  function _recalcPlan() {
    const q = parseFloat(qtyInput.value);
    const p = parseFloat(unitPriceInput.value);
    if (!isNaN(q) && !isNaN(p) && q > 0 && p > 0) {
      planInput.value = (q * p).toFixed(2);
    }
  }
  qtyInput.addEventListener('input', _recalcPlan);
  unitPriceInput.addEventListener('input', _recalcPlan);

  const noteGroup = document.createElement('div');
  noteGroup.className = 'form-group';
  const nLabel = document.createElement('label');
  nLabel.textContent = 'Примечание';
  noteGroup.appendChild(nLabel);
  const nInput = document.createElement('textarea');
  nInput.name = 'line-note';
  nInput.rows = 2;
  nInput.value = line.note || '';
  noteGroup.appendChild(nInput);
  form.appendChild(noteGroup);

  // Чекбокс «Закуплено»
  const purGroup = document.createElement('label');
  purGroup.className = 'form-check-row' + (tSelect.value === 'labor_own' ? ' hidden' : '');
  const purCheck = document.createElement('input');
  purCheck.type = 'checkbox';
  purCheck.name = 'line-purchased';
  purCheck.checked = _isTrueFlag(line.purchased);
  const purText = document.createElement('span');
  purText.textContent = 'Позиция уже закуплена (приобретена)';
  purGroup.appendChild(purCheck);
  purGroup.appendChild(purText);
  form.appendChild(purGroup);

  tSelect.addEventListener('change', () => {
    purGroup.classList.toggle('hidden', tSelect.value === 'labor_own');
  });

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Сохранить';
  saveBtn.addEventListener('click', async () => {
    const type = tSelect.value;
    const name = form.querySelector('[name="line-name"]').value.trim();
    const supplier = type === 'labor_own' ? '' : supSelect.value;
    const qty = parseFloat(qtyInput.value) || '';
    const unit = form.querySelector('[name="line-unit"]').value.trim();
    const unitPrice = parseFloat(unitPriceInput.value) || '';
    const planAmount = parseFloat(planInput.value) || 0;
    const note = form.querySelector('[name="line-note"]').value.trim();
    const purchased = type === 'labor_own' ? false : purCheck.checked;

    if (!name) {
      showToast('Укажите название позиции');
      return;
    }
    if (planAmount <= 0) {
      showToast('Плановая сумма должна быть больше 0');
      return;
    }

    line.type = type;
    line.name = name;
    line.supplier = supplier;
    line.qty = qty;
    line.unit = unit;
    line.unit_price = unitPrice;
    line.plan_amount = planAmount;
    line.purchased = purchased;
    line.note = note;
    line.updated_at = new Date().toISOString();

    await put('order_lines', line);
    await addToOutbox({ sheet: 'order_lines', data: line });
    scheduleSyncAfterChange();

    showToast('Позиция обновлена');
    _closeModal(overlay);
    renderOrderCard(pageContainer, { id: order.id });
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(form);
  dialog.appendChild(btnGroup);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Привязка внепланового расхода к позиции плана
 */
function _openLinkOpToLineDialog(op, lines, order, settings, pageContainer) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog';

  const title = document.createElement('h3');
  title.className = 'modal-title';
  title.textContent = 'Привязать расход к позиции';
  dialog.appendChild(title);

  const sub = document.createElement('div');
  sub.className = 'modal-subtitle';
  sub.textContent = `${fmtAmount.format(op.amount)} ${op.currency} · ${op.purpose || 'Расход'}`;
  dialog.appendChild(sub);

  const form = document.createElement('form');
  form.addEventListener('submit', e => e.preventDefault());

  const group = document.createElement('div');
  group.className = 'form-group';
  const label = document.createElement('label');
  label.textContent = 'Выберите позицию плана';
  group.appendChild(label);

  const select = document.createElement('select');
  for (const line of lines.filter(l => l.type !== 'labor_own')) {
    const opt = document.createElement('option');
    opt.value = line.id;
    opt.textContent = `${line.name} (${getOrderLineTypeName(line.type, settings)})`;
    select.appendChild(opt);
  }
  group.appendChild(select);
  form.appendChild(group);

  const btnGroup = document.createElement('div');
  btnGroup.className = 'modal-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Привязать';
  saveBtn.addEventListener('click', async () => {
    const selectedLineId = select.value;
    if (!selectedLineId) {
      showToast('Выберите позицию плана');
      return;
    }

    op.order_line_id = selectedLineId;
    op.updated_at = new Date().toISOString();
    await put('ops', op);
    await addToOutbox({ sheet: 'ops', data: op });
    scheduleSyncAfterChange();

    showToast('Расход привязан к позиции');
    _closeModal(overlay);
    renderOrderCard(pageContainer, { id: order.id });
  });

  btnGroup.appendChild(saveBtn);
  dialog.appendChild(form);
  dialog.appendChild(btnGroup);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'modal-close';
  closeBtn.textContent = '×';
  closeBtn.setAttribute('aria-label', 'Закрыть');
  closeBtn.addEventListener('click', () => _closeModal(overlay));
  dialog.appendChild(closeBtn);

  overlay.appendChild(dialog);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) _closeModal(overlay);
  });

  document.body.appendChild(overlay);
  overlay.offsetHeight;
  overlay.classList.add('visible');
}

/**
 * Завершение заказа (диалог с предложением создать долг при недоплате)
 */
async function _completeOrder(order, summary, pageContainer) {
  const price = parseFloat(order.price) || 0;
  const received = summary.received;
  const underpaid = price - received;
  const cur = order.currency;

  if (underpaid > 0) {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog';

    const title = document.createElement('h3');
    title.className = 'modal-title';
    title.textContent = 'Завершение заказа';
    dialog.appendChild(title);

    const desc = document.createElement('div');
    desc.className = 'p-12 bg-subtle radius-sm mb-16 font-sm';
    desc.innerHTML = `
      <p class="mb-8">Клиент оплатил заказ не полностью: получено <strong>${fmtAmount.format(received)} ${cur}</strong> из <strong>${fmtAmount.format(price)} ${cur}</strong>.</p>
      <p class="mb-0 text-warning font-bold">Остаток к оплате: ${fmtAmount.format(underpaid)} ${cur}.</p>
    `;
    dialog.appendChild(desc);

    const prompt = document.createElement('p');
    prompt.className = 'font-sm mb-16';
    prompt.textContent = 'Создать долг (Мне должны) на этот остаток без движения кассы?';
    dialog.appendChild(prompt);

    const btnGroup = document.createElement('div');
    btnGroup.className = 'modal-buttons flex-col gap-8';

    // Вариант 1: Завершить и создать долг
    const createDebtBtn = document.createElement('button');
    createDebtBtn.type = 'button';
    createDebtBtn.className = 'btn btn-primary';
    createDebtBtn.textContent = `Создать долг ${fmtAmount.format(underpaid)} ${cur} и завершить`;
    createDebtBtn.addEventListener('click', async () => {
      const now = new Date().toISOString();
      const debtId = crypto.randomUUID();

      // Создаём долг (cash_moved = FALSE)
      const newDebt = {
        id: debtId,
        direction: 'owed_to_me',
        counterparty: order.client || 'Клиент заказа',
        amount: underpaid,
        currency: cur,
        date: getTodayDateString(),
        due_date: '',
        purpose: `Остаток по заказу "${order.name}"`,
        order_id: order.id,
        cash_moved: false,
        status: 'open',
        note: `Автоматически создан при завершении заказа "${order.name}"`,
        created_at: now,
        updated_at: now,
        deleted: false
      };

      await put('debts', newDebt);
      await addToOutbox({ sheet: 'debts', data: newDebt });

      // Завершаем заказ
      order.status = 'done';
      order.closed_at = now;
      order.updated_at = now;
      await put('orders', order);
      await addToOutbox({ sheet: 'orders', data: order });
      scheduleSyncAfterChange();

      showToast('Заказ завершён, создан долг');
      _closeModal(overlay);
      renderOrderCard(pageContainer, { id: order.id });
    });
    btnGroup.appendChild(createDebtBtn);

    // Вариант 2: Завершить без долга
    const noDebtBtn = document.createElement('button');
    noDebtBtn.type = 'button';
    noDebtBtn.className = 'btn btn-secondary';
    noDebtBtn.textContent = 'Завершить без создания долга';
    noDebtBtn.addEventListener('click', async () => {
      const now = new Date().toISOString();
      order.status = 'done';
      order.closed_at = now;
      order.updated_at = now;
      await put('orders', order);
      await addToOutbox({ sheet: 'orders', data: order });
      scheduleSyncAfterChange();

      showToast('Заказ завершён');
      _closeModal(overlay);
      renderOrderCard(pageContainer, { id: order.id });
    });
    btnGroup.appendChild(noDebtBtn);

    dialog.appendChild(btnGroup);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.addEventListener('click', () => _closeModal(overlay));
    dialog.appendChild(closeBtn);

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    overlay.offsetHeight;
    overlay.classList.add('visible');

  } else {
    // Получено >= price -> просто завершаем
    if (!confirm('Завершить заказ? Плановые остатки расходов будут отброшены.')) return;
    const now = new Date().toISOString();
    order.status = 'done';
    order.closed_at = now;
    order.updated_at = now;
    await put('orders', order);
    await addToOutbox({ sheet: 'orders', data: order });
    scheduleSyncAfterChange();

    showToast('Заказ успешно завершён!');
    renderOrderCard(pageContainer, { id: order.id });
  }
}

/**
 * Копирование заказа как нового
 */
async function _copyOrder(order, lines) {
  if (!confirm(`Создать копию заказа "${order.name}" с плановыми позициями?`)) return;

  const now = new Date().toISOString();
  const newOrderId = crypto.randomUUID();

  const newOrder = {
    id: newOrderId,
    name: `${order.name} (копия)`,
    client: order.client || '',
    status: 'planned',
    currency: order.currency,
    price: order.price,
    start_date: getTodayDateString(),
    due_date: '',
    closed_at: '',
    note: order.note || '',
    created_at: now,
    updated_at: now,
    deleted: false
  };

  await put('orders', newOrder);
  await addToOutbox({ sheet: 'orders', data: newOrder });

  // Копируем плановые позиции (без фактов)
  for (const l of lines) {
    const newLine = {
      id: crypto.randomUUID(),
      order_id: newOrderId,
      type: l.type,
      name: l.name,
      supplier: l.supplier || '',
      qty: l.qty,
      unit: l.unit,
      unit_price: l.unit_price,
      plan_amount: l.plan_amount,
      currency: l.currency || order.currency,
      fact_amount: 0,
      purchased: false,
      note: l.note || '',
      sort: l.sort || Date.now(),
      created_at: now,
      updated_at: now,
      deleted: false
    };
    await put('order_lines', newLine);
    await addToOutbox({ sheet: 'order_lines', data: newLine });
  }

  scheduleSyncAfterChange();
  showToast('Заказ скопирован');
  navigate(`#/orders/${newOrderId}`);
}

// ============================================================
//  СПИСОК ЗАКУПОК (Агрегация и экспорт в WhatsApp)
// ============================================================

/**
 * Копирование текста в буфер обмена с fallback
 */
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
  } catch (e) {
    ok = false;
  }
  ta.remove();
  return ok;
}

function _parseNum(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (val === null || val === undefined || val === '') return 0;
  const s = String(val).replace(/\s+/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}

function _isTrueFlag(val) {
  return val === true || String(val).trim().toUpperCase() === 'TRUE';
}

/**
 * Построить агрегированные данные списка закупок (экспортируется для тестов)
 */
export function buildPurchaseListData(selectedOrders, fullData) {
  const { order_lines = [], ops = [], rates = [], settings = [] } = fullData || {};
  const baseCurrency = _getSetting(settings, 'base_currency', 'MDL');
  const orderLineTypes = getOrderLineTypes(settings);

  const selectedOrderIdsSet = new Set(selectedOrders.map(o => String(o.id)));
  const orderMap = new Map(selectedOrders.map(o => [String(o.id), o]));

  // Предварительно считаем факт для каждого заказа
  const summaryMap = new Map();
  for (const order of selectedOrders) {
    summaryMap.set(String(order.id), calcOrderSummary(order, order_lines, ops, rates, baseCurrency));
  }

  const groupsByType = {};
  const aggMap = new Map();

  for (const line of order_lines) {
    if (_isTrueFlag(line.deleted)) continue;
    const lineOrderId = String(line.order_id ?? '');
    if (!selectedOrderIdsSet.has(lineOrderId)) continue;

    const normType = String(line.type || 'other').trim() || 'other';
    if (normType === 'labor_own') continue;

    const order = orderMap.get(lineOrderId);
    if (!order) continue;

    const isLinePurchased = _isTrueFlag(line.purchased);
    const summary = summaryMap.get(lineOrderId);
    const factAmt = (summary && summary.factByLine && summary.factByLine[line.id]) || 0;
    const planAmt = _parseNum(line.plan_amount);
    const remainAmt = isLinePurchased ? 0 : Math.max(0, planAmt - factAmt);

    const planQty = _parseNum(line.qty);
    let remainQty = isLinePurchased ? 0 : planQty;
    if (!isLinePurchased && planQty > 0 && planAmt > 0) {
      if (factAmt >= planAmt) {
        remainQty = 0;
      } else {
        remainQty = Math.round(planQty * (remainAmt / planAmt) * 100) / 100;
      }
    }

    const normName = String(line.name ?? '').trim() || 'Без названия';
    const normUnit = String(line.unit ?? '').trim();
    const normCur = String(line.currency || order.currency || baseCurrency).trim() || baseCurrency;
    const key = `${normType}:::${normName.toLowerCase()}:::${normUnit.toLowerCase()}:::${normCur.toUpperCase()}`;

    if (!aggMap.has(key)) {
      aggMap.set(key, {
        id: line.id,
        type: normType,
        name: normName,
        unit: normUnit,
        totalPlanQty: 0,
        totalRemainQty: 0,
        hasQty: false,
        totalPlanAmt: 0,
        totalRemainAmt: 0,
        currency: normCur,
        orderNames: new Set(),
        notes: new Set(),
        suppliers: new Set(),
        unitPrices: new Set(),
        hasUnpurchasedLine: false,
        checked: false
      });
    }

    const item = aggMap.get(key);
    if (!isLinePurchased) {
      item.hasUnpurchasedLine = true;
    }
    if (planQty > 0) {
      item.hasQty = true;
      item.totalPlanQty = Math.round((item.totalPlanQty + planQty) * 100) / 100;
      item.totalRemainQty = Math.round((item.totalRemainQty + remainQty) * 100) / 100;
    }
    item.totalPlanAmt = Math.round((item.totalPlanAmt + planAmt) * 100) / 100;
    item.totalRemainAmt = Math.round((item.totalRemainAmt + remainAmt) * 100) / 100;
    item.orderNames.add(String(order.name ?? '').trim() || 'Заказ');

    const normNote = String(line.note ?? '').trim();
    if (normNote) {
      item.notes.add(normNote);
    }

    const normSupplier = String(line.supplier ?? '').trim();
    if (normSupplier) {
      item.suppliers.add(normSupplier);
    }

    const up = _parseNum(line.unit_price);
    if (up > 0) {
      item.unitPrices.add(up);
    }
  }

  // Если все объединённые строки по позиции уже отмечены как «Закуплено», помечаем checked = true
  for (const item of aggMap.values()) {
    item.checked = !item.hasUnpurchasedLine;
    if (!groupsByType[item.type]) groupsByType[item.type] = [];
    groupsByType[item.type].push(item);
  }

  const configuredKeys = orderLineTypes
    .map(t => t.key)
    .filter(k => k !== 'labor_own');
  const extraKeys = Object.keys(groupsByType).filter(k => !configuredKeys.includes(k));
  const categoryKeys = [...configuredKeys, ...extraKeys];

  // Сортировка внутри категорий
  for (const t of categoryKeys) {
    if (groupsByType[t]) {
      groupsByType[t].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    }
  }

  const allItems = Array.from(aggMap.values());
  const allSuppliers = [...new Set(
    allItems.flatMap(i => Array.from(i.suppliers))
  )].sort((a, b) => a.localeCompare(b, 'ru'));

  return {
    baseCurrency,
    settings,
    categoryKeys,
    groupsByType,
    allItems,
    allSuppliers
  };
}

/**
 * Формирование форматированного текста списка закупок для WhatsApp
 */
export function formatPurchaseWhatsAppText(selectedOrders, categoryKeys, groupsByType, settings = [], supplierFilter = 'all') {
  const TYPE_ICONS = {
    material: '📦',
    service: '🔧',
    overhead: '⚡',
    other: '📌'
  };

  const lines = [];
  lines.push('🛒 *Список закупок*');
  const orderNames = selectedOrders.map(o => String(o.name ?? '').trim() || 'Заказ').join(', ');
  lines.push(`Заказы: ${orderNames}`);
  if (supplierFilter && supplierFilter !== 'all') {
    lines.push(`Магазин / партнёр: ${supplierFilter === '__none__' ? 'Без магазина' : supplierFilter}`);
  }
  lines.push('──────────────────────');

  let totalItemsCount = 0;
  const totalsByCurrency = {};

  for (const catKey of categoryKeys) {
    const items = groupsByType[catKey];
    if (!items || items.length === 0) continue;

    lines.push('');
    const catName = getOrderLineTypeName(catKey, settings);
    const catIcon = TYPE_ICONS[catKey] || '📋';
    lines.push(`*${catIcon} ${catName}:*`);

    for (const item of items) {
      totalItemsCount++;
      const mark = item.checked ? '✅' : '▫️';
      let qtyPart = '';
      if (item.hasQty) {
        qtyPart = ` — ${item.totalRemainQty || item.totalPlanQty} ${item.unit || 'шт'}`;
      }

      let pricePart = '';
      const upArr = item.unitPrices ? Array.from(item.unitPrices).sort((a, b) => a - b) : [];
      if (upArr.length === 1) {
        pricePart = ` (цена: ${fmtAmount.format(upArr[0])} ${item.currency})`;
      } else if (upArr.length > 1) {
        pricePart = ` (цена: ${fmtAmount.format(upArr[0])}..${fmtAmount.format(upArr[upArr.length - 1])} ${item.currency})`;
      }

      let amtPart = '';
      if (item.totalRemainAmt > 0) {
        amtPart = ` [~${fmtAmount.format(item.totalRemainAmt)} ${item.currency}]`;
        totalsByCurrency[item.currency] = (totalsByCurrency[item.currency] || 0) + item.totalRemainAmt;
      }

      let supPart = '';
      if (item.suppliers && item.suppliers.size > 0) {
        supPart = ` · 🏪 ${Array.from(item.suppliers).join(', ')}`;
      }

      let orderPart = '';
      if (selectedOrders.length > 1) {
        orderPart = ` (${Array.from(item.orderNames).join(', ')})`;
      }

      lines.push(`${mark} *${item.name}*${qtyPart}${pricePart}${amtPart}${supPart}${orderPart}`);

      if (item.notes && item.notes.size > 0) {
        lines.push(`   💬 _Примечание: ${Array.from(item.notes).join('; ')}_`);
      }
    }
  }

  lines.push('');
  lines.push('──────────────────────');
  lines.push(`Всего позиций: ${totalItemsCount}`);
  const curEntries = Object.entries(totalsByCurrency).filter(([, sum]) => sum > 0);
  if (curEntries.length > 0) {
    const budgetStr = curEntries.map(([c, sum]) => `~${fmtAmount.format(sum)} ${c}`).join(' + ');
    lines.push(`Примерный бюджет: ${budgetStr}`);
  }

  return lines.join('\n');
}

/**
 * Диалог формирования списка закупок
 */
function _openPurchaseListDialog(selectedOrders, fullData, pageContainer) {
  try {
    const {
      baseCurrency,
      settings,
      categoryKeys,
      groupsByType,
      allItems,
      allSuppliers
    } = buildPurchaseListData(selectedOrders, fullData);

    const totalCount = allItems.length;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modal-wide purchase-modal';

    // Крестик закрытия
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Закрыть');
    closeBtn.addEventListener('click', () => _closeModal(overlay));
    dialog.appendChild(closeBtn);

    // Заголовок
    const title = document.createElement('h3');
    title.className = 'modal-title';
    title.textContent = '🛒 Список закупок';
    dialog.appendChild(title);

    const orderNamesList = selectedOrders.map(o => String(o.name ?? '').trim() || 'Заказ').join(', ');
    const subTitle = document.createElement('div');
    subTitle.className = 'purchase-modal-sub text-secondary font-xs mb-12';
    subTitle.textContent = `Заказы (${selectedOrders.length}): ${orderNamesList}`;
    dialog.appendChild(subTitle);

    // Если позиций нет
    if (totalCount === 0) {
      const emptyMsg = document.createElement('p');
      emptyMsg.className = 'placeholder-text my-24';
      emptyMsg.textContent = 'В выбранных заказах нет плановых позиций (материалов, услуг или накладных расходов).';
      dialog.appendChild(emptyMsg);

      const closeBottomBtn = document.createElement('button');
      closeBottomBtn.type = 'button';
      closeBottomBtn.className = 'btn btn-secondary w-full mt-16';
      closeBottomBtn.textContent = 'Закрыть';
      closeBottomBtn.addEventListener('click', () => _closeModal(overlay));
      dialog.appendChild(closeBottomBtn);

      overlay.appendChild(dialog);
      overlay.addEventListener('click', e => { if (e.target === overlay) _closeModal(overlay); });
      document.body.appendChild(overlay);
      overlay.offsetHeight;
      overlay.classList.add('visible');
      return;
    }

    // Фильтр: Все / Только остаток + Магазин/партнёр
    let showOnlyRemaining = false;
    let selectedSupplier = 'all';

    const filterWrap = document.createElement('div');
    filterWrap.className = 'purchase-filters flex-row gap-8 mb-12';

    const chipAll = document.createElement('button');
    chipAll.type = 'button';
    chipAll.className = 'chip active';
    chipAll.textContent = `Все (${totalCount})`;

    const remainingCount = allItems.filter(i => !i.checked && (i.hasQty ? i.totalRemainQty > 0 : i.totalRemainAmt > 0)).length;
    const chipRemain = document.createElement('button');
    chipRemain.type = 'button';
    chipRemain.className = 'chip';
    chipRemain.textContent = `К закупке (${remainingCount})`;

    chipAll.addEventListener('click', () => {
      showOnlyRemaining = false;
      chipAll.classList.add('active');
      chipRemain.classList.remove('active');
      _renderItems();
    });

    chipRemain.addEventListener('click', () => {
      showOnlyRemaining = true;
      chipRemain.classList.add('active');
      chipAll.classList.remove('active');
      _renderItems();
    });

    filterWrap.appendChild(chipAll);
    filterWrap.appendChild(chipRemain);

    if (allSuppliers.length > 0) {
      const supSelect = document.createElement('select');
      supSelect.className = 'purchase-supplier-select';
      supSelect.setAttribute('aria-label', 'Фильтр по магазину или партнёру');

      const optAll = document.createElement('option');
      optAll.value = 'all';
      optAll.textContent = 'Все магазины';
      supSelect.appendChild(optAll);

      for (const sName of allSuppliers) {
        const opt = document.createElement('option');
        opt.value = sName;
        opt.textContent = `🏪 ${sName}`;
        supSelect.appendChild(opt);
      }

      if (allItems.some(i => i.suppliers.size === 0)) {
        const optNone = document.createElement('option');
        optNone.value = '__none__';
        optNone.textContent = 'Без магазина';
        supSelect.appendChild(optNone);
      }

      supSelect.addEventListener('change', () => {
        selectedSupplier = supSelect.value;
        _renderItems();
      });
      filterWrap.appendChild(supSelect);
    }

    dialog.appendChild(filterWrap);

    // Контейнер списка позиций
    const itemsContainer = document.createElement('div');
    itemsContainer.className = 'purchase-items-container';
    dialog.appendChild(itemsContainer);

    // Итог и кнопка копирования для WhatsApp
    const footer = document.createElement('div');
    footer.className = 'purchase-modal-footer mt-16';

    const totalSummary = document.createElement('div');
    totalSummary.className = 'purchase-total-row flex-between align-center mb-12';
    footer.appendChild(totalSummary);

    function _getFilteredGroups() {
      const filteredGroups = {};
      const visibleItems = [];

      for (const catKey of categoryKeys) {
        let catItems = groupsByType[catKey] || [];
        if (showOnlyRemaining) {
          catItems = catItems.filter(i => !i.checked && (i.hasQty ? i.totalRemainQty > 0 : i.totalRemainAmt > 0));
        }
        if (selectedSupplier === '__none__') {
          catItems = catItems.filter(i => i.suppliers.size === 0);
        } else if (selectedSupplier !== 'all') {
          catItems = catItems.filter(i => i.suppliers.has(selectedSupplier));
        }
        filteredGroups[catKey] = catItems;
        visibleItems.push(...catItems);
      }

      return { filteredGroups, visibleItems };
    }

    function _updateFooterTotal(visibleItems) {
      const totalsByCur = {};
      for (const i of visibleItems) {
        if (i.totalRemainAmt > 0) {
          totalsByCur[i.currency] = (totalsByCur[i.currency] || 0) + i.totalRemainAmt;
        }
      }
      const entries = Object.entries(totalsByCur);
      const sumText = entries.length > 0
        ? entries.map(([c, sum]) => `${fmtAmount.format(sum)} ${c}`).join(' + ')
        : `0,00 ${baseCurrency}`;

      totalSummary.innerHTML = '';
      const lbl = document.createElement('span');
      lbl.className = 'font-bold';
      lbl.textContent = 'Всего к закупке:';
      const val = document.createElement('span');
      val.className = 'font-bold amount';
      val.textContent = sumText;
      totalSummary.appendChild(lbl);
      totalSummary.appendChild(val);
    }

    function _renderItems() {
      itemsContainer.innerHTML = '';
      const { filteredGroups, visibleItems } = _getFilteredGroups();
      _updateFooterTotal(visibleItems);

      if (visibleItems.length === 0) {
        const emptyFiltered = document.createElement('p');
        emptyFiltered.className = 'placeholder-text my-24';
        emptyFiltered.textContent = 'По выбранным фильтрам позиций нет.';
        itemsContainer.appendChild(emptyFiltered);
        return;
      }

      for (const catKey of categoryKeys) {
        const catItems = filteredGroups[catKey];
        if (!catItems || catItems.length === 0) continue;

        const catHeader = document.createElement('div');
        catHeader.className = 'purchase-cat-header';
        catHeader.textContent = `${getOrderLineTypeName(catKey, settings)} (${catItems.length})`;
        itemsContainer.appendChild(catHeader);

        for (const item of catItems) {
          const row = document.createElement('div');
          row.className = 'purchase-item-row' + (item.checked ? ' is-done' : '');

          // Чекбокс отметки (куплено)
          const check = document.createElement('div');
          check.className = 'purchase-item-check' + (item.checked ? ' checked' : '');
          check.textContent = item.checked ? '✓' : '';
          row.appendChild(check);

          // Инфо
          const body = document.createElement('div');
          body.className = 'purchase-item-body';

          const nameLine = document.createElement('div');
          nameLine.className = 'purchase-item-name';
          nameLine.textContent = item.name;

          if (item.suppliers && item.suppliers.size > 0) {
            const supBadge = document.createElement('span');
            supBadge.className = 'purchase-supplier-badge';
            supBadge.textContent = `🏪 ${Array.from(item.suppliers).join(', ')}`;
            nameLine.appendChild(supBadge);
          }

          if (selectedOrders.length > 1) {
            const ordBadge = document.createElement('span');
            ordBadge.className = 'purchase-order-badge';
            ordBadge.textContent = Array.from(item.orderNames).join(', ');
            nameLine.appendChild(ordBadge);
          }
          body.appendChild(nameLine);

          // Количество, цена и сумма
          const metaLine = document.createElement('div');
          metaLine.className = 'purchase-item-meta';

          let qtyStr = '';
          if (item.hasQty) {
            if (item.totalRemainQty !== item.totalPlanQty && item.totalPlanQty > 0) {
              qtyStr = `${item.totalRemainQty} из ${item.totalPlanQty} ${item.unit || 'шт'}`;
            } else {
              qtyStr = `${item.totalRemainQty || item.totalPlanQty} ${item.unit || 'шт'}`;
            }
          }

          let priceStr = '';
          const upArr = item.unitPrices ? Array.from(item.unitPrices).sort((a, b) => a - b) : [];
          if (upArr.length === 1) {
            priceStr = `по ${fmtAmount.format(upArr[0])} ${item.currency}`;
          } else if (upArr.length > 1) {
            priceStr = `по ${fmtAmount.format(upArr[0])}..${fmtAmount.format(upArr[upArr.length - 1])} ${item.currency}`;
          }

          const amtStr = item.totalRemainAmt > 0
            ? `~${fmtAmount.format(item.totalRemainAmt)} ${item.currency}`
            : 'Куплено';

          const metaParts = [];
          if (qtyStr) metaParts.push(qtyStr);
          if (priceStr) metaParts.push(priceStr);
          metaParts.push(amtStr);
          metaLine.textContent = metaParts.join(' · ');
          body.appendChild(metaLine);

          // Примечание
          if (item.notes && item.notes.size > 0) {
            const noteLine = document.createElement('div');
            noteLine.className = 'purchase-item-note';
            noteLine.textContent = `💬 ${Array.from(item.notes).join('; ')}`;
            body.appendChild(noteLine);
          }

          row.appendChild(body);

          // Клик по строке переключает чекбокс (куплено)
          row.addEventListener('click', () => {
            item.checked = !item.checked;
            _renderItems();
          });

          itemsContainer.appendChild(row);
        }
      }
    }

    _renderItems();

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn-primary w-full purchase-copy-btn';
    copyBtn.textContent = '📋 Скопировать список (WhatsApp)';
    copyBtn.addEventListener('click', async () => {
      const { filteredGroups } = _getFilteredGroups();
      const text = formatPurchaseWhatsAppText(selectedOrders, categoryKeys, filteredGroups, settings, selectedSupplier);
      const ok = await _copyToClipboard(text);
      if (ok) {
        showToast('Список скопирован для WhatsApp!');
      } else {
        showToast('Не удалось скопировать в буфер');
      }
    });
    footer.appendChild(copyBtn);

    dialog.appendChild(footer);

    overlay.appendChild(dialog);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) _closeModal(overlay);
    });

    document.body.appendChild(overlay);
    overlay.offsetHeight;
    overlay.classList.add('visible');
  } catch (err) {
    console.error('Ошибка формирования списка закупок:', err);
    showToast('Ошибка формирования списка закупок');
  }
}

// ============================================================
//  УТИЛИТЫ
// ============================================================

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

function _createDatalist(id, items) {
  const dl = document.createElement('datalist');
  dl.id = id;
  for (const it of items.slice(0, 50)) {
    const opt = document.createElement('option');
    opt.value = it;
    dl.appendChild(opt);
  }
  return dl;
}

function _getSetting(settings, key, def) {
  const s = settings.find(s => s.key === key);
  return s ? s.value : def;
}

function _getSettingJSON(settings, key, def) {
  const s = settings.find(s => s.key === key);
  if (!s) return def;
  try { return JSON.parse(s.value); }
  catch { return def; }
}
