import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../api';
import { buildExpenditureSummary } from './expenditureSummary';

const now = new Date('2026-12-16T12:00:00Z');

function expense(amount: string, category: string | null, overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 'synthetic-id', booking_date: '2026-12-05', amount, currency: 'NOK', category,
    account_number: 'synthetic-account', account_name: null, description: null, ...overrides,
  };
}

describe('monthly expenditure', () => {
  it('totals eligible outflows, groups categories and flags excluded currencies without netting income or refunds', () => {
    const summary = buildExpenditureSummary([
      expense('-2500', 'Housing'),
      expense('-125.10', 'Grocery'),
      expense('-0.20', 'grocery'),
      expense('-50', null),
      expense('-20', ' income '),
      expense('-3000', 'TRANSFERS & SAVINGS'),
      expense('2000', 'Grocery'),
      expense('-0.000', 'Other'),
      expense('-900', 'Other', { booking_date: '2026-11-30' }),
      expense('-700', 'Other', { booking_date: '2026-12-17' }),
      expense('-40', 'Shopping', { currency: 'EUR' }),
      expense('-60', 'Shopping', { currency: 'EUR' }),
    ], now);

    expect(summary.total).toBe('NOK 2,675.30');
    expect(summary.expenseCount).toBe(4);
    expect(summary.balance).toBe('NOK 37,324.70');
    expect(summary.categories.map(({ name, amount }) => ({ name, amount }))).toEqual([
      { name: 'Housing', amount: 'NOK 2,500.00' },
      { name: 'Grocery', amount: 'NOK 125.30' },
      { name: 'Uncategorized', amount: 'NOK 50.00' },
    ]);
    expect(summary.excludedCurrencies).toEqual([{ currency: 'EUR', count: 2 }]);
  });

  it('uses the Norwegian month and today rather than the UTC date', () => {
    const summary = buildExpenditureSummary([
      expense('-10', 'Grocery', { booking_date: '2026-11-30' }),
      expense('-20', 'Grocery', { booking_date: '2026-12-01' }),
      expense('-30', 'Grocery', { booking_date: '2026-12-02' }),
    ], new Date('2026-11-30T23:30:00Z'));
    expect(summary.month).toBe('December 2026');
    expect(summary.throughDate).toBe('2026-12-01');
    expect(summary.total).toBe('NOK 20.00');
  });

  it('sums full decimal strings exactly, including values beyond safe floating-point integers', () => {
    expect(buildExpenditureSummary([
      expense('-0.004', 'Other'), expense('-0.004', 'Other'),
    ], now).total).toBe('NOK 0.01');
    expect(buildExpenditureSummary([
      expense('-9007199254740993.10', 'Other'), expense('-0.20', 'Other'),
    ], now).total).toBe('NOK 9,007,199,254,740,993.30');
  });

  it.each([
    ['-10000', 25, false, 'NOK 30,000.00', '25.0%'],
    ['-40000', 100, false, 'NOK 0.00', '100.0%'],
    ['-40000.01', 100, true, 'NOK 0.01', '100.0%'],
    ['-60000', 100, true, 'NOK 20,000.00', '150.0%'],
  ])('compares %s against the exact plan and caps the visual line', (amount, progress, overBudget, balance, usage) => {
    const summary = buildExpenditureSummary([expense(amount, 'Other')], now);
    expect(summary.progress).toBe(progress);
    expect(summary.overBudget).toBe(overBudget);
    expect(summary.balance).toBe(balance);
    expect(summary.usage).toBe(usage);
  });

  it('represents no eligible expenditure without invalid chart percentages', () => {
    const summary = buildExpenditureSummary([], now);
    expect(summary.total).toBe('NOK 0.00');
    expect(summary.balance).toBe('NOK 40,000.00');
    expect(summary.progress).toBe(0);
    expect(summary.categories).toEqual([]);
  });
});
