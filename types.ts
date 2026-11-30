export enum PaymentMethod {
  Contanti = 'Contanti',
  Flash = 'Prepagata Flash',
  Revolut = 'Prepagata Revolut',
  AppQ8 = 'App Q8',
  Bancomat = 'Bancomat',
  Wallet4 = 'Wallet Extra 1',
  Wallet5 = 'Wallet Extra 2',
  Wallet6 = 'Wallet Extra 3'
}

export interface CategoryConfig {
  id: string;
  name: string;
  isSubscriptionDefault?: boolean;
  color?: string;
}

export type ProfileType = 'personal' | 'joint';

export interface Expense {
  id: string;
  description: string;
  amount: number;
  category: string;
  paymentMethod: PaymentMethod;
  date: string;
  isSubscription?: boolean;
  profile?: ProfileType; 
  isExtra?: boolean; // Nuovo: Indica se è una spesa Extra
  extraType?: 'given' | 'received' | 'income'; // Dato, Ricevuto, oppure entrata sul Contocorrente (es. stipendio)
  _isLocal?: boolean; // Flag per indicare se la spesa è salvata solo localmente (non sincronizzata)
  _syncAttempts?: number; // Numero di tentativi di sincronizzazione falliti
  _syncStuck?: boolean; // true se ha superato il numero massimo di tentativi
}

export interface WalletConfig {
  id: string;
  name: string;
  method: PaymentMethod;
  icon: 'zap' | 'wallet' | 'fuel' | 'credit-card';
  balanceOffset?: number; // Saldo manuale (offset)
}

// Regola opzionale "spese già contate alla ricarica" (evita il doppio conteggio con portafogli ricaricabili)
export interface SpendingRule {
  enabled: boolean;
  category: string;        // categoria a cui si applica
  walletMethods: string[]; // le spese di questa categoria pagate con questi metodi non si contano di nuovo
  refillMethods: string[]; // le ricariche (descrizione "Ricarica ...") pagate con questi metodi contano come spesa
  countedRefillWallets?: string[]; // nomi dei portafogli le cui ricariche ("Ricarica <nome>") contano sempre come spesa, per es. un conto cointestato
}

export interface UserSettings {
  name: string;
  monthlyBudget: number; // Budget Personale
  jointBudget?: number;  // Budget Cointestato
  currency: string;
  isDarkMode: boolean;
  wallets: WalletConfig[];
  categories: CategoryConfig[];
  language: 'it' | 'en';
  lastBudgetUpdate?: string; // Data update personale
  lastJointBudgetUpdate?: string; // Data update cointestato
  currentProfile: ProfileType; // Profilo attualmente selezionato
  monthlyOffset?: number; // Offset manuale per il totale spese mensile
  monthlyIncome?: number; // Nuovo: Entrate manuali
  monthlyOutcome?: number; // Nuovo: Uscite manuali
  lastOffsetDate?: string; // Data dell'ultimo offset manuale (per reset mensile)
  spendingRule?: SpendingRule; // se manca (utenti già esistenti) vale la regola storica, vedi utils/spendingRule.ts
  bankBalanceOffset?: number; // Saldo di partenza/correzione manuale del Contocorrente
  budgetHistory?: Record<string, { personal: number; joint?: number }>; // Storico budget per mese (YYYY-MM)
  cardWallets?: Record<string, string>; // nome carta in Wallet (minuscolo) -> metodo di pagamento, imparato alla prima conferma
}

export interface AiInsight {
  title: string;
  advice: string;
  type: 'saving' | 'warning' | 'tip';
}

export interface AppNotification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}
// Pagamento ricevuto in automatico (Apple Pay) e in attesa di conferma
export interface PendingExpense {
  id: string;
  user_id: string;
  merchant: string;
  amount: number;       // negativo = rimborso
  currency: string;     // codice ISO, per es. "EUR"
  card: string | null;
  occurred_at: string;
  source: string;
  status: 'pending' | 'confirmed' | 'dismissed';
  created_at: string;
}

export interface ApiToken {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}
