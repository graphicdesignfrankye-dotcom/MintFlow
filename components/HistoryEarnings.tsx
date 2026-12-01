import React from 'react';
import { format } from 'date-fns';
import { it } from 'date-fns/locale/it';
import { PiggyBank } from 'lucide-react';
import { EarningsRow } from '../utils/monthlyEarnings';

interface HistoryEarningsProps {
  rows: EarningsRow[];
  totalEarned: number;
  totalSpent: number;
  totalSaved: number;
  currency: string;
}

export const HistoryEarnings: React.FC<HistoryEarningsProps> = ({ rows, totalEarned, totalSpent, totalSaved, currency }) => {
  if (rows.length === 0) return null;
  const money = (n: number) => `${n < 0 ? '-' : ''}${currency}${Math.abs(n).toLocaleString('it-IT', { minimumFractionDigits: 2 })}`;

  return (
    <section className="mb-10 bg-white dark:bg-gray-800 rounded-[2rem] border border-emerald-100 dark:border-gray-700 shadow-sm p-6 space-y-5">
      <div className="flex items-center gap-3">
        <div className="bg-emerald-50 dark:bg-emerald-900/20 p-3 rounded-2xl text-emerald-500"><PiggyBank size={22} /></div>
        <div>
          <h2 className="text-xl font-black text-gray-800 dark:text-white">Guadagnato e avanzato</h2>
          <p className="text-xs text-gray-500">Mese per mese: entrate del Contocorrente, spese e quanto ti è avanzato</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-emerald-50 dark:bg-emerald-900/10 p-4 rounded-2xl">
          <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">Totale guadagnato</p>
          <p className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-1">{money(totalEarned)}</p>
        </div>
        <div className="bg-red-50 dark:bg-red-900/10 p-4 rounded-2xl">
          <p className="text-[10px] font-bold text-red-600 dark:text-red-400 uppercase tracking-widest">Totale speso</p>
          <p className="text-lg font-black text-red-700 dark:text-red-300 mt-1">{money(totalSpent)}</p>
        </div>
        <div className={`${totalSaved >= 0 ? 'bg-emerald-500 text-white' : 'bg-red-500 text-white'} p-4 rounded-2xl`}>
          <p className="text-[10px] font-bold uppercase tracking-widest opacity-80">Totale avanzato</p>
          <p className="text-lg font-black mt-1">{money(totalSaved)}</p>
        </div>
      </div>

      <div className="divide-y divide-gray-100 dark:divide-gray-700">
        {rows.map(r => (
          <div key={r.key} className="py-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-bold text-gray-800 dark:text-white capitalize">{format(r.month, 'MMMM yyyy', { locale: it })}</h3>
              <p className={`text-lg font-black ${r.saved >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                {r.saved >= 0 ? 'Avanzato ' : 'Mancano '}{money(Math.abs(r.saved))}
              </p>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Guadagnato {money(r.earned)} · Speso {money(r.spent)}
            </p>
            {r.wallets.length > 0 && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium mt-1">
                di cui nei portafogli: {r.wallets.map(w => `${w.name} ${money(w.balance)}`).join(' · ')}
              </p>
            )}
          </div>
        ))}
      </div>

      <p className="text-[10px] text-gray-400 leading-relaxed">
        Guadagnato = entrate del Contocorrente dal 25 del mese prima al 24 del mese. Avanzato = guadagnato meno speso.
        "Nei portafogli" è il saldo a fine mese calcolato dai movimenti, senza le correzioni manuali, e comprende anche quanto era avanzato nei mesi prima: è già dentro l'avanzato, non va sommato.
      </p>
    </section>
  );
};
