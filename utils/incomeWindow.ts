import type { Expense } from '../types';

// Le entrate "del mese" non partono dal primo: contano dal 25 del mese prima al 24 del mese in corso.
// Dal 25 in poi un'entrata vale per il mese dopo, così non conta mai in due mesi: per dicembre dal 25 novembre
// al 24 dicembre (lo stipendio del 27 novembre vale per dicembre, quello del 27 dicembre per gennaio).
const pad = (n: number) => String(n).padStart(2, '0');

export const incomeWindow = (ref: Date = new Date()) => {
  const y = ref.getFullYear();
  const m = ref.getMonth() + 1; // mese in corso, 1-12
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  return {
    start: `${prevY}-${pad(prevM)}-25`,
    end: `${y}-${pad(m)}-24`,
    startLabel: `25/${pad(prevM)}`
  };
};

// Entrata sul Contocorrente: aggiunta da lì (income) oppure un "Ho ricevuto" incassato con Bancomat
export const isBankIncome = (e: Pick<Expense, 'isExtra' | 'extraType'>) =>
  !!e.isExtra && (e.extraType === 'income' || e.extraType === 'received');

// Somma delle entrate del Contocorrente nel periodo, fino a oggi (quelle con data futura non contano ancora)
export const incomeInWindow = (movements: Expense[], ref: Date = new Date()) => {
  const { start, end } = incomeWindow(ref);
  const today = `${ref.getFullYear()}-${pad(ref.getMonth() + 1)}-${pad(ref.getDate())}`;
  return movements
    .filter(e => isBankIncome(e) && e.date >= start && e.date <= end && e.date <= today)
    .reduce((sum, e) => sum + e.amount, 0);
};
