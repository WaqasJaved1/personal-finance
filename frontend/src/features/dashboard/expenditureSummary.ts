import type { Transaction } from '../../api';

export interface ExpenditureSummary {
  month: string;
  throughDate: string;
  total: string;
  planned: string;
  balance: string;
  overBudget: boolean;
  progress: number;
  usage: string;
  expenseCount: number;
  categories: { name: string; amount: string; share: number }[];
  excludedCurrencies: { currency: string; count: number }[];
}

function formatNok(units: bigint, scale: number): string {
  const divisor = 10n ** BigInt(scale - 2);
  const ore = (units + divisor / 2n) / divisor;
  return `NOK ${(ore / 100n).toLocaleString('en-GB')}.${(ore % 100n).toString().padStart(2, '0')}`;
}

function percentage(value: bigint, total: bigint): number {
  if (total === 0n) return 0;
  return Number(((value > total ? total : value) * 10_000n) / total) / 100;
}

export function buildExpenditureSummary(transactions: readonly Transaction[], now: Date): ExpenditureSummary {
  const throughDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo' }).format(now);
  const startDate = `${throughDate.slice(0, 7)}-01`;
  const expenses = transactions.filter((transaction) => {
    const category = transaction.category?.trim().toLowerCase();
    return transaction.booking_date >= startDate
      && transaction.booking_date <= throughDate
      && transaction.amount.startsWith('-')
      && /[1-9]/.test(transaction.amount)
      && category !== 'income'
      && category !== 'transfers & savings';
  });
  const nokExpenses = expenses.filter((transaction) => transaction.currency === 'NOK');
  // Keep the API's full decimal precision while summing; round only for display.
  const scale = nokExpenses.reduce((maximum, transaction) =>
    Math.max(maximum, transaction.amount.split('.')[1]?.length ?? 0), 2);
  const factor = 10n ** BigInt(scale);
  const planned = 40_000n * factor;
  let total = 0n;
  const categories = new Map<string, { name: string; units: bigint }>();
  const foreignCurrencies = new Map<string, number>();

  for (const transaction of expenses) {
    if (transaction.currency !== 'NOK') {
      foreignCurrencies.set(transaction.currency, (foreignCurrencies.get(transaction.currency) ?? 0) + 1);
      continue;
    }
    const decimals = transaction.amount.split('.')[1]?.length ?? 0;
    const units = -BigInt(transaction.amount.replace('.', '')) * 10n ** BigInt(scale - decimals);
    total += units;
    const name = transaction.category?.trim() || 'Uncategorized';
    const key = name.toLowerCase();
    const category = categories.get(key);
    if (category) category.units += units;
    else categories.set(key, { name, units });
  }

  const usageTenths = (total * 1_000n + planned / 2n) / planned;
  return {
    month: new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'Europe/Oslo' }).format(now),
    throughDate,
    total: formatNok(total, scale),
    planned: formatNok(planned, scale),
    balance: formatNok(total > planned ? total - planned : planned - total, scale),
    overBudget: total > planned,
    progress: percentage(total, planned),
    usage: `${usageTenths / 10n}.${usageTenths % 10n}%`,
    expenseCount: nokExpenses.length,
    categories: [...categories.values()]
      .sort((a, b) => a.units === b.units ? a.name.localeCompare(b.name) : a.units > b.units ? -1 : 1)
      .map((category) => ({
        name: category.name,
        amount: formatNok(category.units, scale),
        share: percentage(category.units, total),
      })),
    excludedCurrencies: [...foreignCurrencies].sort(([a], [b]) => a.localeCompare(b))
      .map(([currency, count]) => ({ currency, count })),
  };
}
