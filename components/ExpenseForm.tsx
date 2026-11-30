
import React, { useState, useEffect } from 'react';
import { CategoryConfig, Expense, PaymentMethod, WalletConfig } from '../types';
import { SmartCategorizer } from './SmartCategorizer';
import { ReceiptScanner } from './ReceiptScanner';
import { Loader2, Save, Repeat, Building, CreditCard, Banknote, Fuel, AlertTriangle, Check, Zap, Copy, ScanLine } from 'lucide-react';
import { isSameMonth, isAfter } from 'date-fns';
import { createPortal } from 'react-dom';

interface ExpenseFormProps {
  onSubmit: (expense: Omit<Expense, 'id'>) => Promise<void> | void;
  onCancel: () => void;
  initialData?: Partial<Expense>;
  currency?: string;
  wallets: WalletConfig[];
  categories: CategoryConfig[];
  expenses?: Expense[];
}

export const ExpenseForm: React.FC<ExpenseFormProps> = ({ 
  onSubmit, 
  onCancel, 
  initialData, 
  currency = '€', 
  wallets, 
  categories,
  expenses
}) => {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(PaymentMethod.Contanti);
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [isSubscription, setIsSubscription] = useState(false);
  const [refillCounts, setRefillCounts] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  
  // Stato per il modale di conferma personalizzato
  const [showConfirmModal, setShowConfirmModal] = useState<{show: boolean, type: 'future' | 'past' | 'duplicate' | null}>({
    show: false,
    type: null
  });

  useEffect(() => {
    if (initialData) {
      if (initialData.description !== undefined) setDescription(initialData.description);
      if (initialData.amount !== undefined) setAmount(initialData.amount.toString());
      if (initialData.category !== undefined) setCategory(initialData.category);
      if (initialData.paymentMethod !== undefined) setPaymentMethod(initialData.paymentMethod);
      if (initialData.date !== undefined) setDate(initialData.date);
      if (initialData.isSubscription !== undefined) setIsSubscription(initialData.isSubscription || false);
      setRefillCounts(!!initialData.refillCounts);
    } else {
      setCategory(categories[categories.length - 1]?.name || 'Altro');
    }
  }, [initialData, categories]);

  // Gemini sceglie tra i nomi dei portafogli dell'utente (più Bancomat): qui li riporto al metodo di pagamento
  const paymentOptions = [
    { name: PaymentMethod.Bancomat as string, method: PaymentMethod.Bancomat },
    ...wallets.map(w => ({ name: w.name, method: w.method }))
  ];

  const handleReceiptDetected = (data: { description: string; amount: number; category: string; paymentMethod?: string }) => {
    if (data.description) setDescription(data.description);
    if (data.amount > 0) setAmount(data.amount.toString());
    if (categories.some(c => c.name === data.category)) setCategory(data.category);
    const option = paymentOptions.find(o => o.name === data.paymentMethod);
    if (option) setPaymentMethod(option.method);
    setShowScanner(false);
  };

  const validateAndProcess = () => {
    const parsedAmount = parseFloat(amount.replace(',', '.'));
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      alert("Inserisci un importo valido");
      return;
    }

    // Replaced parseISO with native construction for local date
    const [y, m, d] = date.split('-').map(Number);
    const selectedDate = new Date(y, m - 1, d);
    
    // Replaced startOfToday with native date
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Controllo Duplicati
    if (expenses) {
      const isDuplicate = expenses.some(e => 
        e.id !== initialData?.id && // Ignora se stessi in caso di modifica
        e.amount === parsedAmount && 
        e.date === date && 
        e.description.toLowerCase().trim() === description.toLowerCase().trim()
      );

      if (isDuplicate) {
        setShowConfirmModal({ show: true, type: 'duplicate' });
        return;
      }
    }

    // Controllo data futura: Qualsiasi data strettamente successiva ad oggi
    if (isAfter(selectedDate, today)) {
      setShowConfirmModal({ show: true, type: 'future' });
      return;
    }

    // Controllo data passata (mesi precedenti)
    // Replaced startOfMonth with native date
    const startOfThisMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    
    if (!isSameMonth(selectedDate, today) && selectedDate < startOfThisMonth) {
      setShowConfirmModal({ show: true, type: 'past' });
      return;
    }

    executeSubmit();
  };

  // Una ricarica (descrizione con "ricarica") di norma non è una spesa: da qui si può scegliere di contarla
  const isRefillDescription = description.toLowerCase().includes('ricarica');

  const executeSubmit = async () => {
    setIsSubmitting(true);
    const parsedAmount = parseFloat(amount.replace(',', '.'));
    try {
      await onSubmit({
        description: description.trim() || 'Spesa senza nome',
        amount: parsedAmount,
        category: category || 'Altro',
        paymentMethod,
        date,
        isSubscription,
        refillCounts: isRefillDescription && refillCounts
      });
    } catch (err: any) {
      console.error("Errore salvataggio:", err);
      alert("Errore: " + err.message);
    } finally {
      setIsSubmitting(false);
      setShowConfirmModal({ show: false, type: null });
    }
  };

  const getPaymentIcon = (method: PaymentMethod) => {
    const wallet = wallets.find(w => w.method === method);
    if (wallet) return wallet.icon === 'zap' ? <Zap size={16} /> : wallet.icon === 'fuel' ? <Fuel size={16} /> : <CreditCard size={16} />;
    return method === PaymentMethod.Contanti ? <Banknote size={16} /> : <Building size={16} />;
  };

  return (
    <div className="relative">
      <form onSubmit={(e) => { e.preventDefault(); validateAndProcess(); }} className="space-y-3 sm:space-y-4">
        {!initialData?.id && (
          <button type="button" onClick={() => setShowScanner(true)} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border-2 border-dashed border-emerald-300 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 font-bold text-xs hover:bg-emerald-50 dark:hover:bg-emerald-900/20 transition-colors">
            <ScanLine size={16} /> Scansiona scontrino con AI
          </button>
        )}

        <div>
          <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Descrizione</label>
          <input 
            type="text" 
            value={description} 
            onChange={(e) => setDescription(e.target.value)} 
            placeholder="Cosa hai acquistato?" 
            className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-700 border-2 border-transparent focus:border-emerald-500 dark:text-white outline-none font-medium text-sm" 
            required 
          />
          <SmartCategorizer description={description} onSuggest={setCategory} categories={categories} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Importo</label>
            <input 
              type="text" 
              inputMode="decimal" 
              value={amount} 
              onChange={(e) => setAmount(e.target.value)} 
              placeholder={`0.00 ${currency}`} 
              className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-700 border-2 border-transparent focus:border-emerald-500 dark:text-emerald-400 outline-none font-bold text-lg" 
              required 
            />
          </div>
          <div>
            <label className="block text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Data</label>
            <input 
              type="date" 
              value={date} 
              onChange={(e) => setDate(e.target.value)} 
              className="w-full px-4 py-3 rounded-xl bg-gray-50 dark:bg-gray-700 border-2 border-transparent focus:border-emerald-500 dark:text-white outline-none font-medium text-sm" 
              required 
            />
          </div>
        </div>

        <button type="button" onClick={() => setIsSubscription(!isSubscription)} className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition-all ${isSubscription ? 'bg-emerald-50 border-emerald-500 text-emerald-600' : 'bg-gray-50 border-transparent text-gray-400'}`}>
          <div className="flex items-center gap-2 font-bold text-xs"><Repeat size={16} /> Abbonamento Ricorrente</div>
          <div className={`w-8 h-5 rounded-full relative transition-colors ${isSubscription ? 'bg-emerald-500' : 'bg-gray-300'}`}><div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${isSubscription ? 'left-4' : 'left-1'}`}></div></div>
        </button>

        {isRefillDescription && (
          <button type="button" role="checkbox" aria-checked={refillCounts} onClick={() => setRefillCounts(!refillCounts)} className={`w-full flex items-center justify-between p-3 rounded-xl border-2 transition-all text-left ${refillCounts ? 'bg-emerald-50 border-emerald-500 text-emerald-600' : 'bg-gray-50 border-transparent text-gray-400'}`}>
            <div className="text-xs">
              <div className="font-bold">Conta questa ricarica come spesa</div>
              <div className="text-[10px] font-medium opacity-80 mt-0.5">Per esempio la ricarica di una carta carburante pagata dal tuo conto: il saldo del portafoglio sale e la cifra conta nei totali.</div>
            </div>
            <div className={`shrink-0 ml-3 w-8 h-5 rounded-full relative transition-colors ${refillCounts ? 'bg-emerald-500' : 'bg-gray-300'}`}><div className={`absolute top-1 w-3 h-3 bg-white rounded-full transition-all ${refillCounts ? 'left-4' : 'left-1'}`}></div></div>
          </button>
        )}

        <div>
          <label className="block text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Metodo di Pagamento</label>
          <div className="grid grid-cols-2 gap-2 max-h-28 overflow-y-auto p-1 custom-scrollbar">
            {[PaymentMethod.Bancomat, ...wallets.map(w => w.method)].map((m) => (
              <button key={m} type="button" onClick={() => setPaymentMethod(m)} className={`flex items-center gap-2 px-3 py-2.5 rounded-lg text-[9px] font-bold border-2 transition-all ${paymentMethod === m ? 'bg-emerald-500 border-emerald-500 text-white shadow-md' : 'bg-white dark:bg-gray-800 border-emerald-50 dark:border-gray-700 text-gray-500'}`}>
                {getPaymentIcon(m)} <span className="truncate">{wallets.find(w => w.method === m)?.name || m}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-[9px] font-bold text-gray-400 uppercase tracking-widest mb-1.5 ml-1">Categoria</label>
          <div className="grid grid-cols-2 gap-2 max-h-28 overflow-y-auto p-1 custom-scrollbar">
            {categories.map((cat) => (
              <button key={cat.id} type="button" onClick={() => setCategory(cat.name)} className={`px-3 py-2.5 rounded-lg text-[10px] font-bold border-2 transition-all ${category === cat.name ? 'bg-emerald-500 border-emerald-500 text-white shadow-md' : 'bg-white dark:bg-gray-800 border-emerald-50 dark:border-gray-700 text-gray-500'}`}>
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onCancel} className="flex-1 px-4 py-3 rounded-xl border-2 border-gray-100 dark:border-gray-700 text-gray-400 font-bold hover:bg-gray-50 transition-colors text-sm">Annulla</button>
          <button type="submit" disabled={isSubmitting} className="flex-1 px-4 py-3 rounded-xl bg-emerald-500 text-white font-bold shadow-lg shadow-emerald-100 dark:shadow-none disabled:opacity-70 flex items-center justify-center gap-2 active:scale-95 transition-transform text-sm">
            {isSubmitting ? <Loader2 className="animate-spin" size={18} /> : <Save size={18} />} Salva
          </button>
        </div>
      </form>

      {showScanner && createPortal(
        <div className="fixed inset-0 z-[200]">
          <ReceiptScanner onDetected={handleReceiptDetected} onClose={() => setShowScanner(false)} categories={categories.map(c => c.name)} paymentMethods={paymentOptions.map(o => o.name)} />
        </div>,
        document.body
      )}

      {/* MODALE DI CONFERMA PERSONALIZZATO */}
      {showConfirmModal.show && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-6 bg-emerald-900/40 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white dark:bg-gray-800 rounded-[2.5rem] w-full max-w-xs p-8 shadow-[0_0_40px_-10px_rgba(16,185,129,0.3)] text-center animate-in zoom-in-95 duration-300 border-4 border-emerald-500">
            <div className="bg-emerald-100 dark:bg-emerald-900/30 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 text-emerald-600">
              {showConfirmModal.type === 'duplicate' ? <Copy size={32} /> : <AlertTriangle size={32} />}
            </div>
            <h3 className="text-xl font-bold text-gray-800 dark:text-white mb-2">
              {showConfirmModal.type === 'future' ? 'Data Futura' : showConfirmModal.type === 'duplicate' ? 'Possibile Duplicato' : 'Data Passata'}
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-8 leading-relaxed font-medium">
              {showConfirmModal.type === 'future' 
                ? 'Questa è una data futura, sei sicuro di voler aggiungere?' 
                : showConfirmModal.type === 'duplicate'
                ? 'Sembra che tu abbia già inserito una spesa identica in questa data. Vuoi procedere comunque?'
                : 'Questa è una data passata, verrà aggiunta allo storico'}
            </p>
            <div className="flex flex-col gap-3">
              <button 
                onClick={executeSubmit}
                disabled={isSubmitting}
                className="w-full py-4 bg-emerald-500 text-white rounded-2xl font-bold flex items-center justify-center gap-2 shadow-lg active:scale-95 hover:bg-emerald-600 transition-colors"
              >
                {isSubmitting ? <Loader2 className="animate-spin" size={18} /> : <Check size={18} />}
                {showConfirmModal.type === 'future' ? 'Si' : showConfirmModal.type === 'duplicate' ? 'Salva comunque' : 'Va bene!'}
              </button>
              <button 
                onClick={() => setShowConfirmModal({ show: false, type: null })}
                className="w-full py-3 text-gray-400 font-bold hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
              >
                {showConfirmModal.type === 'future' ? 'No' : 'Annulla'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
