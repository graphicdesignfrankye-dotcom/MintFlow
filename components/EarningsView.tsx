import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { Expense, UserSettings, PaymentMethod } from '../types';
import { HistoryEarnings } from './HistoryEarnings';
import { buildEarningsRows } from '../utils/monthlyEarnings';
import { resolveSpendingRule, refillCountsAsSpending, isCountedAtRefill } from '../utils/spendingRule';

interface EarningsViewProps {
  expenses: Expense[];
  allExpenses?: Expense[]; // tutto, comprese entrate e ricariche
  onClose: () => void;
  currency: string;
  settings: UserSettings;
}

export const EarningsView: React.FC<EarningsViewProps> = ({ expenses, allExpenses = [], onClose, currency, settings }) => {
  const rule = resolveSpendingRule(settings);

  const earnings = React.useMemo(() => {
    const countsAsSpending = (e: Expense) => {
      const desc = e.description.toLowerCase();
      let isRefill = desc.includes('ricarica');
      if (isRefill && refillCountsAsSpending(e, rule)) isRefill = false;
      const isAdjustment = desc.includes('aggiustamento') || desc.includes('modifica saldo') || (desc.includes('modifica') && desc.includes('contanti'));
      return !isRefill && !isAdjustment && !isCountedAtRefill(e, rule);
    };
    const profile = settings.currentProfile || 'personal';
    const spentByMonth: Record<string, number> = {};
    expenses.forEach(e => {
      if (!countsAsSpending(e)) return;
      const key = e.date.slice(0, 7);
      spentByMonth[key] = (spentByMonth[key] || 0) + e.amount;
    });
    const bankIncomes = allExpenses.filter(e => (e.profile || 'personal') === profile && e.paymentMethod === PaymentMethod.Bancomat);
    return buildEarningsRows({ bankIncomes, spentByMonth, allExpenses, wallets: settings.wallets });
  }, [expenses, allExpenses, settings.wallets, settings.currentProfile, rule]);

  return (
    <div className="fixed inset-0 bg-white dark:bg-gray-900 z-[80] overflow-y-auto animate-in slide-in-from-right duration-300">
      <div className="max-w-4xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 py-8 pb-24">
        <header className="flex items-center mb-8">
          <button onClick={onClose} className="p-2 hover:bg-emerald-50 dark:hover:bg-gray-800 rounded-full text-emerald-600 transition-colors">
            <ChevronLeft size={28} />
          </button>
        </header>
        {earnings.rows.length > 0 ? (
          <HistoryEarnings
            rows={earnings.rows}
            totalEarned={earnings.totalEarned}
            totalSpent={earnings.totalSpent}
            totalSaved={earnings.totalSaved}
            currency={currency}
          />
        ) : (
          <p className="text-center text-gray-400 font-bold py-20">Non ci sono ancora mesi chiusi da mostrare.</p>
        )}
      </div>
    </div>
  );
};
