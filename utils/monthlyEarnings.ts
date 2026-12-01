import type { Expense, WalletConfig } from '../types';
import { isBankIncome } from './incomeWindow';

const pad = (n: number) => String(n).padStart(2, '0');

// Saldo di un portafoglio a una certa data, con lo stesso calcolo della scheda Ricariche
// (ricariche e rimborsi ricevuti meno le spese fatte con quel portafoglio), ma contando solo i
// movimenti fino a quella data e senza le correzioni manuali del saldo.
export const walletBalanceAt = (wallet: WalletConfig, expenses: Expense[], upTo: string): number => {
  const name = wallet.name.toLowerCase();
  const isInflowOfThisWallet = (desc: string) =>
    desc.includes(`ricarica ${name}`) || desc.includes(`aggiustamento ${name}`) ||
    desc.includes(`modifica saldo ${name}`) || desc.includes(`modifica ${name}`);

  let balance = 0;
  for (const e of expenses) {
    if (e.date > upTo) continue;
    const desc = e.description.toLowerCase();
    const inflow = isInflowOfThisWallet(desc);
    const isExtraReceived = !!e.isExtra && e.extraType === 'received';
    if ((inflow && e.paymentMethod !== wallet.method) || (isExtraReceived && e.paymentMethod === wallet.method)) {
      balance += e.amount;
    }
    if (e.paymentMethod === wallet.method && !inflow && !isExtraReceived) {
      balance -= e.amount;
    }
  }
  return balance;
};

export interface EarningsRow {
  key: string;            // "2026-11"
  month: Date;            // primo del mese
  earned: number;         // guadagnato: entrate del Contocorrente dal 25 del mese prima al 24 del mese
  spent: number;          // speso: stesso totale mostrato per il mese nello Storico
  saved: number;          // avanzato = guadagnato - speso
  wallets: { name: string; balance: number }[]; // saldi dei portafogli a fine mese ("di cui nei portafogli")
}

// A quale mese appartiene un'entrata: dal 25 in poi vale per il mese dopo
const incomeMonthKey = (date: string) => {
  const [y, m, d] = date.split('-').map(Number);
  if (d < 25) return `${y}-${pad(m)}`;
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
};

// Entrate del Contocorrente per mese ("yyyy-MM"), con la finestra dal 25 al 24
export const earnedByMonthKey = (bankIncomes: Expense[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const e of bankIncomes) {
    if (!isBankIncome(e)) continue;
    const key = incomeMonthKey(e.date);
    out[key] = (out[key] || 0) + e.amount;
  }
  return out;
};

export const buildEarningsRows = (opts: {
  bankIncomes: Expense[];                 // entrate Bancomat del profilo
  spentByMonth: Record<string, number>;   // "yyyy-MM" -> speso contato
  allExpenses: Expense[];                 // per i saldi dei portafogli
  wallets: WalletConfig[];
  today?: Date;
}): { rows: EarningsRow[]; totalEarned: number; totalSpent: number; totalSaved: number } => {
  const today = opts.today ?? new Date();
  const currentKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;

  const earnedByMonth = earnedByMonthKey(opts.bankIncomes);

  // Solo i mesi conclusi, come il resto dello Storico
  const keys = Array.from(new Set([...Object.keys(earnedByMonth), ...Object.keys(opts.spentByMonth)]))
    .filter(k => k < currentKey)
    .sort((a, b) => b.localeCompare(a));

  const round = (n: number) => Math.round(n * 100) / 100;
  const rows: EarningsRow[] = keys.map(key => {
    const [y, m] = key.split('-').map(Number);
    const earned = round(earnedByMonth[key] || 0);
    const spent = round(opts.spentByMonth[key] || 0);
    const lastDay = new Date(y, m, 0).getDate();
    const monthEnd = `${key}-${pad(lastDay)}`;
    const wallets = opts.wallets
      .filter(w => w.name.toLowerCase() !== 'contanti')
      .map(w => ({ name: w.name, balance: round(walletBalanceAt(w, opts.allExpenses, monthEnd)) }))
      .filter(w => w.balance > 0.004);
    return { key, month: new Date(y, m - 1, 1), earned, spent, saved: round(earned - spent), wallets };
  });

  const sum = (f: (r: EarningsRow) => number) => round(rows.reduce((s, r) => s + f(r), 0));
  return { rows, totalEarned: sum(r => r.earned), totalSpent: sum(r => r.spent), totalSaved: sum(r => r.saved) };
};
