import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Layout } from "./components/Layout";
import { Dashboard } from "./components/Dashboard";
import { ExpenseList } from "./components/ExpenseList";
import { ExpenseForm } from "./components/ExpenseForm";
import { AiInsights } from "./components/AiInsights";
import { SettingsView } from "./components/SettingsView";
import { RicaricheView } from "./components/RicaricheView";
import { SubscriptionsView } from "./components/SubscriptionsView";
import { ExtraView } from "./components/ExtraView";
import { ContoCorrenteView } from "./components/ContoCorrenteView";
import { PendingInbox } from "./components/PendingInbox";
import { Auth } from "./components/Auth";
import { AdminDashboard } from "./components/AdminDashboard";
import {
  Expense,
  UserSettings,
  PaymentMethod,
  WalletConfig,
  CategoryConfig,
  ProfileType,
  PendingExpense,
} from "./types";
import {
  Plus,
  Loader2,
  ShieldAlert,
  Mail,
  X,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { db, auth, supabase, pending } from "./services/supabase";
import { cardKeyOf, PendingSuggestion } from "./utils/pendingSuggestions";
import { incomeInWindow, incomeWindow } from "./utils/incomeWindow";
import { createDefaultSettings } from "./utils/defaultSettings";
import {
  mergeSavedSettings,
  resolveSpendingRule,
  refillCountsAsSpending,
  isCountedAtRefill,
} from "./utils/spendingRule";
import { format, isSameMonth } from "date-fns";

// Id dell'account a cui appartengono i dati salvati nel browser (impostazioni e cache delle spese)
const LOCAL_OWNER_KEY = "mintflow_local_owner";

const App: React.FC = () => {
  const [session, setSession] = useState<any>(null);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [allExpenses, setAllExpenses] = useState<Expense[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // STATO SICUREZZA (null = in controllo, true = bannato, false = attivo)
  const [isBanned, setIsBanned] = useState<boolean | null>(null);

  const [userSettings, setUserSettings] = useState<UserSettings>(() => {
    const saved = localStorage.getItem("mintflow_user_settings");
    const defaultSettings = createDefaultSettings();

    if (!saved) return defaultSettings;
    try {
      const parsed = JSON.parse(saved);
      // Se le impostazioni salvate non hanno la regola, l'utente esisteva già: mantiene quella storica
      const merged = {
        ...mergeSavedSettings(defaultSettings, parsed),
        currentProfile: "personal",
      };
      const now = new Date();
      const lastOffsetDate = merged.lastOffsetDate
        ? new Date(merged.lastOffsetDate)
        : null;
      if (!lastOffsetDate || !isSameMonth(lastOffsetDate, now)) {
        merged.monthlyOffset = 0;
        merged.lastOffsetDate = now.toISOString();
      }
      return merged;
    } catch {
      return defaultSettings;
    }
  });

  useEffect(() => {
    if (userSettings.isDarkMode) document.documentElement.classList.add("dark");
    else document.documentElement.classList.remove("dark");
  }, [userSettings.isDarkMode]);

  const expenses = useMemo(() => {
    const profile = userSettings.currentProfile || "personal";
    return allExpenses.filter(
      (e) => (e.profile || "personal") === profile && !e.isExtra,
    );
  }, [allExpenses, userSettings.currentProfile]);

  const extraExpenses = useMemo(() => {
    const profile = userSettings.currentProfile || "personal";
    return allExpenses.filter(
      (e) => (e.profile || "personal") === profile &&
        e.isExtra &&
        e.extraType !== "income",
    );
  }, [allExpenses, userSettings.currentProfile]);

  // Movimenti del Contocorrente: tutto ciò che è pagato o incassato con Bancomat
  const bankMovements = useMemo(() => {
    const profile = userSettings.currentProfile || "personal";
    return allExpenses.filter(
      (e) =>
        (e.profile || "personal") === profile &&
        e.paymentMethod === PaymentMethod.Bancomat,
    );
  }, [allExpenses, userSettings.currentProfile]);
  // Budget del mese: le entrate del Contocorrente dal 25 del mese prima. Se non ce n'è nessuna
  // vale il budget impostato a mano, così chi non registra le entrate non perde il budget.
  const incomeBudget = useMemo(() => incomeInWindow(bankMovements), [bankMovements]);
  const budgetFromIncome = incomeBudget > 0;
  const currentBudget = budgetFromIncome ? incomeBudget : userSettings.monthlyBudget;

  // Le impostazioni locali vengono salvate nel cloud solo dopo aver letto quelle del cloud:
  // così i dati rimasti nel browser da un altro account non finiscono sul profilo di un nuovo utente.
  const [cloudSettingsReady, setCloudSettingsReady] = useState(false);
  const ownerCheck = useRef<{ userId: string; isOtherOwner: boolean } | null>(null);

  // Carica le impostazioni dal Cloud quando la sessione è pronta
  useEffect(() => {
    const userId: string | undefined = session?.user?.id;
    if (!userId) {
      setCloudSettingsReady(false);
      return;
    }
    let cancelled = false;
    setCloudSettingsReady(false);

    // Dati locali di un altro account (stesso browser, uscita senza il pulsante Esci):
    // non devono passare al nuovo utente. Si controlla una volta sola per account.
    if (ownerCheck.current?.userId !== userId) {
      const owner = localStorage.getItem(LOCAL_OWNER_KEY);
      ownerCheck.current = { userId, isOtherOwner: owner !== userId };
      if (owner && owner !== userId) {
        console.log("Dati locali di un altro account: li azzero.");
        localStorage.removeItem("mintflow_cache_v2");
        localStorage.removeItem("mintflow_expenses");
        localStorage.removeItem("mintflow_user_settings");
        setAllExpenses([]);
        setUserSettings(createDefaultSettings());
      }
      localStorage.setItem(LOCAL_OWNER_KEY, userId);
    }
    const isOtherOwner = ownerCheck.current.isOtherOwner;

    const loadCloudSettings = async () => {
      try {
        console.log("Carico impostazioni dal cloud (profiles)...");
        const profile = await db.getProfile(userId);
        if (cancelled) return;
        if (profile?.settings) {
          console.log("Impostazioni cloud trovate:", profile.settings);
          setUserSettings((prev) => mergeSavedSettings(prev, profile.settings));
        } else if (isOtherOwner) {
          // Account nuovo (nessuna impostazione nel cloud) e dati locali non suoi: parte dai valori generici
          console.log("Account nuovo: parto dalle impostazioni generiche.");
          localStorage.removeItem("mintflow_cache_v2");
          setAllExpenses([]);
          setUserSettings(createDefaultSettings());
        }
      } catch (err) {
        console.error("Errore caricamento settings dal profilo:", err);
      } finally {
        if (!cancelled) setCloudSettingsReady(true);
      }
    };
    loadCloudSettings();

    // Rete lenta: dopo 10 secondi riprendo comunque a salvare
    const safety = setTimeout(() => {
      if (!cancelled) setCloudSettingsReady(true);
    }, 10000);
    return () => {
      cancelled = true;
      clearTimeout(safety);
    };
  }, [session?.user?.id]);

  // Sincronizzazione Realtime delle Impostazioni
  useEffect(() => {
    if (!session?.user?.id) return;

    // Ascolta i cambiamenti delle impostazioni dagli altri dispositivi tramite la tabella profiles
    const channelName = `settings_sync_${session.user.id}`;
    const existingChannel = supabase
      .getChannels()
      .find((c) => c.topic === `realtime:${channelName}`);
    if (existingChannel) {
      supabase.removeChannel(existingChannel);
    }

    const settingsChannel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${session.user.id}`,
        },
        (payload) => {
          if (payload.new.settings) {
            console.log(
              "Rilevato cambio impostazioni (realtime profiles)!",
              payload.new.settings,
            );
            setUserSettings((prev) => {
              // Evita aggiornamenti se i dati sono identici (prevenzione loop)
              const isSame =
                JSON.stringify(prev) === JSON.stringify(payload.new.settings);
              if (isSame) return prev;

              setSuccessToast("Impostazioni sincronizzate!");
              setTimeout(() => setSuccessToast(null), 2000);
              return mergeSavedSettings(prev, payload.new.settings);
            });
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(settingsChannel);
    };
  }, [session?.user?.id]);

  // Salva le impostazioni nel Cloud quando cambiano (con debounce)
  useEffect(() => {
    localStorage.setItem(
      "mintflow_user_settings",
      JSON.stringify(userSettings),
    );

    // Auto-registrazione budget nel mese corrente se manca
    const currentMonthKey = format(new Date(), "yyyy-MM");
    if (!userSettings.budgetHistory?.[currentMonthKey]) {
      const newHistory = { ...(userSettings.budgetHistory || {}) };
      newHistory[currentMonthKey] = {
        personal: userSettings.monthlyBudget,
        joint: userSettings.jointBudget,
      };
      setUserSettings((prev) => ({ ...prev, budgetHistory: newHistory }));
    }

    if (session?.user?.id && cloudSettingsReady) {
      const timeoutId = setTimeout(async () => {
        console.log("Salvataggio impostazioni in cloud (profiles)...");
        try {
          await db.updateProfileSettings(session.user.id, userSettings);
        } catch (err) {
          console.error("Errore salvataggio settings nel profilo:", err);
        }
      }, 3000); // 3 secondi di debounce per evitare troppe scritture

      return () => clearTimeout(timeoutId);
    }
  }, [userSettings, session, cloudSettingsReady]);

  const [activeTab, setActiveTab] = useState<
    | "dashboard"
    | "list"
    | "ricariche"
    | "ai"
    | "settings"
    | "subscriptions"
    | "extra"
    | "conto"
  >("dashboard");
  const [showForm, setShowForm] = useState(false);
  const [prefill, setPrefill] = useState<Partial<Expense> | null>(null);

  // Pagamenti automatici (Apple Pay) in attesa di conferma
  const [pendingItems, setPendingItems] = useState<PendingExpense[]>([]);
  const [pendingSource, setPendingSource] = useState<PendingExpense | null>(null);

  useEffect(() => {
    const userId = session?.user?.id;
    if (!userId) {
      setPendingItems([]);
      return;
    }
    let cancelled = false;
    const loadPending = async () => {
      try {
        const list = await pending.list(userId);
        if (!cancelled) setPendingItems(list);
      } catch (e) {
        // tabella non ancora creata o rete assente: la funzione resta semplicemente vuota
        console.warn("Bozze da confermare non disponibili:", e);
      }
    };
    loadPending();

    const channelName = `pending-expenses-${userId}`;
    const existing = supabase
      .getChannels()
      .find((c) => c.topic === `realtime:${channelName}`);
    if (existing) supabase.removeChannel(existing);
    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "pending_expenses",
          filter: `user_id=eq.${userId}`,
        },
        () => loadPending(),
      )
      .subscribe();

    // Se il telefono si è addormentato il realtime può perdere un evento: ricarico quando l'app torna visibile
    const onVisible = () => {
      if (document.visibilityState === "visible") loadPending();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id]);

  // --- LOGICA DI SICUREZZA INFALLIBILE ---
  useEffect(() => {
    let channel: any;

    const checkStatus = async (userId: string) => {
      console.log("[Security] Controllo stato per utente:", userId);
      try {
        const { data, error } = await supabase
          .from("profiles")
          .select("status")
          .eq("id", userId)
          .single();

        if (error) {
          console.warn("[Security] Errore database:", error.message || error);
          setIsBanned(false);
          return false;
        }

        console.log("[Security] Stato ricevuto dal DB:", data?.status);
        const banned = data?.status === "disabled";
        setIsBanned(banned);
        return banned;
      } catch (e: any) {
        console.warn("[Security] Errore critico:", e?.message || e);
        setIsBanned(false);
        return false;
      }
    };

    const initSecurity = async () => {
      // Timeout di sicurezza per evitare caricamento infinito
      const timeout = setTimeout(() => {
        if (isInitialLoading) {
          console.warn(
            "[Security] Inizializzazione in timeout, forzo avvio...",
          );
          setIsInitialLoading(false);
          setIsBanned(false);
        }
      }, 8000);

      const {
        data: { session: currentSession },
      } = await supabase.auth.getSession();
      console.log(
        "[Security] Sessione iniziale recuperata:",
        currentSession ? "Presente" : "Null",
      );
      setSession(currentSession);

      if (currentSession?.user) {
        // ...
        const banned = await checkStatus(currentSession.user.id);

        if (!banned) {
          const metadata = currentSession.user.user_metadata;
          const displayName =
            metadata.full_name ||
            metadata.display_name ||
            metadata.name ||
            currentSession.user.email?.split("@")[0] ||
            "Utente";
          setUserSettings((prev) => ({ ...prev, name: displayName }));
          await db.upsertProfile(
            currentSession.user.id,
            currentSession.user.email || "",
            displayName,
          );
        }

        const channelName = `security-${currentSession.user.id}`;
        // Rimuovi eventuali canali esistenti con lo stesso nome per evitare l'errore "after subscribe"
        const existingChannel = supabase
          .getChannels()
          .find((c) => c.topic === `realtime:${channelName}`);
        if (existingChannel) {
          await supabase.removeChannel(existingChannel);
        }

        channel = supabase
          .channel(channelName)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "profiles",
              filter: `id=eq.${currentSession.user.id}`,
            },
            (payload) => {
              console.log(
                "[Security] Realtime change rilevato:",
                payload.new.status,
              );
              setIsBanned(payload.new.status === "disabled");
            },
          )
          .subscribe();
      } else {
        setIsBanned(false);
      }
      clearTimeout(timeout);
      setIsInitialLoading(false);
    };

    initSecurity();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
      console.log(
        "[Auth] Evento AuthChange:",
        event,
        currentSession ? "Sessione presente" : "Sessione nulla",
      );
      setSession(currentSession);
      if (currentSession?.user) {
        // Ad ogni cambio sessione, riverifica
        const banned = await checkStatus(currentSession.user.id);
        if (!banned && event === "SIGNED_IN") {
          const metadata = currentSession.user.user_metadata;
          const displayName =
            metadata.full_name ||
            metadata.display_name ||
            metadata.name ||
            currentSession.user.email?.split("@")[0] ||
            "Utente";
          await db.upsertProfile(
            currentSession.user.id,
            currentSession.user.email || "",
            displayName,
          );
        }
      } else {
        setIsBanned(false);
        if (channel) supabase.removeChannel(channel);
      }
    });

    return () => {
      subscription.unsubscribe();
      if (channel) supabase.removeChannel(channel);
    };
  }, []);

  const fetchExpenses = useCallback(
    async (silent = false) => {
      if (!session?.user?.id || isBanned) return;
      try {
        if (!silent) setIsLoading(true);

        // 1. Prova a caricare dal server con timeout (aumentato a 60s)
        const fetchPromise = db.getExpenses(session.user.id);
        const timeoutPromise = new Promise<Expense[]>((_, reject) =>
          setTimeout(
            () => reject(new Error("Timeout caricamento dati (60s)")),
            60000,
          ),
        );

        let data = await Promise.race([fetchPromise, timeoutPromise]);

        // Sincronizza spese locali non salvate (offline sync)
        const MAX_SYNC_ATTEMPTS = 5;
        const cachedDataStr = localStorage.getItem("mintflow_cache_v2");
        if (cachedDataStr) {
          try {
            const cachedData: Expense[] = JSON.parse(cachedDataStr);
            const localUnsynced = cachedData.filter((e) => e._isLocal);

            if (localUnsynced.length > 0) {
              let syncCount = 0;
              let stuckCount = 0;
              // Spese che restano non sincronizzate (fallite o oltre il
              // limite di tentativi): NON vanno perse, vanno riportate
              // nella cache finale invece di essere sovrascritte.
              const stillUnsynced: Expense[] = [];

              for (const exp of localUnsynced) {
                const attempts = exp._syncAttempts || 0;
                try {
                  const { id, _isLocal, _syncAttempts, _syncStuck, ...expenseData } = exp;
                  if (id.startsWith("temp-")) {
                    // Nuova spesa
                    await db.addExpense(expenseData, session.user.id);
                  } else {
                    // Modifica spesa esistente
                    await db.updateExpense(id, expenseData);
                  }
                  syncCount++;
                } catch (e) {
                  console.error("Errore sync spesa locale:", e);
                  const newAttempts = attempts + 1;
                  if (newAttempts >= MAX_SYNC_ATTEMPTS) {
                    stuckCount++;
                    stillUnsynced.push({
                      ...exp,
                      _syncAttempts: newAttempts,
                      _syncStuck: true,
                    });
                  } else {
                    stillUnsynced.push({ ...exp, _syncAttempts: newAttempts });
                  }
                }
              }

              if (syncCount > 0) {
                // Ricarica dal server se abbiamo sincronizzato qualcosa
                data = await db.getExpenses(session.user.id);
                setSuccessToast(`Sincronizzate ${syncCount} spese offline!`);
                setTimeout(() => setSuccessToast(null), 3000);
              }

              // Riaggiungi le spese non ancora sincronizzate ai dati che
              // finiranno in cache, altrimenti spariscono senza essere
              // né sul server né più recuperabili in locale.
              if (stillUnsynced.length > 0) {
                data = [...stillUnsynced, ...data];
              }

              if (stuckCount > 0) {
                setSuccessToast(
                  `Attenzione: ${stuckCount} spesa/e non riescono a sincronizzarsi da un po'. Controlla la connessione.`,
                );
                setTimeout(() => setSuccessToast(null), 6000);
              }
            }
          } catch (e) {
            console.error("Errore lettura cache per sync:", e);
          }
        }

        // 2. Salva nella cache locale aggiornata
        localStorage.setItem("mintflow_cache_v2", JSON.stringify(data));

        setAllExpenses(data);

        // Controlla se ci sono dati locali da migrare (vecchia versione)
        const localData = localStorage.getItem("mintflow_expenses");
        if (localData) {
          try {
            const expensesToMigrate: Expense[] = JSON.parse(localData);
            if (expensesToMigrate.length > 0) {
              setIsSyncing(true);
              setSuccessToast(
                `Recupero di ${expensesToMigrate.length} vecchie spese in corso...`,
              );

              // Carica le spese una ad una
              for (const exp of expensesToMigrate.reverse()) {
                const { id, ...expenseData } = exp;
                await db.addExpense(
                  { ...expenseData, profile: "personal" },
                  session.user.id,
                );
              }

              // Ricarica le spese aggiornate dal server
              const updatedData = await db.getExpenses(session.user.id);
              setAllExpenses(updatedData);
              localStorage.setItem(
                "mintflow_cache_v2",
                JSON.stringify(updatedData),
              );

              setSuccessToast(
                "Dati recuperati e salvati in cloud con successo!",
              );
              setTimeout(() => setSuccessToast(null), 4000);
            }
            // Rimuovi i dati locali per non migrarli di nuovo
            localStorage.removeItem("mintflow_expenses");
          } catch (migrationErr: any) {
            console.warn(
              "Errore durante la migrazione:",
              migrationErr?.message || migrationErr,
            );
          } finally {
            setIsSyncing(false);
          }
        }
      } catch (err: any) {
        console.warn("Errore caricamento:", err?.message || err);
        setSuccessToast("Errore di rete. Uso cache offline!");
        setTimeout(() => setSuccessToast(null), 3000);

        // FALLBACK: Carica dalla cache locale se il server fallisce
        const cachedData = localStorage.getItem("mintflow_cache_v2");
        if (cachedData) {
          try {
            const parsedCache = JSON.parse(cachedData);
            setAllExpenses(parsedCache);
            setSuccessToast("Modalità Offline: Dati dalla cache");
            if (!silent)
              alert(
                "Impossibile connettersi al server. Mostro i dati salvati localmente.",
              );
          } catch (e) {
            console.error("Cache corrotta");
          }
        } else {
          if (!silent)
            alert(
              `Impossibile caricare le spese: ${err.message || "Errore di connessione"}`,
            );
        }
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [session, isBanned],
  );

  useEffect(() => {
    if (session?.user?.id) {
      // Carica subito dalla cache per velocità, poi aggiorna dal server
      const cachedData = localStorage.getItem("mintflow_cache_v2");
      if (cachedData) {
        try {
          setAllExpenses(JSON.parse(cachedData));
        } catch (e) {}
      }

      fetchExpenses();

      // Sottoscrizione realtime per mantenere sincronizzati i dispositivi
      const channelName = `public:expenses:user_id=eq.${session.user.id}`;
      const existingChannel = supabase
        .getChannels()
        .find((c) => c.topic === `realtime:${channelName}`);
      if (existingChannel) {
        supabase.removeChannel(existingChannel);
      }

      const expensesChannel = supabase
        .channel(channelName)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "expenses",
            filter: `user_id=eq.${session.user.id}`,
          },
          () => {
            console.log(
              "Cambiamento rilevato nel database, aggiorno le spese...",
            );
            fetchExpenses(true);
          },
        )
        .subscribe();

      return () => {
        supabase.removeChannel(expensesChannel);
      };
    }
  }, [session, fetchExpenses]);

  // --- INTEGRAZIONE IOS APP NATIVA ---
  useEffect(() => {
    const sendDataToIOS = () => {
      if (
        session?.user?.id &&
        !isInitialLoading &&
        !isLoading &&
        activeTab === "dashboard"
      ) {
        try {
          const currentMonthDate = new Date();
          const currentMonthExpenses = expenses.filter((e) => {
            const [y, m, d] = e.date.split("-").map(Number);
            const expenseDate = new Date(y, m - 1, d);
            return isSameMonth(expenseDate, currentMonthDate);
          });

          const rule = resolveSpendingRule(userSettings);
          const calculatedTotal = currentMonthExpenses
            .filter((e) => {
              const [y, m, d] = e.date.split("-").map(Number);
              const expenseDate = new Date(y, m - 1, d);
              if (expenseDate > new Date()) return false;

              let isRefill = e.description.toLowerCase().includes("ricarica");
              if (isRefill && refillCountsAsSpending(e, rule)) isRefill = false;

              const isAdjustment =
                e.description.toLowerCase().includes("aggiustamento") ||
                e.description.toLowerCase().includes("modifica");

              const countedAtRefill = isCountedAtRefill(e, rule);

              return !isRefill && !isAdjustment && !countedAtRefill;
            })
            .reduce((sum, e) => sum + e.amount, 0);

          let validOffset = 0;
          if (userSettings?.monthlyOffset) {
            const lastDate = userSettings.lastOffsetDate
              ? new Date(userSettings.lastOffsetDate)
              : null;
            if (lastDate && isSameMonth(lastDate, currentMonthDate)) {
              validOffset = userSettings.monthlyOffset;
            }
          }

          const totalCurrentMonth = Math.max(0, calculatedTotal + validOffset);
          const formattedSpeso = totalCurrentMonth.toFixed(2);

          const balances = userSettings.wallets.map((w) => {
            const name = w.name.toLowerCase();

            const totalIn = allExpenses
              .filter((e) => {
                const desc = e.description.toLowerCase();
                const isInflow =
                  desc.includes(`ricarica ${name}`) ||
                  desc.includes(`aggiustamento ${name}`) ||
                  desc.includes(`modifica saldo ${name}`) ||
                  desc.includes(`modifica ${name}`);
                const isExtraReceived =
                  e.isExtra &&
                  e.extraType === "received" &&
                  e.paymentMethod === w.method;

                return (
                  (isInflow && e.paymentMethod !== w.method) || isExtraReceived
                );
              })
              .reduce((sum, e) => sum + e.amount, 0);

            const totalOut = allExpenses
              .filter((e) => {
                const desc = e.description.toLowerCase();
                const isWalletMethod = e.paymentMethod === w.method;
                const isInflowOfThisWallet =
                  desc.includes(`ricarica ${name}`) ||
                  desc.includes(`aggiustamento ${name}`) ||
                  desc.includes(`modifica saldo ${name}`) ||
                  desc.includes(`modifica ${name}`);
                const isExtraReceived = e.isExtra && e.extraType === "received";

                const [y, m, d] = e.date.split("-").map(Number);
                const expenseDate = new Date(y, m - 1, d);
                const isFutureDate = expenseDate > new Date();

                return (
                  isWalletMethod &&
                  !isInflowOfThisWallet &&
                  !isExtraReceived &&
                  !isFutureDate
                );
              })
              .reduce((sum, e) => sum + e.amount, 0);

            const calculatedBalance = totalIn - totalOut;
            return {
              nome: w.name,
              saldo: Math.max(0, calculatedBalance + (w.balanceOffset || 0)),
            };
          });

          const recentTransactions = [...allExpenses]
            .sort((a, b) => {
              const [yA, mA, dA] = a.date.split("-").map(Number);
              const [yB, mB, dB] = b.date.split("-").map(Number);
              return (
                new Date(yB, mB - 1, dB).getTime() -
                new Date(yA, mA - 1, dA).getTime()
              );
            })
            .slice(0, 10)
            .map((e) => ({
              titolo: e.description,
              importo: e.amount,
              isIncome: !!(e.isExtra && e.extraType === "received"),
            }));

          if (
            (window as any).webkit &&
            (window as any).webkit.messageHandlers &&
            (window as any).webkit.messageHandlers.mintflowBridge
          ) {
            (window as any).webkit.messageHandlers.mintflowBridge.postMessage({
              spesoQuestoMese: formattedSpeso,
              portafogli: balances,
              movimenti: recentTransactions,
            });
          }
        } catch (error) {
          console.error("Errore invio dati a iOS:", error);
        }
      }
    };

    // Invia i dati subito (se siamo nella dashboard e i dati sono pronti)
    sendDataToIOS();

    // Invia i dati ogni volta che l'app torna in primo piano (es. riapertura app iOS)
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        sendDataToIOS();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [
    session,
    isInitialLoading,
    isLoading,
    allExpenses,
    expenses,
    userSettings,
    activeTab,
  ]);

  // --- RETRY SYNC AL RITORNO IN PRIMO PIANO ---
  // fetchExpenses() (che contiene anche il retry delle spese "_isLocal")
  // prima partiva SOLO quando l'oggetto `session` cambiava riferimento
  // (login/logout/refresh token). Se l'app viene semplicemente
  // sospesa e riportata in foreground (mobile, o riapertura scheda),
  // `session` non cambia e il retry non scattava mai: da qui il bisogno
  // di disconnettersi e riconnettersi per forzare la sincronizzazione.
  useEffect(() => {
    const handleForegroundRetry = () => {
      if (document.visibilityState === "visible" && session?.user?.id) {
        fetchExpenses(true); // silent: nessuno spinner, nessun alert
      }
    };
    document.addEventListener("visibilitychange", handleForegroundRetry);
    window.addEventListener("focus", handleForegroundRetry);
    return () => {
      document.removeEventListener("visibilitychange", handleForegroundRetry);
      window.removeEventListener("focus", handleForegroundRetry);
    };
  }, [session, fetchExpenses]);

  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleForcedLogout = async () => {
    console.log("[Logout] Logout forzato avviato...");
    setIsLoggingOut(true);

    // 1. Pulizia immediata della memoria locale
    try {
      console.log("[Logout] Inizio pulizia storage...");
      localStorage.clear();
      sessionStorage.clear();
      console.log("[Logout] Storage locale pulito con successo.");
    } catch (e: any) {
      console.error(
        "[Logout] Errore durante la pulizia dello storage:",
        e.message,
      );
    }

    try {
      // 2. Tentativo di logout tecnico con timeout
      console.log("[Logout] Chiamata a supabase.auth.signOut()...");
      const signOutPromise = supabase.auth.signOut();
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Timeout signOut")), 3000),
      );

      const result = await Promise.race([signOutPromise, timeoutPromise]);
      console.log("[Logout] Risultato signOut:", result);
      console.log("[Logout] Logout tecnico completato.");
    } catch (err: any) {
      console.warn(
        "[Logout] Logout tecnico fallito o in timeout, procedo comunque col reload:",
        err.message,
      );
    }

    // 3. Reindirizzamento forzato alla home con cache busting
    const targetUrl = window.location.origin + "?logout=" + Date.now();
    console.log("[Logout] Reindirizzamento finale a:", targetUrl);

    // Piccola pausa per permettere ai log di essere inviati e all'utente di vedere l'overlay
    setTimeout(() => {
      window.location.href = targetUrl;
    }, 500);
  };

  const handleUpdateWallets = async (newWallets: WalletConfig[]) => {
    setUserSettings((prev) => ({ ...prev, wallets: newWallets }));

    // Immediate sync to cloud
    if (session?.user?.id) {
      try {
        const newSettings = { ...userSettings, wallets: newWallets };
        await db.updateProfileSettings(session.user.id, newSettings);
        setSuccessToast("Portafogli sincronizzati!");
        setTimeout(() => setSuccessToast(null), 2000);
      } catch (e) {
        console.error("Error syncing wallets:", e);
      }
    }
  };

  const handleSaveExpense = async (
    expenseData: Omit<Expense, "id">,
    options?: { editId: string | null },
  ) => {
    // Di default modifica la spesa in prefill; options.editId permette di forzare nuovo (null) o un id preciso
    const editId = options ? options.editId : prefill?.id;
    if (!session?.user?.id) {
      setSuccessToast("Errore: Non sei connesso!");
      setTimeout(() => setSuccessToast(null), 3000);
      return;
    }

    // 1. UI Optimistic Update
    const tempId = "temp-" + Date.now();
    const optimisticExpense: Expense = {
      id: editId || tempId,
      ...expenseData,
      profile: userSettings.currentProfile,
      _isLocal: true, // Segna come locale finché non confermato
    };

    // Aggiorna subito la UI e la CACHE
    setAllExpenses((prev) => {
      const newState = editId
        ? prev.map((e) =>
            e.id === optimisticExpense.id ? optimisticExpense : e,
          )
        : [optimisticExpense, ...prev];
      localStorage.setItem("mintflow_cache_v2", JSON.stringify(newState));
      return newState;
    });

    setShowForm(false);
    setPrefill(null);
    setSuccessToast("Salvataggio in corso...");

    // 2. Background Sync con Timeout
    try {
      const dataToSave = {
        ...expenseData,
        profile: userSettings.currentProfile,
      };

      const savePromise = editId
        ? db.updateExpense(editId, dataToSave)
        : db.addExpense(dataToSave, session.user.id);

      // Timeout di 60 secondi per evitare blocchi (aumentato per connessioni lente)
      const timeoutPromise = new Promise<Expense>((_, reject) =>
        setTimeout(
          () =>
            reject(new Error("Timeout: Il server non risponde in tempo (60s)")),
          60000,
        ),
      );

      const saved = await Promise.race([savePromise, timeoutPromise]);

      // Sostituisci l'ID temporaneo con quello reale se era un nuovo inserimento
      setAllExpenses((prev) => {
        const newState = prev.map((e) =>
          e.id === (editId || tempId) ? { ...saved, _isLocal: false } : e,
        );
        localStorage.setItem("mintflow_cache_v2", JSON.stringify(newState));
        return newState;
      });

      setSuccessToast("Salvato!");
      setTimeout(() => setSuccessToast(null), 2000);
    } catch (err: any) {
      // Rollback in caso di errore
      console.error("Errore salvataggio:", err);
      setSuccessToast("Errore salvataggio!");
      setTimeout(() => setSuccessToast(null), 3000);

      // Mostra un messaggio più dettagliato
      const errorMsg = err.message || "Errore sconosciuto";
      alert(
        `Impossibile salvare la spesa sul server: ${errorMsg}. La spesa rimarrà salvata localmente.`,
      );

      // NON RIMUOVERE LA SPESA, lasciala come locale (_isLocal=true)
      // Così l'utente non perde i dati.
      // In futuro potremmo aggiungere un meccanismo di retry.
    }
  };

  const removePending = (id: string) =>
    setPendingItems((prev) => prev.filter((p) => p.id !== id));

  // Ricorda a quale portafoglio appartiene la carta, così dalla prossima volta viene proposto da solo
  const learnCardWallet = (card: string | null, method: string) => {
    const key = cardKeyOf(card);
    if (!key || userSettings.cardWallets?.[key] === method) return;
    setUserSettings((prev) => ({
      ...prev,
      cardWallets: { ...(prev.cardWallets || {}), [key]: method },
    }));
  };

  const pendingToExpense = (
    p: PendingExpense,
    s: PendingSuggestion,
  ): Partial<Expense> => ({
    description: p.merchant,
    amount: Math.abs(p.amount),
    category: s.category,
    paymentMethod: s.paymentMethod,
    date: format(new Date(p.occurred_at), "yyyy-MM-dd"),
  });

  const markPending = async (p: PendingExpense, status: "confirmed" | "dismissed") => {
    removePending(p.id);
    try {
      await pending.setStatus(p.id, status);
    } catch (e) {
      console.error("Errore aggiornamento bozza:", e);
      // la bozza resta in attesa sul server: al prossimo caricamento ricompare
    }
  };

  // Conferma con un tocco: categoria e portafoglio sono già noti
  const handleConfirmPending = async (p: PendingExpense, s: PendingSuggestion) => {
    const base = pendingToExpense(p, s);
    await handleSaveExpense(
      {
        description: base.description!,
        amount: base.amount!,
        category: base.category!,
        paymentMethod: base.paymentMethod!,
        date: base.date!,
        isSubscription: false,
        isExtra: false,
      },
      { editId: null },
    );
    learnCardWallet(p.card, base.paymentMethod as string);
    await markPending(p, "confirmed");
  };

  // Apre il modulo già compilato per completare o correggere
  const handleEditPending = (p: PendingExpense, s: PendingSuggestion) => {
    setPendingSource(p);
    setPrefill(pendingToExpense(p, s));
    setShowForm(true);
  };

  // Rimborso: si registra come entrata sul Contocorrente (Bancomat), come le altre entrate
  const handleConfirmRefund = async (p: PendingExpense) => {
    await handleSaveExpense(
      {
        description: `Rimborso ${p.merchant}`,
        amount: Math.abs(p.amount),
        category: "Entrata",
        paymentMethod: PaymentMethod.Bancomat,
        date: format(new Date(p.occurred_at), "yyyy-MM-dd"),
        isExtra: true,
        extraType: "income",
      },
      { editId: null },
    );
    await markPending(p, "confirmed");
  };

  const handleDismissPending = async (p: PendingExpense) => {
    await markPending(p, "dismissed");
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      setIsSyncing(true);
      await db.deleteExpense(id);
      setAllExpenses((prev) => prev.filter((e) => e.id !== id));
      setSuccessToast("Spesa eliminata!");
      setTimeout(() => setSuccessToast(null), 3000);
    } catch (err: any) {
      alert(`Errore durante l'eliminazione: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncSubscriptions = async () => {
    if (!session?.user?.id || allExpenses.length === 0) return;

    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1; // 1-indexed
    const currentMonthStr = `${currentYear}-${String(currentMonth).padStart(2, "0")}`;

    // 1. Trova TUTTE le spese che sono segnate come abbonamento (indipendentemente dalla categoria)
    //    Questo è fondamentale per trovare la catena di abbonamenti attiva.
    const allSubs = allExpenses.filter((e) => e.isSubscription);

    // 2. Trova gli abbonamenti che sono già presenti nel mese corrente
    const currentMonthSubs = allSubs.filter((e) => {
      const [y, m] = e.date.split("-").map(Number);
      return `${y}-${String(m).padStart(2, "0")}` === currentMonthStr;
    });

    // 3. Trova gli abbonamenti dei mesi passati che NON hanno ancora un corrispettivo nel mese corrente
    const subsToDuplicate = allSubs.filter((oldSub) => {
      const [y, m] = oldSub.date.split("-").map(Number);
      const expenseMonthStr = `${y}-${String(m).padStart(2, "0")}`;

      // Se è già del mese corrente, ignoralo
      if (expenseMonthStr === currentMonthStr) return false;

      // Controlla se esiste già un abbonamento con la stessa descrizione nel mese corrente
      const alreadyExistsInCurrentMonth = currentMonthSubs.some(
        (newSub) =>
          newSub.description.toLowerCase().trim() ===
          oldSub.description.toLowerCase().trim(),
      );

      return !alreadyExistsInCurrentMonth;
    });

    // 4. Filtra per mantenere solo l'istanza più recente di ogni abbonamento da duplicare
    const uniqueSubsToDuplicate = Array.from(
      new Map(
        subsToDuplicate.map((sub) => [
          sub.description.toLowerCase().trim(),
          sub,
        ]),
      ).values(),
    );

    if (uniqueSubsToDuplicate.length === 0) {
      setSuccessToast("Tutti gli abbonamenti sono già aggiornati!");
      setTimeout(() => setSuccessToast(null), 3000);
      return;
    }

    setIsSyncing(true);
    try {
      const operations = uniqueSubsToDuplicate.map(async (sub: Expense) => {
        const [, , dStr] = sub.date.split("-");
        const d = parseInt(dStr, 10);
        const lastDayOfCurrentMonth = new Date(
          currentYear,
          currentMonth,
          0,
        ).getDate();
        const safeDay = Math.min(d, lastDayOfCurrentMonth);
        const newDate = `${currentMonthStr}-${String(safeDay).padStart(2, "0")}`;

        const newExpenseData = {
          description: sub.description,
          amount: sub.amount,
          category: sub.category,
          paymentMethod: sub.paymentMethod,
          date: newDate,
          isSubscription: true, // Il nuovo è un abbonamento attivo
          profile: sub.profile,
          isExtra: sub.isExtra,
          extraType: sub.extraType,
        };

        // Aggiungi la nuova spesa per il mese corrente
        const newExpense = await db.addExpense(newExpenseData, session.user.id);

        // Aggiorna la vecchia spesa: NON è più un abbonamento attivo, ma una semplice spesa storica
        await db.updateExpense(sub.id, { isSubscription: false });

        return { newExpense, oldId: sub.id };
      });

      const results = await Promise.all(operations);

      // Aggiorna lo stato locale: aggiungi i nuovi e aggiorna i vecchi
      setAllExpenses((prev) => {
        let updated = [...prev];

        results.forEach(({ newExpense, oldId }) => {
          // Aggiungi nuovo
          updated = [newExpense, ...updated];

          // Aggiorna vecchio (isSubscription: false)
          const oldIndex = updated.findIndex((e) => e.id === oldId);
          if (oldIndex !== -1) {
            updated[oldIndex] = { ...updated[oldIndex], isSubscription: false };
          }
        });

        return updated;
      });

      setSuccessToast(
        `${results.length} abbonamenti rinnovati per il mese corrente!`,
      );
      setTimeout(() => setSuccessToast(null), 3000);
    } catch (err: any) {
      alert(`Errore durante l'aggiornamento: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearData = () => {
    if (
      window.confirm(
        "Vuoi resettare tutte le impostazioni locali? I dati sul server rimarranno intatti.",
      )
    ) {
      localStorage.removeItem("mintflow_user_settings");
      window.location.reload();
    }
  };

  const handleExportCSV = () => {
    try {
      const headers = [
        "Data",
        "Descrizione",
        "Importo",
        "Categoria",
        "Metodo di Pagamento",
        "Profilo",
        "Extra",
        "Extra Tipo",
        "Abbonamento",
      ];
      const rows = allExpenses.map((e) => [
        e.date,
        `"${e.description.replace(/"/g, '""')}"`,
        e.amount.toString(),
        `"${e.category}"`,
        `"${e.paymentMethod}"`,
        e.profile || "personal",
        e.isExtra ? "Si" : "No",
        e.extraType || "",
        e.isSubscription ? "Si" : "No",
      ]);

      const csvContent = [
        headers.join(","),
        ...rows.map((r) => r.join(",")),
      ].join("\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.setAttribute("href", url);
      link.setAttribute(
        "download",
        `esportazione_spese_${format(new Date(), "yyyy-MM-dd")}.csv`,
      );
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setSuccessToast("Esportazione completata!");
      setTimeout(() => setSuccessToast(null), 3000);
    } catch (err) {
      console.error("Errore export CSV", err);
      alert("Errore esportazione CSV");
    }
  };

  if (isLoggingOut) {
    return (
      <div className="min-h-screen bg-white dark:bg-gray-900 flex flex-col items-center justify-center p-6">
        <div className="w-16 h-16 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mb-6"></div>
        <h2 className="text-2xl font-black mb-2">Disconnessione in corso...</h2>
        <p className="text-gray-500 dark:text-gray-400">
          Stiamo chiudendo la tua sessione in modo sicuro.
        </p>
      </div>
    );
  }

  if (isInitialLoading || isBanned === null) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-mint-50 dark:bg-gray-900 p-6">
        <Loader2 className="animate-spin text-emerald-500 mb-6" size={48} />
        <p className="text-gray-500 dark:text-gray-400 font-medium animate-pulse text-center">
          Inizializzazione MintFlow...
        </p>

        {/* Pulsante di emergenza se il caricamento dura troppo */}
        <div className="mt-12 animate-in fade-in slide-in-from-bottom-4 duration-1000 delay-500">
          <button
            onClick={() => window.location.reload()}
            className="text-[10px] font-bold text-emerald-600/50 uppercase tracking-widest hover:text-emerald-600 transition-colors"
          >
            Problemi di caricamento? Clicca qui per ricaricare
          </button>
        </div>
      </div>
    );
  }

  // BLOCCO TOTALE (Realtime)
  if (isBanned === true) {
    return (
      <div className="fixed inset-0 z-[999999] bg-white dark:bg-gray-950 flex items-center justify-center p-6 touch-none overflow-hidden">
        <div className="absolute inset-0 bg-mint-50/50 dark:bg-emerald-950/10 backdrop-blur-3xl" />
        <div className="max-w-md w-full bg-white dark:bg-gray-800 rounded-[3.5rem] p-12 text-center shadow-[0_32px_64px_-15px_rgba(0,0,0,0.2)] border border-emerald-100 dark:border-gray-700 relative z-10 animate-in zoom-in-95 duration-300">
          <div className="relative w-24 h-24 mx-auto mb-10">
            <div className="absolute inset-0 bg-red-500/20 rounded-full animate-ping" />
            <div className="relative w-full h-full bg-red-50 dark:bg-red-900/30 rounded-full flex items-center justify-center border-4 border-white dark:border-gray-800 shadow-inner">
              <ShieldAlert className="text-red-500" size={48} />
            </div>
          </div>
          <h2 className="text-3xl font-black text-gray-900 dark:text-white mb-4 tracking-tight">
            Accesso Sospeso
          </h2>
          <p className="text-gray-500 dark:text-gray-400 font-medium mb-10 leading-relaxed px-2">
            Il tuo account MintFlow è stato disabilitato. Contatta il supporto
            per riattivare l'accesso ai tuoi dati.
          </p>
          <div className="space-y-4">
            <a
              href="mailto:supporto@mintflow.com"
              className="flex items-center justify-center gap-2 w-full py-5 bg-emerald-500 text-white rounded-[2rem] font-bold hover:bg-emerald-600 shadow-lg shadow-emerald-200 dark:shadow-none transition-all active:scale-95"
            >
              <Mail size={20} /> Contatta Supporto
            </a>
            <button
              onClick={handleForcedLogout}
              className="flex items-center justify-center gap-2 w-full py-5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-200 rounded-[2rem] font-bold hover:bg-gray-200 dark:hover:bg-gray-600 transition-all active:scale-95"
            >
              <LogOut size={20} /> Esci dall'account
            </button>
          </div>
          <div className="mt-12 pt-8 border-t border-gray-100 dark:border-gray-700 flex items-center justify-center gap-2 opacity-50">
            <ShieldCheck size={14} className="text-emerald-500" />
            <p className="text-[10px] text-gray-400 font-bold uppercase tracking-[0.2em]">
              MintFlow Security Shield
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!session) return <Auth onSuccess={() => setIsBanned(false)} />;
  if (session.user.email === "admin@mintflow.com")
    return <AdminDashboard onLogout={handleForcedLogout} />;

  return (
    <Layout
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      lang={userSettings.language}
      currentProfile={userSettings.currentProfile}
      onRefresh={() => fetchExpenses(false)}
      pendingCount={pendingItems.length}
      onOpenPending={() => {
        setActiveTab("list");
        setTimeout(
          () =>
            document
              .getElementById("pending-inbox")
              ?.scrollIntoView({ behavior: "smooth", block: "start" }),
          50,
        );
      }}
    >
      {/* Tutte le schede si allargano con la larghezza dello schermo */}
      <div className="max-w-4xl lg:max-w-5xl xl:max-w-6xl 2xl:max-w-7xl mx-auto px-4 py-8 pb-24 relative">
        {successToast && (
          <div className="fixed top-24 left-1/2 -translate-x-1/2 z-[100] bg-emerald-600 text-white px-6 py-3 rounded-2xl shadow-xl animate-in slide-in-from-top-4">
            {successToast}
          </div>
        )}
        {activeTab === "dashboard" && (
          <Dashboard
            expenses={expenses}
            allExpenses={allExpenses}
            budget={currentBudget}
            budgetFromIncome={budgetFromIncome}
            incomeStartLabel={incomeWindow().startLabel}
            userName={userSettings.name}
            currency={userSettings.currency}
            wallets={userSettings.wallets}
            categories={userSettings.categories}
            lang={userSettings.language}
            userSettings={userSettings}
            onUpdateSettings={setUserSettings}
          />
        )}
        {activeTab === "list" && (
          <div className="space-y-6">
            <PendingInbox
              items={pendingItems}
              expenses={allExpenses}
              settings={userSettings}
              onConfirm={handleConfirmPending}
              onEdit={handleEditPending}
              onConfirmRefund={handleConfirmRefund}
              onDismiss={handleDismissPending}
            />
            <button
              onClick={() => {
                setPrefill(null);
                setShowForm(true);
              }}
              className="w-full bg-emerald-500 text-white py-4 rounded-2xl flex items-center justify-center gap-2 font-bold shadow-lg transition-transform active:scale-95"
            >
              <Plus size={20} /> Aggiungi Spesa
            </button>
            <ExpenseList
              expenses={expenses}
              onDelete={handleDeleteExpense}
              onEdit={(ex) => {
                setPrefill(ex);
                setShowForm(true);
              }}
              currency={userSettings.currency}
              wallets={userSettings.wallets}
              categories={userSettings.categories}
              userSettings={userSettings}
              onUpdateSettings={setUserSettings}
            />
          </div>
        )}
        {activeTab === "ricariche" && (
          <RicaricheView
            onRefill={(w) => {
              setPrefill({
                description: `Ricarica ${w.name}`,
                category: "Altro",
                paymentMethod: PaymentMethod.Bancomat,
                date: format(new Date(), "yyyy-MM-dd"),
              });
              setShowForm(true);
            }}
            onSaveExpense={handleSaveExpense}
            onUpdateWallets={handleUpdateWallets}
            onEditExpense={(ex) => {
              setPrefill(ex);
              setShowForm(true);
            }}
            onDeleteExpense={handleDeleteExpense}
            expenses={allExpenses}
            currency={userSettings.currency}
            wallets={userSettings.wallets}
          />
        )}
        {activeTab === "ai" && <AiInsights expenses={expenses} />}
        {activeTab === "settings" && (
          <SettingsView
            settings={userSettings}
            onUpdate={setUserSettings}
            onClearData={handleClearData}
            expenses={expenses}
            allExpenses={allExpenses}
            email={session.user.email}
            userId={session.user.id}
            onLogout={handleForcedLogout}
            onExport={handleExportCSV}
            onDeleteExpense={handleDeleteExpense}
            onDeleteMultipleExpenses={async (ids) => {
              try {
                setIsSyncing(true);
                await Promise.all(ids.map((id) => db.deleteExpense(id)));
                setAllExpenses((prev) =>
                  prev.filter((e) => !ids.includes(e.id)),
                );
                setSuccessToast("Spese dell'archivio eliminate!");
                setTimeout(() => setSuccessToast(null), 3000);
              } catch (err: any) {
                alert(`Errore durante l'eliminazione: ${err.message}`);
              } finally {
                setIsSyncing(false);
              }
            }}
          />
        )}
        {activeTab === "subscriptions" && (
          <SubscriptionsView
            expenses={expenses}
            onAddSub={() => {
              setPrefill({ isSubscription: true });
              setShowForm(true);
            }}
            onEdit={(ex) => {
              setPrefill(ex);
              setShowForm(true);
            }}
            onDelete={handleDeleteExpense}
            currency={userSettings.currency}
            onSyncAll={handleSyncSubscriptions}
          />
        )}
        {activeTab === "conto" && (
          <ContoCorrenteView
            movements={bankMovements}
            currency={userSettings.currency}
            balanceOffset={userSettings.bankBalanceOffset || 0}
            onSetBalanceOffset={(offset) =>
              setUserSettings((prev) => ({ ...prev, bankBalanceOffset: offset }))
            }
            onSaveIncome={(data, editId) => handleSaveExpense(data, { editId })}
            onEditExpense={(ex) => {
              setPrefill(ex);
              setShowForm(true);
            }}
            onDelete={handleDeleteExpense}
          />
        )}
        {activeTab === "extra" && (
          <ExtraView
            expenses={extraExpenses}
            onAdd={handleSaveExpense}
            onDelete={handleDeleteExpense}
            currency={userSettings.currency}
            wallets={userSettings.wallets}
            currentProfile={userSettings.currentProfile}
          />
        )}

        {showForm && (
          <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[70] flex items-center justify-center p-2 sm:p-4">
            <div className="bg-white dark:bg-gray-800 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-md p-5 sm:p-8 shadow-[0_0_40px_-10px_rgba(16,185,129,0.3)] border-2 border-emerald-500/20 relative animate-in zoom-in-95 duration-200 max-h-[95vh] overflow-y-auto no-scrollbar">
              <button
                onClick={() => {
                  setShowForm(false);
                  setPendingSource(null);
                }}
                className="absolute top-4 right-4 sm:top-6 sm:right-6 text-gray-400 hover:text-gray-600 dark:hover:text-white transition-colors"
              >
                <X size={24} />
              </button>
              <h2 className="text-xl sm:text-2xl font-bold mb-4 sm:mb-6 dark:text-white">
                {prefill?.id ? "Modifica Spesa" : "Nuova Spesa"}
              </h2>
              <ExpenseForm
                onSubmit={async (data) => {
                  const source = pendingSource;
                  await handleSaveExpense(data);
                  if (source) {
                    setPendingSource(null);
                    learnCardWallet(source.card, data.paymentMethod as string);
                    await markPending(source, "confirmed");
                  }
                }}
                onCancel={() => {
                  setShowForm(false);
                  setPendingSource(null);
                }}
                initialData={prefill || undefined}
                currency={userSettings.currency}
                wallets={userSettings.wallets}
                categories={userSettings.categories}
                expenses={expenses}
              />
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
};

export default App;
