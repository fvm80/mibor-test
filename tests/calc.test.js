// calc.test.js — Тесты бизнес-логики (calc.js)
// Данные и ожидаемые результаты из раздела 10 ТЗ
// Запускается в браузере как ES-модуль без сборки

import {
  round2,
  calcAvailable,
  calcDebtRemainder,
  calcDebtsTotal,
  calcOrderSummary,
  calcOrdersExpected,
  calcIncomeExpenseTotals,
  calcForecast
} from '../js/calc.js';
import { runDateTests } from './dates.test.js';
import { runRenderTests } from './render.test.js';
import { getOrderLineTypes, getOrderLineTypeName, getSuppliers, getNeedCategories } from '../js/db.js';
import { buildPurchaseListData, formatPurchaseWhatsAppText } from '../js/ui/orders.js';
import { isNeedClosed, groupWorkshopNeeds, formatNeedsWhatsAppText } from '../js/ui/needs.js';

// === Мини-фреймворк тестирования ===

const suites = [];
let currentSuite = null;

function describe(name, fn) {
  currentSuite = { name, tests: [] };
  suites.push(currentSuite);
  fn();
  currentSuite = null;
}

function it(name, fn) {
  const test = { name, passed: true, error: null };
  try {
    fn();
  } catch (err) {
    test.passed = false;
    test.error = err.message;
  }
  if (currentSuite) {
    currentSuite.tests.push(test);
  }
}

const assert = {
  equal(actual, expected, msg = '') {
    if (actual !== expected) {
      throw new Error(
        `${msg ? msg + ': ' : ''}ожидалось ${expected}, получено ${actual}`
      );
    }
  },
  closeTo(actual, expected, delta = 0.01, msg = '') {
    if (Math.abs(actual - expected) > delta) {
      throw new Error(
        `${msg ? msg + ': ' : ''}ожидалось ≈${expected} (±${delta}), получено ${actual}`
      );
    }
  },
  isTrue(value, msg = '') {
    if (value !== true) {
      throw new Error(`${msg ? msg + ': ' : ''}ожидалось true, получено ${value}`);
    }
  }
};

// === Общие тестовые данные ===

// Курсы: USD = 18.2 MDL, EUR = 20 MDL
const testRates = [
  { currency: 'USD', rate_auto: 18.2, rate_auto_at: '2026-11-22T10:00:00Z', rate_manual: null, mode: 'auto', source: 'test' },
  { currency: 'EUR', rate_auto: 20, rate_auto_at: '2026-11-22T10:00:00Z', rate_manual: null, mode: 'auto', source: 'test' }
];

// === ТЕСТ 10.1: Данные из черновика пользователя ===

describe('10.1 Данные из черновика', () => {
  // Операции
  const ops = [
    // Доход 1 900 USD, «Двери для Вовы»
    { id: 'op1', type: 'income', amount: 1900, currency: 'USD', date: '2026-11-20',
      counterparty: '', purpose: 'Двери для Вовы', category: '', order_id: '', order_line_id: '',
      debt_id: '', debt_role: '', note: '', deleted: false },
    // Доход 20 000 MDL, «продажа грузовика»
    { id: 'op2', type: 'income', amount: 20000, currency: 'MDL', date: '2026-11-20',
      counterparty: '', purpose: 'продажа грузовика', category: '', order_id: '', order_line_id: '',
      debt_id: '', debt_role: '', note: '', deleted: false },
    // Автоматический расход от долга с cash_moved=TRUE (7 600 MDL)
    { id: 'op3', type: 'expense', amount: 7600, currency: 'MDL', date: '2026-11-19',
      counterparty: '', purpose: 'за переоформление документов', category: '', order_id: '', order_line_id: '',
      debt_id: 'debt2', debt_role: 'principal', note: '', deleted: false }
  ];

  // Долги
  const debts = [
    // owed_to_me: 600 EUR, Олег, cash_moved=FALSE
    { id: 'debt1', direction: 'owed_to_me', counterparty: 'Олег', amount: 600, currency: 'EUR',
      date: '2026-11-20', due_date: '', purpose: 'за аренду', order_id: '',
      cash_moved: false, status: 'open', note: '', deleted: false },
    // owed_to_me: 7 600 MDL, cash_moved=TRUE
    { id: 'debt2', direction: 'owed_to_me', counterparty: '', amount: 7600, currency: 'MDL',
      date: '2026-11-19', due_date: '', purpose: 'за переоформление документов', order_id: '',
      cash_moved: true, status: 'open', note: '', deleted: false }
  ];

  it('Доступно USD = 1 900', () => {
    const avail = calcAvailable(ops, testRates, 'MDL');
    assert.closeTo(avail.byCurrency['USD'], 1900, 0.01);
  });

  it('Доступно MDL = 12 400 (20000 - 7600)', () => {
    const avail = calcAvailable(ops, testRates, 'MDL');
    assert.closeTo(avail.byCurrency['MDL'], 12400, 0.01);
  });

  it('Доступно в базовой MDL = 46 980 (12400 + 1900×18.2)', () => {
    const avail = calcAvailable(ops, testRates, 'MDL');
    assert.closeTo(avail.totalBase, 46980, 0.01);
  });

  it('Остаток долга Олега = 600 EUR', () => {
    const remainder = calcDebtRemainder(debts[0], ops);
    assert.closeTo(remainder, 600, 0.01);
  });

  it('Остаток долга за документы = 7 600 MDL', () => {
    const remainder = calcDebtRemainder(debts[1], ops);
    assert.closeTo(remainder, 7600, 0.01);
  });

  it('Мне должны EUR = 600', () => {
    const owed = calcDebtsTotal(debts, ops, testRates, 'owed_to_me', 'MDL');
    assert.closeTo(owed.byCurrency['EUR'], 600, 0.01);
  });

  it('Мне должны MDL = 7 600', () => {
    const owed = calcDebtsTotal(debts, ops, testRates, 'owed_to_me', 'MDL');
    assert.closeTo(owed.byCurrency['MDL'], 7600, 0.01);
  });

  it('Мне должны в базовой MDL = 19 600 (600×20 + 7600)', () => {
    const owed = calcDebtsTotal(debts, ops, testRates, 'owed_to_me', 'MDL');
    assert.closeTo(owed.totalBase, 19600, 0.01);
  });

  it('Итоги доходов (без долговых): income MDL = 20 000, USD = 1 900', () => {
    const totals = calcIncomeExpenseTotals(ops, testRates, 'MDL');
    assert.closeTo(totals.income.byCurrency['MDL'], 20000, 0.01);
    assert.closeTo(totals.income.byCurrency['USD'], 1900, 0.01);
  });

  it('Итоги расходов (без долговых): расходы = 0 (расход 7600 имеет debt_id)', () => {
    const totals = calcIncomeExpenseTotals(ops, testRates, 'MDL');
    // Расход op3 имеет debt_id, поэтому не считается
    const expenseMDL = totals.expense.byCurrency['MDL'] || 0;
    assert.closeTo(expenseMDL, 0, 0.01);
  });
});

// === ТЕСТ 10.2: Погашение ===

describe('10.2 Погашение долга Олега', () => {
  // Те же операции + погашение
  const ops = [
    { id: 'op1', type: 'income', amount: 1900, currency: 'USD', date: '2026-11-20',
      counterparty: '', purpose: 'Двери для Вовы', debt_id: '', debt_role: '', deleted: false },
    { id: 'op2', type: 'income', amount: 20000, currency: 'MDL', date: '2026-11-20',
      counterparty: '', purpose: 'продажа грузовика', debt_id: '', debt_role: '', deleted: false },
    { id: 'op3', type: 'expense', amount: 7600, currency: 'MDL', date: '2026-11-19',
      counterparty: '', purpose: 'за переоформление документов',
      debt_id: 'debt2', debt_role: 'principal', deleted: false },
    // Погашение 200 EUR от Олега (owed_to_me → income)
    { id: 'op4', type: 'income', amount: 200, currency: 'EUR', date: '2026-11-22',
      counterparty: 'Олег', purpose: 'погашение',
      debt_id: 'debt1', debt_role: 'repayment', deleted: false }
  ];

  const debts = [
    { id: 'debt1', direction: 'owed_to_me', counterparty: 'Олег', amount: 600, currency: 'EUR',
      date: '2026-11-20', purpose: 'за аренду', cash_moved: false, status: 'open', deleted: false },
    { id: 'debt2', direction: 'owed_to_me', counterparty: '', amount: 7600, currency: 'MDL',
      date: '2026-11-19', purpose: 'за переоформление документов',
      cash_moved: true, status: 'open', deleted: false }
  ];

  it('Остаток долга Олега = 400 EUR', () => {
    const remainder = calcDebtRemainder(debts[0], ops);
    assert.closeTo(remainder, 400, 0.01);
  });

  it('Доступно EUR = 200 (от погашения)', () => {
    const avail = calcAvailable(ops, testRates, 'MDL');
    assert.closeTo(avail.byCurrency['EUR'], 200, 0.01);
  });

  it('Мне должны EUR = 400 (после погашения)', () => {
    const owed = calcDebtsTotal(debts, ops, testRates, 'owed_to_me', 'MDL');
    assert.closeTo(owed.byCurrency['EUR'], 400, 0.01);
  });

  it('Мне должны в MDL уменьшились на 4 000 (200×20)', () => {
    // До погашения: 600×20 + 7600 = 19600
    // После: 400×20 + 7600 = 15600
    // Разница: 4000
    const owed = calcDebtsTotal(debts, ops, testRates, 'owed_to_me', 'MDL');
    assert.closeTo(owed.totalBase, 15600, 0.01);
  });

  it('Итоги доходов/расходов не меняются (операция с debt_id)', () => {
    const totals = calcIncomeExpenseTotals(ops, testRates, 'MDL');
    // Доходы: 1900 USD + 20000 MDL (op4 с debt_id не входит)
    assert.closeTo(totals.income.byCurrency['USD'], 1900, 0.01);
    assert.closeTo(totals.income.byCurrency['MDL'], 20000, 0.01);
    // EUR-дохода в итогах нет
    assert.closeTo(totals.income.byCurrency['EUR'] || 0, 0, 0.01);
  });
});

// === ТЕСТ 10.3: Заказ ===

describe('10.3 Заказ «Тестовый»', () => {
  const order = {
    id: 'order1', name: 'Тестовый', client: 'Клиент', status: 'in_progress',
    currency: 'USD', price: 1900, start_date: '2026-11-01', due_date: '',
    closed_at: '', note: '', deleted: false
  };

  const orderLines = [
    { id: 'line1', order_id: 'order1', type: 'material', name: 'материалы',
      qty: null, unit: '', unit_price: null, plan_amount: 600, currency: 'USD',
      fact_amount: null, note: '', sort: 1, deleted: false },
    { id: 'line2', order_id: 'order1', type: 'material', name: 'фурнитура',
      qty: null, unit: '', unit_price: null, plan_amount: 150, currency: 'USD',
      fact_amount: null, note: '', sort: 2, deleted: false },
    { id: 'line3', order_id: 'order1', type: 'overhead', name: 'электричество',
      qty: null, unit: '', unit_price: null, plan_amount: 40, currency: 'USD',
      fact_amount: null, note: '', sort: 3, deleted: false },
    { id: 'line4', order_id: 'order1', type: 'labor_own', name: 'моя работа',
      qty: null, unit: '', unit_price: null, plan_amount: 400, currency: 'USD',
      fact_amount: null, note: '', sort: 4, deleted: false }
  ];

  it('Плановые затраты = 790 (без labor_own)', () => {
    const summary = calcOrderSummary(order, orderLines, [], testRates, 'MDL');
    assert.closeTo(summary.plannedCosts, 790, 0.01);
  });

  it('Плановая прибыль (деньги) = 1 110', () => {
    const summary = calcOrderSummary(order, orderLines, [], testRates, 'MDL');
    assert.closeTo(summary.plannedProfit, 1110, 0.01);
  });

  it('Прибыль сверх моей работы = 710', () => {
    const summary = calcOrderSummary(order, orderLines, [], testRates, 'MDL');
    assert.closeTo(summary.profitAboveLabor, 710, 0.01);
  });

  // С фактическими данными
  const opsWithFact = [
    // Расход 640 USD на материалы
    { id: 'fop1', type: 'expense', amount: 640, currency: 'USD', date: '2026-11-15',
      order_id: 'order1', order_line_id: 'line1', debt_id: '', debt_role: '', deleted: false },
    // Поступление 950 USD от клиента
    { id: 'fop2', type: 'income', amount: 950, currency: 'USD', date: '2026-11-16',
      order_id: 'order1', order_line_id: '', debt_id: '', debt_role: '', deleted: false }
  ];

  it('Отклонение по материалам = +40 (перерасход)', () => {
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.deviationByLine['line1'], 40, 0.01);
  });

  it('Получено = 950', () => {
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.received, 950, 0.01);
  });

  it('Ожидается поступить = 950 (1900 - 950)', () => {
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.expectedIncome, 950, 0.01);
  });

  it('Ожидается потратить = 190 (фурнитура 150 + электричество 40)', () => {
    // Материалы: max(0, 600-640) = 0
    // Фурнитура: max(0, 150-0) = 150
    // Электричество: max(0, 40-0) = 40
    // labor_own не считается
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.expectedExpense, 190, 0.01);
  });

  it('Фактические затраты = 640', () => {
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.totalFactCosts, 640, 0.01);
  });

  it('Фактическая прибыль = 310 (950 - 640)', () => {
    const summary = calcOrderSummary(order, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.actualProfit, 310, 0.01);
  });

  // Завершение заказа
  it('При завершении: ожидаемые суммы = 0', () => {
    const doneOrder = { ...order, status: 'done' };
    const summary = calcOrderSummary(doneOrder, orderLines, opsWithFact, testRates, 'MDL');
    assert.closeTo(summary.expectedIncome, 0, 0.01);
    assert.closeTo(summary.expectedExpense, 0, 0.01);
  });
});

// === Тест round2 ===

describe('Утилита round2', () => {
  it('round2(1.005) = 1.01 или 1 (IEEE 754)', () => {
    // Из-за IEEE 754, 1.005 может округлиться как 1.00 или 1.01
    const result = round2(1.005);
    assert.isTrue(result === 1.0 || result === 1.01, `round2(1.005) = ${result}`);
  });

  it('round2(1.555) ≈ 1.56', () => {
    assert.closeTo(round2(1.555), 1.56, 0.01);
  });

  it('round2(0) = 0', () => {
    assert.equal(round2(0), 0);
  });
});

describe('Этап 4: calcOrdersExpected и calcForecast (Прогноз)', () => {
  it('calcOrdersExpected агрегирует ожидаемые суммы активных заказов', () => {
    const orders = [
      { id: 'o1', name: 'Заказ 1', status: 'in_progress', price: 1000, currency: 'USD' },
      { id: 'o2', name: 'Заказ 2', status: 'done', price: 500, currency: 'USD' }
    ];
    const lines = [
      { id: 'l1', order_id: 'o1', type: 'material', plan_amount: 300, currency: 'USD' }
    ];
    const ops = [
      { id: 'op1', order_id: 'o1', type: 'income', amount: 400, currency: 'USD' }
    ];
    const rates = [{ currency: 'USD', rate_manual: 18.2, mode: 'manual' }];
    const expected = calcOrdersExpected(orders, lines, ops, rates, 'MDL');

    // o1: expectedIncome = 1000 - 400 = 600 USD; expectedExpense = 300 USD; net = 300 USD
    // o2: done -> 0
    assert.equal(expected.incomeByCurrency['USD'], 600);
    assert.equal(expected.expenseByCurrency['USD'], 300);
    assert.equal(expected.netByCurrency['USD'], 300);
    assert.closeTo(expected.totalIncomeBase, 600 * 18.2, 0.01);
    assert.closeTo(expected.totalExpenseBase, 300 * 18.2, 0.01);
    assert.closeTo(expected.totalNetBase, 300 * 18.2, 0.01);
  });

  it('calcForecast считает итоговый баланс по формуле Доступно + Мне должны − Я должен + По заказам', () => {
    const available = { totalBase: 46980, byCurrency: { MDL: 12400, USD: 1900 } };
    const owedToMe = { totalBase: 19600, byCurrency: { MDL: 7600, EUR: 600 } };
    const iOwe = { totalBase: 2000, byCurrency: { MDL: 2000 } };
    const ordersExpected = {
      totalIncomeBase: 10920, // 600 USD * 18.2
      totalExpenseBase: 3640,  // 200 USD * 18.2
      incomeByCurrency: { USD: 600 },
      expenseByCurrency: { USD: 200 }
    };

    const forecast = calcForecast(available, owedToMe, iOwe, ordersExpected);

    // 46980 + 19600 - 2000 + 10920 - 3640 = 71860 MDL
    assert.equal(forecast.totalBase, 71860);

    // По валютам:
    // MDL: 12400 + 7600 - 2000 = 18000
    // USD: 1900 + 600 - 200 = 2300
    // EUR: 600
    assert.equal(forecast.byCurrency['MDL'], 18000);
    assert.equal(forecast.byCurrency['USD'], 2300);
    assert.equal(forecast.byCurrency['EUR'], 600);
  });

  it('calcForecast корректно определяет отрицательный прогноз (кассовый разрыв)', () => {
    const available = { totalBase: 1000, byCurrency: { MDL: 1000 } };
    const owedToMe = { totalBase: 0, byCurrency: {} };
    const iOwe = { totalBase: 5000, byCurrency: { MDL: 5000 } };
    const ordersExpected = {
      totalIncomeBase: 0,
      totalExpenseBase: 0,
      incomeByCurrency: {},
      expenseByCurrency: {}
    };

    const forecast = calcForecast(available, owedToMe, iOwe, ordersExpected);
    assert.equal(forecast.totalBase, -4000);
    assert.isTrue(forecast.totalBase < 0, 'Прогноз должен быть отрицательным');
  });
});

// Тесты модуля работы с датами
runDateTests(describe, it, assert);

// Тесты защиты от гонок отрисовки
runRenderTests(describe, it, assert);

// Тесты типов позиций плана, поставщиков и списка закупок
describe('Настройки позиций плана, магазины и список закупок', () => {
  it('getOrderLineTypes возвращает стандартные типы при пустых настройках', () => {
    const types = getOrderLineTypes([]);
    assert.equal(types.length, 5);
    assert.equal(types[0].key, 'material');
    assert.equal(getOrderLineTypeName('material', []), 'Материалы');
  });

  it('getOrderLineTypes поддерживает кастомные типы и переименования', () => {
    const settings = [{
      key: 'order_line_types',
      value: JSON.stringify([
        { key: 'material', name: 'Материалы' },
        { key: 'Транспортные расходы', name: 'Транспортные расходы' },
        { key: 'labor_own', name: 'Моя работа' }
      ])
    }];
    const types = getOrderLineTypes(settings);
    assert.equal(types.length, 3);
    assert.equal(getOrderLineTypeName('Транспортные расходы', settings), 'Транспортные расходы');
  });

  it('getSuppliers парсит и сортирует магазины и партнёров', () => {
    const settings = [{
      key: 'suppliers',
      value: JSON.stringify([
        { id: '2', name: 'Мастер ДСП', phone: '069111222', note: 'Распил' },
        { id: '1', name: 'Билдинг Маркет', phone: '', note: '' }
      ])
    }];
    const sups = getSuppliers(settings);
    assert.equal(sups.length, 2);
    assert.equal(sups[0].name, 'Билдинг Маркет');
    assert.equal(sups[1].phone, '069111222');
  });

  it('buildPurchaseListData корректно обрабатывает строковый deleted="FALSE", числа и большое число позиций', () => {
    const order = { id: 'o1', name: 'Большой заказ', currency: 'MDL', status: 'in_progress' };
    const lines = [
      { id: 'l1', order_id: 'o1', type: 'material', name: 100500, unit: 18, qty: '2,5', unit_price: '100', plan_amount: 250, currency: 'MDL', supplier: 'Эпицентр', note: 12345, deleted: 'FALSE' },
      { id: 'l2', order_id: 'o1', type: 'Транспортные расходы', name: 'Доставка', unit: 'рейс', qty: 1, unit_price: 300, plan_amount: 300, currency: 'MDL', supplier: 'Перевозчик', note: '', deleted: false },
      { id: 'l3', order_id: 'o1', type: 'labor_own', name: 'Сборка', plan_amount: 1000, currency: 'MDL', deleted: false },
      { id: 'l4', order_id: 'o1', type: 'material', name: 'Удалённый товар', plan_amount: 500, currency: 'MDL', deleted: 'TRUE' }
    ];
    for (let i = 0; i < 40; i++) {
      lines.push({
        id: `bulk_${i}`, order_id: 'o1', type: 'material', name: `Деталь ${i}`,
        qty: 2, unit: 'шт', unit_price: 10, plan_amount: 20, currency: 'MDL', deleted: false
      });
    }
    const settings = [
      { key: 'base_currency', value: 'MDL' },
      { key: 'order_line_types', value: JSON.stringify([
        { key: 'material', name: 'Материалы' },
        { key: 'Транспортные расходы', name: 'Транспортные расходы' },
        { key: 'labor_own', name: 'Моя работа' }
      ]) }
    ];

    const res = buildPurchaseListData([order], { order_lines: lines, ops: [], rates: [], settings });
    assert.equal(res.allItems.length, 42);
    assert.isTrue(res.categoryKeys.includes('Транспортные расходы'));
    assert.isTrue(res.allSuppliers.includes('Эпицентр'));

    const text = formatPurchaseWhatsAppText([order], res.categoryKeys, res.groupsByType, settings);
    assert.isTrue(text.includes('100500'));
    assert.isTrue(text.includes('🏪 Эпицентр'));
    assert.isTrue(text.includes('12345'));
    assert.isTrue(text.includes('Транспортные расходы'));
  });

  it('buildPurchaseListData учитывает отметку purchased ("Закуплено") по каждой позиции заказа', () => {
    const o1 = { id: 'o1', name: 'Кухня', currency: 'MDL', status: 'in_progress' };
    const o2 = { id: 'o2', name: 'Шкаф', currency: 'MDL', status: 'in_progress' };
    const lines = [
      { id: 'l1', order_id: 'o1', type: 'material', name: 'Фанера', qty: 2, unit: 'лист', plan_amount: 1000, currency: 'MDL', purchased: true },
      { id: 'l2', order_id: 'o2', type: 'material', name: 'Фанера', qty: 3, unit: 'лист', plan_amount: 1500, currency: 'MDL', purchased: 'FALSE' },
      { id: 'l3', order_id: 'o1', type: 'material', name: 'Петли', qty: 10, unit: 'шт', plan_amount: 400, currency: 'MDL', purchased: 'TRUE' }
    ];
    const res = buildPurchaseListData([o1, o2], {
      order_lines: lines,
      ops: [],
      rates: [],
      settings: [{ key: 'base_currency', value: 'MDL' }]
    });
    const fanera = res.allItems.find(i => i.name === 'Фанера');
    const petli = res.allItems.find(i => i.name === 'Петли');
    assert.equal(fanera.totalPlanQty, 5);
    assert.equal(fanera.totalRemainQty, 3);
    assert.equal(fanera.totalRemainAmt, 1500);
    assert.isTrue(!fanera.checked);

    assert.equal(petli.totalRemainQty, 0);
    assert.equal(petli.totalRemainAmt, 0);
    assert.isTrue(petli.checked);
  });
});

describe('Страница «Надо купить» (мастерская)', () => {
  it('getNeedCategories возвращает стандартные и пользовательские категории', () => {
    const def = getNeedCategories([]);
    assert.isTrue(def.includes('Инструмент'));
    assert.isTrue(def.includes('Еда'));

    const custom = getNeedCategories([
      { key: 'need_categories', value: JSON.stringify(['Инструмент', 'Станки', 'Чай и кофе']) }
    ]);
    assert.equal(custom.length, 3);
    assert.equal(custom[1], 'Станки');
  });

  it('groupWorkshopNeeds разделяет активные и купленные позиции и группирует по категориям', () => {
    const needs = [
      { id: 'n1', name: 'Фреза 8мм', category: 'Инструмент', qty: '1 шт', status: 'pending', created_at: '2026-12-05T10:00:00Z', deleted: false },
      { id: 'n2', name: 'Чай чёрный', category: 'Еда', qty: '2 уп', status: 'pending', created_at: '2026-12-05T11:00:00Z', deleted: false },
      { id: 'n3', name: 'Изолента', category: 'Электрика', status: 'bought_expense', closed_at: '2026-12-05T12:00:00Z', deleted: false },
      { id: 'n4', name: 'Губки', category: 'Хозтовары', status: 'bought_no_expense', closed_at: '2026-12-05T13:00:00Z', deleted: false },
      { id: 'n5', name: 'Удалено', category: 'Прочее', status: 'pending', deleted: true }
    ];

    const pendingRes = groupWorkshopNeeds(needs, [], { statusFilter: 'pending', categoryFilter: 'all' });
    assert.equal(pendingRes.pendingCount, 2);
    assert.equal(pendingRes.boughtCount, 2);
    assert.equal(pendingRes.orderedCategories.length, 2);
    assert.equal(pendingRes.grouped['Инструмент'][0].name, 'Фреза 8мм');

    const boughtRes = groupWorkshopNeeds(needs, [], { statusFilter: 'bought', categoryFilter: 'all' });
    assert.equal(boughtRes.filteredItems.length, 2);
    assert.isTrue(isNeedClosed(boughtRes.filteredItems[0]));

    const text = formatNeedsWhatsAppText(pendingRes.orderedCategories, pendingRes.grouped);
    assert.isTrue(text.includes('Фреза 8мм'));
    assert.isTrue(text.includes('Чай чёрный'));
  });
});

// === Экспорт для запуска ===

export async function runTests() {
  let passed = 0;
  let failed = 0;

  for (const suite of suites) {
    for (const test of suite.tests) {
      if (test.passed) passed++;
      else failed++;
    }
  }

  return { suites, passed, failed };
}
