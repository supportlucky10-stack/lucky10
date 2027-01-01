import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type {
  ViewType,
  GameSlot,
  UserAccount,
  BetSlipItem,
  PlacedTicket,
  GameResult,
  ToastMessage,
  AgencyNumberLimit,
  BlockedNumberRule,
  GlobalLimitRule,
} from '../types';
import { authService } from '../services/authService';
import { customerService } from '../services/customerService';
import { adminService } from '../services/adminService';
import { getAuthToken, getWebSocketUrl } from '../services/api';
import { evaluateTicket } from '../utils/gameRulesEngine';
import { extractDateStr, getDefaultBillingSlot, getBusinessDateIST } from '../utils/dateUtils';



interface AppContextType {
  currentView: ViewType;
  setCurrentView: (view: ViewType, options?: { replace?: boolean }) => void;
  currentUser: UserAccount | null;
  isAdminLoggedIn: boolean;
  registeredUsers: UserAccount[];
  activeGameSlot: GameSlot;
  setActiveGameSlot: (slot: GameSlot) => void;
  betSlip: BetSlipItem[];
  addToBetSlip: (item: Omit<BetSlipItem, 'id'>, customerName?: string) => boolean;
  addBatchToBetSlip: (items: Omit<BetSlipItem, 'id'>[], customerName?: string) => { addedCount: number; blockedCount: number; overloadedCount: number; failedNumbers: string[] };
  removeFromBetSlip: (id: string) => void;
  clearBetSlip: () => void;
  placedTickets: PlacedTicket[];
  userTickets: PlacedTicket[];
  saveTicket: (customerName?: string) => Promise<PlacedTicket | null>;
  deleteTicket: (ticketId: string) => Promise<boolean>;
  gameResults: Record<GameSlot, GameResult>;
  allPublishedResults: Record<string, GameResult>;
  getResultForSlotAndDate: (slot: GameSlot, dateStr: string) => GameResult;
  refreshResults: (dateStr?: string) => Promise<void>;
  fetchDataForDate: (date: string) => Promise<void>;
  publishGameResult: (slot: GameSlot, prize1: string, prize2: string, prize3: string, prize4: string, compliments: string[][], prize5?: string, date?: string, targetSection?: '1ST' | 'OTHER') => Promise<GameResult>;
  registerUser: (name: string, email: string, password?: string) => Promise<boolean>;
  createUser: (agencyName: string, username: string, password: string, mode: string) => Promise<boolean>;
  deleteUser: (userId: string) => Promise<void>;
  changeUserPassword: (userId: string, newPassword: string) => Promise<boolean>;
  updateUserMode: (userId: string, mode: string) => Promise<boolean>;
  clearAllUsers: () => Promise<void>;
  toggleUserStatus: (userId: string, targetActive?: boolean) => Promise<void>;
  toggleAllUsersStatus: (isActive: boolean) => Promise<void>;
  loginUser: (username: string, password?: string) => Promise<{ success: boolean; error?: string }>;
  loginAdmin: (username: string, password?: string) => Promise<boolean>;
  logout: () => void;
  toasts: ToastMessage[];
  addToast: (text: string, type?: 'success' | 'error' | 'info') => void;
  removeToast: (id: string) => void;
  viewHistory: ViewType[];
  goBack: () => void;
  // Limit / Block Management
  agencyNumberLimits: AgencyNumberLimit[];
  blockedNumbers: BlockedNumberRule[];
  globalLimitRule: GlobalLimitRule;
  addAgencyLimit: (limit: Omit<AgencyNumberLimit, 'id' | 'createdAt'>) => void;
  removeAgencyLimit: (id: string) => void;
  addBlockedNumber: (rule: Omit<BlockedNumberRule, 'id' | 'createdAt'>) => void;
  removeBlockedNumber: (id: string) => void;
  updateGlobalLimit: (rule: Partial<GlobalLimitRule>) => void;
  checkBetEligibility: (agencyIdOrName: string, slot: GameSlot, number: string, count: number, betType?: string, customerName?: string, skipBetSlip?: boolean) => { ok: boolean; reason?: string; type?: 'BLOCKED' | 'OVERLOADED' };
  refreshAllData: () => Promise<void>;
  maintenanceState: { isEnabled: boolean; message: string };
  updateMaintenance: (data: { isEnabled: boolean; message?: string }) => Promise<void>;
  taken3DigitNumbers: Record<string, string[]>;
}




const areBlockedNumbersEqual = (a: BlockedNumberRule[], b: BlockedNumberRule[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const aSorted = [...a].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  const bSorted = [...b].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  for (let i = 0; i < aSorted.length; i++) {
    if (
      aSorted[i].id !== bSorted[i].id ||
      aSorted[i].number !== bSorted[i].number ||
      aSorted[i].gameSlot !== bSorted[i].gameSlot ||
      aSorted[i].reason !== bSorted[i].reason
    ) {
      return false;
    }
  }
  return true;
};

const areAgencyLimitsEqual = (a: AgencyNumberLimit[], b: AgencyNumberLimit[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const aSorted = [...a].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  const bSorted = [...b].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  for (let i = 0; i < aSorted.length; i++) {
    if (
      aSorted[i].id !== bSorted[i].id ||
      aSorted[i].agencyId !== bSorted[i].agencyId ||
      aSorted[i].number !== bSorted[i].number ||
      aSorted[i].gameSlot !== bSorted[i].gameSlot ||
      aSorted[i].maxCount !== bSorted[i].maxCount
    ) {
      return false;
    }
  }
  return true;
};

const areGlobalLimitsEqual = (a: GlobalLimitRule, b: GlobalLimitRule): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.isEnabled === b.isEnabled && a.defaultMaxCount === b.defaultMaxCount && a.gameSlot === b.gameSlot;
};

const arePlacedTicketsEqual = (a: PlacedTicket[], b: PlacedTicket[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      (a[i].ticketId || a[i].id) !== (b[i].ticketId || b[i].id) ||
      a[i].status !== b[i].status ||
      a[i].winAmount !== b[i].winAmount
    ) {
      return false;
    }
  }
  return true;
};

const areUsersEqual = (a: UserAccount[], b: UserAccount[]): boolean => {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const aSorted = [...a].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  const bSorted = [...b].sort((x, y) => (x.id || '').localeCompare(y.id || ''));
  for (let i = 0; i < aSorted.length; i++) {
    if (
      aSorted[i].id !== bSorted[i].id ||
      aSorted[i].name !== bSorted[i].name ||
      aSorted[i].username !== bSorted[i].username ||
      aSorted[i].role !== bSorted[i].role ||
      aSorted[i].mode !== bSorted[i].mode ||
      aSorted[i].isActive !== bSorted[i].isActive
    ) {
      return false;
    }
  }
  return true;
};

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isMasterLogsUrlRef = useRef<boolean>(
    typeof window !== 'undefined' &&
      (window.location.pathname.toLowerCase().includes('/master-logs') ||
        window.location.search.toLowerCase().includes('view=master-logs'))
  );

  const initialRouteView = (): ViewType => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname.toLowerCase();
      const search = window.location.search.toLowerCase();
      if (
        path.includes('/master') ||
        search.includes('view=master') ||
        search.includes('master=true')
      ) {
        return 'ADMIN_SIGN_IN';
      }
      if (window.history.state && window.history.state.view) {
        return window.history.state.view as ViewType;
      }
    }
    return 'USER_SIGN_IN';
  };

  const [currentView, setCurrentViewInternal] = useState<ViewType>(initialRouteView);
  const [viewHistory, setViewHistory] = useState<ViewType[]>([initialRouteView()]);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState<boolean>(false);
  const [registeredUsers, setRegisteredUsers] = useState<UserAccount[]>([]);
  const [activeGameSlot, setActiveGameSlot] = useState<GameSlot>(getDefaultBillingSlot());
  const [betSlip, setBetSlip] = useState<BetSlipItem[]>([]);
  const [placedTickets, setPlacedTickets] = useState<PlacedTicket[]>([]);
  const [gameResults, setGameResults] = useState<Record<GameSlot, GameResult>>({} as any);
  const [allPublishedResults, setAllPublishedResults] = useState<Record<string, GameResult>>({});
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Limit / Block States (Synced live from backend database)
  const [agencyNumberLimits, setAgencyNumberLimits] = useState<AgencyNumberLimit[]>([]);
  const [blockedNumbers, setBlockedNumbers] = useState<BlockedNumberRule[]>([]);
  const [globalLimitRule, setGlobalLimitRule] = useState<GlobalLimitRule>({
    defaultMaxCount: 100,
    isEnabled: false,
    gameSlot: 'ALL',
  });
  const [maintenanceState, setMaintenanceState] = useState<{ isEnabled: boolean; message: string }>({
    isEnabled: false,
    message: 'Server is currently under maintenance. Please try again later.',
  });
  const [taken3DigitNumbers, setTaken3DigitNumbers] = useState<Record<string, string[]>>({});
  const [globalNumberCounts, setGlobalNumberCounts] = useState<Record<string, Record<string, number>>>({});


  const isSavingTicketRef = useRef(false);
  const betSlipIdempotencyKeyRef = useRef<string | null>(null);
  const generateIdempotencyKey = (): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  };
  useEffect(() => {
    betSlipIdempotencyKeyRef.current = null;
  }, [betSlip, activeGameSlot]);

  const dedupeTickets = (list: PlacedTicket[]): PlacedTicket[] => {
    const seen = new Set<string>();
    return list.filter((t) => {
      const idKey = t.ticketId || t.id;
      if (!idKey || seen.has(idKey)) return false;
      seen.add(idKey);
      return true;
    });
  };

  // Clean up any old cached limit items from previous sessions
  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('lucky10_global_limit');
        localStorage.removeItem('lucky10_agency_limits');
        localStorage.removeItem('lucky10_blocked_numbers');
      } catch (e) {}
    }
  }, []);

  // Midnight Business Date Reset: resets to default slot when crossing midnight
  const lastBusinessDateRef = useRef<string>(getBusinessDateIST());
  const lastAuthCheckTimeRef = useRef<number>(0);

  useEffect(() => {
    const syncMidnightDate = () => {
      const currentBusinessDate = getBusinessDateIST();
      const dateChanged = currentBusinessDate !== lastBusinessDateRef.current;

      if (dateChanged) {
        lastBusinessDateRef.current = currentBusinessDate;
        const defaultSlot = getDefaultBillingSlot();
        setActiveGameSlot(defaultSlot);
        setBetSlip([]);
      }
    };

    const timer = setInterval(syncMidnightDate, 5000);
    return () => clearInterval(timer);
  }, []);

  const getResultForSlotAndDate = useCallback((slot: GameSlot, dateStr: string): GameResult => {
    const targetDate = dateStr && dateStr.trim() ? dateStr.trim() : getBusinessDateIST();
    const normDate = extractDateStr(targetDate);
    const todayStr = getBusinessDateIST();

    const keysToTry = [
      `${targetDate}_${slot}`,
      `${normDate}_${slot}`,
      `${todayStr}_${slot}`,
    ];

    for (const key of keysToTry) {
      if (allPublishedResults[key] && allPublishedResults[key].gameSlot === slot) {
        const res = allPublishedResults[key];
        const resDate = extractDateStr(res.date);
        if (resDate === normDate || resDate === extractDateStr(targetDate)) {
          return res;
        }
      }
    }

    if (gameResults[slot] && gameResults[slot].gameSlot === slot) {
      const gRes = gameResults[slot];
      const gResDate = gRes.date ? extractDateStr(gRes.date) : '';
      if ((normDate === todayStr || !gResDate) && (gResDate === todayStr || !gResDate)) {
        return gRes;
      }
    }

    return {
      id: `res-${targetDate}-${slot}`,
      date: targetDate,
      gameSlot: slot,
      prize1: '',
      prize2: '',
      prize3: '',
      prize4: '',
      prize5: '',
      compliments: [],
      publishedAt: '',
    };
  }, [allPublishedResults, gameResults]);

  useEffect(() => {
    async function loadInitialData() {
      // Check auth status
      try {
        const user = await authService.getCurrentUser();
        if (user) {
          if (user.isActive === false) {
            authService.logout();
            setCurrentUser(null);
            setIsAdminLoggedIn(false);
            setCurrentViewInternal('USER_SIGN_IN');
          } else {
            setCurrentUser(user);
            const isAdm = user.role === 'ADMIN';
            setIsAdminLoggedIn(isAdm);
            const isExplicitAdminUrl =
              typeof window !== 'undefined' &&
              (window.location.pathname.toLowerCase().includes('/master') ||
                window.location.search.toLowerCase().includes('view=master'));
            if (isAdm) {
              if (isMasterLogsUrlRef.current) {
                setCurrentViewInternal('ADMIN_LOGIN_LOGS');
              } else if (isExplicitAdminUrl || currentView === 'ADMIN_SIGN_IN') {
                setCurrentViewInternal('ADMIN_DRAWER');
              }
            } else {
              if (currentView === 'USER_SIGN_IN') {
                setCurrentViewInternal('GAME_DASHBOARD');
              }
            }
          }
        } else {
          authService.logout();
          setCurrentUser(null);
          setIsAdminLoggedIn(false);
          if (currentView.startsWith('ADMIN_')) {
            setCurrentViewInternal('ADMIN_SIGN_IN');
          } else {
            setCurrentViewInternal('USER_SIGN_IN');
          }
        }
      } catch (e) {
        authService.logout();
        setCurrentUser(null);
        setIsAdminLoggedIn(false);
        setCurrentViewInternal('USER_SIGN_IN');
      }

      // Fetch today's results and all historical results
      try {
        const todayStr = getBusinessDateIST();
        const [todayRes, allRes] = await Promise.allSettled([
          customerService.getTodayResults(todayStr),
          customerService.getAllResults(),
        ]);
        if (todayRes.status === 'fulfilled' && todayRes.value && Object.keys(todayRes.value).length > 0) {
          setGameResults((prev) => ({ ...prev, ...todayRes.value }));
          setAllPublishedResults((prev) => {
            const updated = { ...prev };
            Object.values(todayRes.value).forEach((r) => {
              if (r && r.date && r.gameSlot) {
                updated[`${r.date}_${r.gameSlot}`] = r;
                const normDate = extractDateStr(r.date);
                if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              }
            });
            return updated;
          });
        }
        if (allRes.status === 'fulfilled' && allRes.value && Object.keys(allRes.value).length > 0) {
          setAllPublishedResults((prev) => {
            const updated = { ...prev, ...allRes.value };
            Object.values(allRes.value).forEach((r) => {
              if (r && r.date && r.gameSlot) {
                const normDate = extractDateStr(r.date);
                if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              }
            });
            return updated;
          });
        }
      } catch (e) {
        // Fallback to local initial results if backend unavailable
      }
    }

    loadInitialData();
  }, []);

  // Fetch tickets, results & admin data when user/admin changes (with adaptive visibility-aware polling)
  useEffect(() => {
    let timer: any = null;

    const loadInitialData = async () => {
      try {
        const todayStr = getBusinessDateIST();
        const todayRes = await customerService.getTodayResults(todayStr);
        if (todayRes && Object.keys(todayRes).length > 0) {
          setGameResults((prev) => ({ ...prev, ...todayRes }));
          setAllPublishedResults((prev) => {
            const updated = { ...prev };
            Object.values(todayRes).forEach((r) => {
              if (r && r.date && r.gameSlot) {
                updated[`${r.date}_${r.gameSlot}`] = r;
                const normDate = extractDateStr(r.date);
                if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              }
            });
            return updated;
          });
          window.dispatchEvent(new Event('lucky10_results_updated'));
        }
      } catch {}

      try {
        const allRes = await customerService.getAllResults();
        if (allRes && Object.keys(allRes).length > 0) {
          setAllPublishedResults((prev) => {
            const updated = { ...prev, ...allRes };
            Object.values(allRes).forEach((r) => {
              if (r && r.date && r.gameSlot) {
                const normDate = extractDateStr(r.date);
                if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              }
            });
            return updated;
          });
          window.dispatchEvent(new Event('lucky10_results_updated'));
        }
      } catch {}

      if (getAuthToken()) {
        try {
          const lims = await customerService.getLimits();
          if (lims) {
            setBlockedNumbers(lims.blockedNumbers || []);
            setAgencyNumberLimits(lims.agencyLimits || []);
            setGlobalLimitRule(lims.globalLimit || { isEnabled: false, defaultMaxCount: 100, gameSlot: 'ALL' });
            if (lims.maintenance) {
              setMaintenanceState(lims.maintenance);
            }
            if (lims.taken3DigitNumbers) {
              setTaken3DigitNumbers(lims.taken3DigitNumbers);
            }
            if (lims.globalNumberCounts) {
              setGlobalNumberCounts(lims.globalNumberCounts);
            }
          }
        } catch {}
      }


      if (currentUser && !isAdminLoggedIn) {
        try {
          const tkts = await customerService.getUserTickets();
          if (tkts) {
            setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
          }
        } catch (err: any) {
          const errMsg = err?.message || '';
          if (errMsg.toLowerCase().includes('deactivated')) {
            logout();
            addToast('Your account is deactivated. Please contact administrator.', 'error');
          }
        }
      }

      if (isAdminLoggedIn) {
        try {
          const [users, tkts, lims, blks, g] = await Promise.all([
            adminService.getAllUsers().catch(() => []),
            adminService.getAllTickets().catch(() => []),
            adminService.getAgencyLimits().catch(() => []),
            adminService.getBlockedNumbers().catch(() => []),
            adminService.getGlobalLimit().catch(() => null),
          ]);
          if (users) setRegisteredUsers(users);
          if (tkts) setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
          if (lims) setAgencyNumberLimits(lims);
          if (blks) setBlockedNumbers(blks);
          if (g) setGlobalLimitRule(g);
        } catch {}
      }
    };

    // Complete real-time periodic poll (3 seconds) for live tickets, users, results & limits
    const pollLiveUpdates = async () => {
      if (document.visibilityState !== 'visible') return;

      try {
        const todayStr = getBusinessDateIST();
        const todayRes = await customerService.getTodayResults(todayStr).catch(() => ({}));
        if (todayRes && Object.keys(todayRes).length > 0) {
          const isResultDifferent = (a?: any, b?: any): boolean => {
            if (!a || !b) return true;
            if ((a.prize1 || '') !== (b.prize1 || '')) return true;
            if ((a.prize2 || '') !== (b.prize2 || '')) return true;
            if ((a.prize3 || '') !== (b.prize3 || '')) return true;
            if ((a.prize4 || '') !== (b.prize4 || '')) return true;
            if ((a.prize5 || '') !== (b.prize5 || '')) return true;
            if (a.publishedAt !== b.publishedAt) return true;
            if (JSON.stringify(a.compliments || []) !== JSON.stringify(b.compliments || [])) return true;
            return false;
          };

          let hasResultChange = false;
          setGameResults((prev) => {
            let changed = false;
            for (const k in todayRes) {
              if (isResultDifferent(prev[k], todayRes[k])) {
                changed = true;
                break;
              }
            }
            if (changed) hasResultChange = true;
            return changed ? { ...prev, ...todayRes } : prev;
          });
          setAllPublishedResults((prev) => {
            let changed = false;
            const updated: Record<string, GameResult> = { ...prev };
            Object.values(todayRes).forEach((r: any) => {
              if (r && r.date && r.gameSlot) {
                const normDate = extractDateStr(r.date);
                if (normDate) {
                  const key = `${normDate}_${r.gameSlot}`;
                  if (isResultDifferent(prev[key], r)) {
                    updated[key] = r;
                    changed = true;
                  }
                }
              }
            });
            if (changed) hasResultChange = true;
            return changed ? updated : prev;
          });
          if (hasResultChange) {
            window.dispatchEvent(new Event('lucky10_results_updated'));
          }
        }
      } catch {}

      if (getAuthToken()) {
        try {
          const lims = await customerService.getLimits().catch(() => null);
          if (lims) {
            const newBlks = lims.blockedNumbers || [];
            setBlockedNumbers((prev) => (areBlockedNumbersEqual(prev, newBlks) ? prev : newBlks));
            const newAgencyLimits = lims.agencyLimits || [];
            setAgencyNumberLimits((prev) => (areAgencyLimitsEqual(prev, newAgencyLimits) ? prev : newAgencyLimits));
            const newGlobal = lims.globalLimit || { isEnabled: false, defaultMaxCount: 100, gameSlot: 'ALL' };
            setGlobalLimitRule((prev) => (areGlobalLimitsEqual(prev, newGlobal) ? prev : newGlobal));
            if (lims.maintenance) {
              setMaintenanceState((prev) => {
                if (prev.isEnabled === lims.maintenance!.isEnabled && prev.message === lims.maintenance!.message) {
                  return prev;
                }
                return lims.maintenance!;
              });
            }
            if (lims.taken3DigitNumbers) {
              setTaken3DigitNumbers(lims.taken3DigitNumbers);
            }
            if (lims.globalNumberCounts) {
              setGlobalNumberCounts(lims.globalNumberCounts);
            }
          }
        } catch {}
      }


      if (isAdminLoggedIn) {
        try {
          const todayStr = getBusinessDateIST();
          const [users, tkts] = await Promise.all([
            adminService.getAllUsers().catch(() => null),
            adminService.getTicketsByDate(todayStr).catch(() => null),
          ]);
          if (users) setRegisteredUsers((prev) => (areUsersEqual(prev, users) ? prev : users));
          if (tkts) {
            setPlacedTickets((prev) => {
              // Reconcile today's tickets so deletions from customers disappear immediately
              const otherDays = prev.filter((t) => {
                const d = extractDateStr(t.placedAt || t.createdAt);
                return d && d !== todayStr;
              });
              const reconciled = dedupeTickets([...tkts, ...otherDays]);
              if (arePlacedTicketsEqual(prev, reconciled)) {
                return prev;
              }
              return reconciled;
            });
          }
        } catch {}
      } else if (currentUser) {
        try {
          const todayStr = getBusinessDateIST();
          // Authoritatively verify currentUser status periodically (every 30s or on tab visibility) to save network load
          const nowTs = Date.now();
          if (nowTs - lastAuthCheckTimeRef.current >= 30000) {
            lastAuthCheckTimeRef.current = nowTs;
            const freshProfile = await authService.getCurrentUser().catch(() => null);
            if (freshProfile) {
              if (freshProfile.isActive === false) {
                logout();
                addToast('Your account is deactivated. Please contact administrator.', 'error');
                return;
              }
              setCurrentUser((prev) => {
                if (!prev) return freshProfile;
                if (
                  prev.id === freshProfile.id &&
                  prev.name === freshProfile.name &&
                  prev.username === freshProfile.username &&
                  prev.mode === freshProfile.mode &&
                  prev.role === freshProfile.role &&
                  prev.isActive === freshProfile.isActive &&
                  prev.agencyName === freshProfile.agencyName
                ) {
                  return prev;
                }
                return freshProfile;
              });
            }
          }
          const tkts = await customerService.getTicketsByDate(todayStr).catch(() => null);
          if (tkts) {
            setPlacedTickets((prev) => {
              const otherDays = prev.filter((t) => {
                const d = extractDateStr(t.placedAt || t.createdAt);
                return d && d !== todayStr;
              });
              const reconciled = dedupeTickets([...tkts, ...otherDays]);
              if (arePlacedTicketsEqual(prev, reconciled)) {
                return prev;
              }
              return reconciled;
            });
          }
        } catch (err: any) {
          const errMsg = err?.message || '';
          if (errMsg.toLowerCase().includes('deactivated')) {
            logout();
            addToast('Your account is deactivated. Please contact administrator.', 'error');
          }
        }
      }
    };

    loadInitialData();
    timer = setInterval(pollLiveUpdates, 5000);

    // ── Real-Time WebSocket Connection & Instant Event Handlers ──
    let ws: WebSocket | null = null;
    let pingInterval: any = null;
    let reconnectTimeout: any = null;
    let isWsMounted = true;

    const connectWebSocket = () => {
      if (!isWsMounted || typeof window === 'undefined') return;
      try {
        const wsUrl = getWebSocketUrl();
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          if (reconnectTimeout) clearTimeout(reconnectTimeout);
          // Keep-alive ping every 25 seconds
          pingInterval = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'PING' }));
            }
          }, 25000);
        };

        ws.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (!data || !data.type) return;

            switch (data.type) {
              case 'RESULTS_UPDATED': {
                if (data.result && data.result.gameSlot) {
                  const r = data.result;
                  const slotKey = r.gameSlot as GameSlot;
                  setGameResults((prev) => ({ ...prev, [slotKey]: r }));
                  if (r.date) {
                    const normDate = extractDateStr(r.date);
                    if (normDate) {
                      setAllPublishedResults((prev) => ({ ...prev, [`${normDate}_${slotKey}`]: r }));
                    }
                  }
                  window.dispatchEvent(new Event('lucky10_results_updated'));
                }
                pollLiveUpdates();
                break;
              }

              case 'TICKET_CREATED': {
                if (data.ticket) {
                  const t = data.ticket;
                  if (isAdminLoggedIn || (currentUser && String(t.userId) === String(currentUser.id))) {
                    setPlacedTickets((prev) => {
                      if (prev.some((existing) => existing.id === t.id || existing.ticketId === t.id)) {
                        return prev;
                      }
                      return [t, ...prev];
                    });
                  }
                }
                break;
              }

              case 'TICKET_DELETED': {
                if (data.ticketId) {
                  const tid = String(data.ticketId);
                  setPlacedTickets((prev) => prev.filter((t) => String(t.id) !== tid && String(t.ticketId) !== tid));
                }
                break;
              }

              case 'LIMITS_UPDATED': {
                if (!getAuthToken()) break;
                customerService.getLimits().then((lims) => {
                  if (lims) {
                    if (lims.blockedNumbers) setBlockedNumbers(lims.blockedNumbers);
                    if (lims.agencyLimits) setAgencyNumberLimits(lims.agencyLimits);
                    if (lims.globalLimit) setGlobalLimitRule(lims.globalLimit);
                    if (lims.maintenance) setMaintenanceState(lims.maintenance);
                    if (lims.taken3DigitNumbers) setTaken3DigitNumbers(lims.taken3DigitNumbers);
                    if (lims.globalNumberCounts) setGlobalNumberCounts(lims.globalNumberCounts);
                  }
                }).catch(() => {});
                break;
              }

              case 'MAINTENANCE_UPDATED': {
                if (data.maintenance) {
                  setMaintenanceState(data.maintenance);
                }
                break;
              }

              case 'USER_DEACTIVATED': {
                if (!isAdminLoggedIn && currentUser && (!data.userId || String(data.userId) === String(currentUser.id))) {
                  logout();
                  addToast('Your account is deactivated. Please contact administrator.', 'error');
                }
                break;
              }

              case 'USERS_UPDATED': {
                if (isAdminLoggedIn) {
                  adminService.getAllUsers().then((users) => {
                    if (users) setRegisteredUsers(users);
                  }).catch(() => {});
                }
                break;
              }

              default:
                break;
            }
          } catch (e) {
            console.error('[WebSocket] Message parsing error:', e);
          }
        };

        ws.onclose = () => {
          if (pingInterval) clearInterval(pingInterval);
          if (isWsMounted) {
            reconnectTimeout = setTimeout(connectWebSocket, 3000);
          }
        };

        ws.onerror = () => {
          try {
            ws?.close();
          } catch {}
        };
      } catch (err) {
        if (isWsMounted) {
          reconnectTimeout = setTimeout(connectWebSocket, 3000);
        }
      }
    };

    connectWebSocket();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        lastAuthCheckTimeRef.current = 0; // force fresh auth check on tab focus
        pollLiveUpdates();
        if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
          connectWebSocket();
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      isWsMounted = false;
      if (timer) clearInterval(timer);
      if (pingInterval) clearInterval(pingInterval);
      if (reconnectTimeout) clearTimeout(reconnectTimeout);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (ws) {
        try {
          ws.close();
        } catch {}
      }
    };
  }, [currentUser?.id, isAdminLoggedIn]);

  // Synchronize initial browser history entry with currentView
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const url =
        currentView === 'ADMIN_LOGIN_LOGS' || (isMasterLogsUrlRef.current && currentView === 'ADMIN_SIGN_IN')
          ? '/master-logs'
          : currentView.startsWith('ADMIN_')
          ? '/master'
          : '/';
      if (!window.history.state || window.history.state.view !== currentView) {
        window.history.replaceState({ view: currentView }, '', url);
      }
    }
  }, []);

  // Sync URL route and views on browser navigation (Phone Hardware Back Button / Swipe Gesture / PopState)
  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const targetView = event.state?.view as ViewType | undefined;
      if (targetView) {
        setCurrentViewInternal(targetView);
        setViewHistory((prev) => {
          if (prev.length > 1 && prev[prev.length - 2] === targetView) {
            return prev.slice(0, -1);
          }
          return [...prev, targetView];
        });
        try {
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          document.documentElement.scrollTop = 0;
          document.body.scrollTop = 0;
        } catch (e) {
          window.scrollTo(0, 0);
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const addToast = (_text: string, _type: 'success' | 'error' | 'info' = 'info') => {
    // Toast notification popups disabled per user request
    return;
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const setCurrentView = (view: ViewType, options?: { replace?: boolean }) => {
    if (view === currentView) return;

    const url = view === 'ADMIN_LOGIN_LOGS' ? '/master-logs' : view.startsWith('ADMIN_') ? '/master' : '/';

    if (typeof window !== 'undefined') {
      if (options?.replace) {
        window.history.replaceState({ view }, '', url);
      } else {
        window.history.pushState({ view }, '', url);
      }
    }

    setViewHistory((prev) => [...prev, view]);
    setCurrentViewInternal(view);

    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch (e) {
      window.scrollTo(0, 0);
    }
  };

  const goBack = () => {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch (e) {
      window.scrollTo(0, 0);
    }

    if (typeof window !== 'undefined' && window.history.state && viewHistory.length > 1) {
      window.history.back();
    } else {
      const fallbackView = currentUser?.role === 'ADMIN' ? 'ADMIN_DRAWER' : 'GAME_DASHBOARD';
      setCurrentView(fallbackView, { replace: true });
    }
  };

  const registerUser = async (name: string, email: string, password?: string): Promise<boolean> => {
    try {
      const res = await authService.registerCustomer(name, email, password);
      setCurrentUser(res.user);
      setIsAdminLoggedIn(false);
      addToast(`Account created! Welcome, ${res.user.name}! ₹1,000 added.`, 'success');
      setCurrentView('GAME_DASHBOARD', { replace: true });
      return true;
    } catch (err: any) {
      addToast(err.message || 'Registration failed', 'error');
      return false;
    }
  };

  const loginUser = async (usernameInput: string, passwordInput?: string): Promise<{ success: boolean; error?: string }> => {
    const inputClean = (usernameInput || '').trim();
    const passClean = (passwordInput || '').trim();
    const isAdm = inputClean.toLowerCase() === 'admin';

    if (!inputClean) {
      return { success: false, error: 'Please enter Agency Name / Username' };
    }

    if (isAdm) {
      const ok = await loginAdmin(inputClean, passClean);
      return { success: ok, error: ok ? undefined : 'Invalid admin password' };
    }

    // 1. Perform Live Backend Authentication
    try {
      const res = await authService.loginCustomer(inputClean, passClean);
      if (res?.user) {
        if (res.user.isActive === false) {
          authService.logout();
          return { success: false, error: 'Your account is deactivated. Please contact administrator.' };
        }

        if (res.user.role === 'ADMIN') {
          setCurrentUser(res.user);
          setIsAdminLoggedIn(true);
          addToast('Admin authenticated successfully', 'success');
          setCurrentView(isMasterLogsUrlRef.current ? 'ADMIN_LOGIN_LOGS' : 'ADMIN_DRAWER', { replace: true });
          return { success: true };
        }

        const finalUser: UserAccount = {
          ...res.user,
          mode: res.user.mode || 'Commission (20%)',
        };
        setCurrentUser(finalUser);
        setIsAdminLoggedIn(false);
        setPlacedTickets([]);
        setActiveGameSlot(getDefaultBillingSlot());
        addToast(`Welcome back, ${res.user.name}!`, 'success');
        setCurrentView('GAME_DASHBOARD', { replace: true });
        return { success: true };
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Login failed';
      const lower = errMsg.toLowerCase();
      if (lower.includes('deactivated') || lower.includes('disabled') || lower.includes('inactive')) {
        authService.logout();
        return { success: false, error: 'Your account is deactivated. Please contact administrator.' };
      }

      if (lower.includes('invalid') || lower.includes('401') || lower.includes('password') || lower.includes('username')) {
        return { success: false, error: 'Invalid Agency Name / Username or Password.' };
      }

      return { success: false, error: errMsg };
    }

    return { success: false, error: 'Invalid Agency Name / Username or Password.' };
  };

  const loginAdmin = async (username: string, password?: string): Promise<boolean> => {
    const inputClean = (username || 'admin').trim();
    try {
      const res = await authService.loginAdmin(inputClean, password);
      if (res?.user) {
        setCurrentUser(res.user);
        setIsAdminLoggedIn(true);
        addToast('Admin authenticated successfully', 'success');
        setCurrentView(isMasterLogsUrlRef.current ? 'ADMIN_LOGIN_LOGS' : 'ADMIN_DRAWER', { replace: true });
        return true;
      }
      addToast('Invalid admin credentials', 'error');
      return false;
    } catch (err: any) {
      setIsAdminLoggedIn(false);
      setCurrentUser(null);
      addToast(err?.message || 'Invalid admin credentials', 'error');
      return false;
    }
  };

  const logout = () => {
    authService.logout();
    setCurrentUser(null);
    setIsAdminLoggedIn(false);
    setRegisteredUsers([]);
    setBetSlip([]);
    setPlacedTickets([]);
    setAgencyNumberLimits([]);
    setBlockedNumbers([]);
    setGlobalNumberCounts({});
    setActiveGameSlot(getDefaultBillingSlot());
    addToast('Logged out successfully', 'info');
    if (currentView.startsWith('ADMIN_')) {
      setCurrentView('ADMIN_SIGN_IN', { replace: true });
    } else {
      setCurrentView('USER_SIGN_IN', { replace: true });
    }
  };

  // ================= LIMIT & BLOCK VALIDATION AND MANAGEMENT =================
  const checkBetEligibility = (
    agencyIdOrName: string,
    slot: GameSlot,
    number: string,
    newCount: number,
    _betType?: string,
    _customerName?: string,
    skipBetSlip: boolean = false
  ): { ok: boolean; reason?: string; type?: 'BLOCKED' | 'OVERLOADED' } => {
    const rawNum = number.includes(':') ? number.split(':')[1] : number;
    const cleanNum = rawNum.trim();
    const fullNum = number.trim();
    const todayStr = getBusinessDateIST();

    const matchesRuleNum = (ruleNum: string, candidateFull: string, candidateClean: string): boolean => {
      const rn = (ruleNum || '').trim();
      if (!rn) return false;
      if (rn.includes(':')) return rn === candidateFull;
      return rn === candidateClean || rn === candidateFull;
    };

    // 1. Check if number is blocked globally or for this slot
    const isBlocked = blockedNumbers.some((b) => {
      const slotMatches = b.gameSlot === 'ALL' || b.gameSlot === slot;
      return slotMatches && matchesRuleNum(b.number, fullNum, cleanNum);
    });

    if (isBlocked) {
      return {
        ok: false,
        reason: "Number Overloaded! Not in Booked.",
        type: 'BLOCKED',
      };
    }

    // Calculate fresh combined DIRECT + BOX counts placed today for this agency & slot
    const countsMap = new Map<string, number>();
    const normAgency = agencyIdOrName ? agencyIdOrName.toLowerCase() : '';
    for (let i = 0; i < placedTickets.length; i++) {
      const t = placedTickets[i];
      if (t.gameSlot !== slot) continue;
      const tDate = t.placedAt ? extractDateStr(t.placedAt) : todayStr;
      if (tDate !== todayStr) continue;
      if (normAgency && normAgency !== 'all') {
        const tUser = (t.userId || '').toLowerCase();
        const tAgency = ((t as any).agencyName || '').toLowerCase();
        const tUName = ((t as any).userName || '').toLowerCase();
        if (tUser !== normAgency && tAgency !== normAgency && tUName !== normAgency) {
          continue;
        }
      }
      for (let j = 0; j < t.items.length; j++) {
        const it = t.items[j];
        const itRaw = (it.number || '').trim();
        if (!itRaw) continue;
        const itClean = itRaw.includes(':') ? itRaw.split(':')[1].trim() : itRaw;
        const c = it.count || 1;
        countsMap.set(itRaw, (countsMap.get(itRaw) || 0) + c);
        if (itClean !== itRaw) {
          countsMap.set(itClean, (countsMap.get(itClean) || 0) + c);
        }
      }
    }

    const getStagedCount = (ruleNum: string): number => {
      if (skipBetSlip || betSlip.length === 0) return 0;
      let total = 0;
      for (let i = 0; i < betSlip.length; i++) {
        const it = betSlip[i];
        const itRaw = (it.number || '').trim();
        const itClean = itRaw.includes(':') ? itRaw.split(':')[1].trim() : itRaw;
        if (matchesRuleNum(ruleNum, itRaw, itClean)) {
          total += it.count || 1;
        }
      }
      return total;
    };

    const slotGlobalCounts = globalNumberCounts[slot] || {};

    // 2. Check ALL matching Agency Limits (both 'ALL' shared pool and agency-specific limits)
    for (let i = 0; i < agencyNumberLimits.length; i++) {
      const l = agencyNumberLimits[i];
      const matchesSlot = l.gameSlot === 'ALL' || l.gameSlot === slot;
      if (!matchesSlot || !matchesRuleNum(l.number, fullNum, cleanNum)) continue;

      const isAllAgencies = (l.agencyId || '').trim().toUpperCase() === 'ALL';
      const matchesOwnAgency =
        !agencyIdOrName ||
        agencyIdOrName === 'ALL' ||
        l.agencyId === agencyIdOrName ||
        (l.agencyName && l.agencyName.toLowerCase() === agencyIdOrName.toLowerCase());

      if (!isAllAgencies && !matchesOwnAgency) continue;

      const lookupKey = (l.number || '').trim();
      const ownPlaced = countsMap.get(lookupKey) || 0;
      const staged = getStagedCount(lookupKey);

      if (isAllAgencies) {
        const serverGlobal = slotGlobalCounts[lookupKey] || 0;
        const effectiveAllPlaced = Math.max(ownPlaced, serverGlobal);
        if (effectiveAllPlaced + staged + newCount > l.maxCount) {
          return {
            ok: false,
            reason: 'Number Overloaded! Not in Booked.',
            type: 'OVERLOADED',
          };
        }
      } else {
        if (ownPlaced + staged + newCount > l.maxCount) {
          return {
            ok: false,
            reason: 'Number Overloaded! Not in Booked.',
            type: 'OVERLOADED',
          };
        }
      }
    }

    // 3. Check Global Limit ("Limit All") — combined across ALL agencies and DIRECT + BOX
    if (globalLimitRule && globalLimitRule.isEnabled) {
      const appliesToSlot = globalLimitRule.gameSlot === 'ALL' || globalLimitRule.gameSlot === slot;
      if (appliesToSlot) {
        const globalKey = cleanNum || fullNum;
        const ownPlaced = countsMap.get(globalKey) || 0;
        const serverGlobal = slotGlobalCounts[globalKey] || 0;
        const effectiveGlobalPlaced = Math.max(ownPlaced, serverGlobal);
        const staged = getStagedCount(globalKey);
        if (effectiveGlobalPlaced + staged + newCount > globalLimitRule.defaultMaxCount) {
          return {
            ok: false,
            reason: 'Number Overloaded! Not in Booked.',
            type: 'OVERLOADED',
          };
        }
      }
    }

    return { ok: true };
  };

  const addAgencyLimit = async (limit: Omit<AgencyNumberLimit, 'id' | 'createdAt'>) => {
    try {
      const created = await adminService.createAgencyLimit(limit);
      if (created) {
        setAgencyNumberLimits((prev) => [created, ...prev.filter((l) => l.id !== created.id)]);
      }
      const lims = await customerService.getLimits().catch(() => null);
      if (lims && lims.agencyLimits) {
        setAgencyNumberLimits(lims.agencyLimits);
      }
    } catch (e) {
      const newLimit: AgencyNumberLimit = {
        ...limit,
        id: `lim_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        createdAt: new Date().toISOString().split('T')[0],
      };
      setAgencyNumberLimits((prev) => [newLimit, ...prev]);
    }
    addToast(`Limit set for ${limit.agencyName}: #${limit.number} (Max: ${limit.maxCount})`, 'success');
  };

  const removeAgencyLimit = async (id: string) => {
    setAgencyNumberLimits((prev) => prev.filter((l) => l.id !== id));
    try {
      await adminService.deleteAgencyLimit(id);
    } catch (e) {}
    try {
      const lims = await customerService.getLimits().catch(() => null);
      if (lims && lims.agencyLimits) {
        setAgencyNumberLimits(lims.agencyLimits);
      }
    } catch (e) {}
    addToast('Agency limit removed successfully', 'success');
  };

  const addBlockedNumber = async (rule: Omit<BlockedNumberRule, 'id' | 'createdAt'>) => {
    try {
      const created = await adminService.createBlockedNumber(rule);
      if (created) {
        setBlockedNumbers((prev) => [created, ...prev.filter((b) => b.id !== created.id)]);
      }
      const lims = await customerService.getLimits().catch(() => null);
      if (lims && lims.blockedNumbers) {
        setBlockedNumbers(lims.blockedNumbers);
      }
    } catch (e) {
      const newRule: BlockedNumberRule = {
        ...rule,
        id: `blk_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
        createdAt: new Date().toISOString().split('T')[0],
      };
      setBlockedNumbers((prev) => [newRule, ...prev]);
    }
    addToast(`Number ${rule.number} is now BLOCKED for ${rule.gameSlot}`, 'success');
  };

  const removeBlockedNumber = async (id: string) => {
    setBlockedNumbers((prev) => prev.filter((b) => b.id !== id));
    try {
      await adminService.deleteBlockedNumber(id);
    } catch (e) {}
    try {
      const lims = await customerService.getLimits().catch(() => null);
      if (lims && lims.blockedNumbers) {
        setBlockedNumbers(lims.blockedNumbers);
      }
    } catch (e) {}
    addToast('Number unblocked successfully', 'success');
  };

  const updateGlobalLimit = async (rule: Partial<GlobalLimitRule>) => {
    setGlobalLimitRule((prev) => ({ ...prev, ...rule }));
    try {
      const updated = await adminService.updateGlobalLimit(rule);
      if (updated) {
        setGlobalLimitRule((prev) => ({ ...prev, ...updated }));
      }
      const lims = await customerService.getLimits().catch(() => null);
      if (lims && lims.globalLimit) {
        setGlobalLimitRule(lims.globalLimit);
      }
    } catch (e) {}
    addToast('Global limit rule updated', 'success');
  };

  const updateMaintenance = async (data: { isEnabled: boolean; message?: string }) => {
    try {
      const updated = await adminService.updateMaintenanceStatus(data);
      setMaintenanceState(updated);
      addToast(
        data.isEnabled
          ? 'Server Maintenance enabled. User portal is now locked.'
          : 'Server Maintenance disabled. User portal is now unlocked.',
        data.isEnabled ? 'info' : 'success'
      );
    } catch (err: any) {
      addToast(err?.message || 'Failed to update maintenance status', 'error');
    }
  };

  const addToBetSlip = (item: Omit<BetSlipItem, 'id'>): boolean => {
    const agencyId = currentUser?.id || currentUser?.username || '';
    const numToTest = item.number.trim();
    const validation = checkBetEligibility(agencyId, activeGameSlot, numToTest, item.count, item.type);
    if (!validation.ok) {
      addToast(validation.reason || 'Number Overloaded! Not in Booked.', 'error');
      return false;
    }

    const id = `bet_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`;
    setBetSlip((prev) => [...prev, { ...item, id }]);
    addToast(`Added ${item.type} bet: ${item.number} (Count: ${item.count})`, 'success');
    return true;
  };

  const addBatchToBetSlip = (items: Omit<BetSlipItem, 'id'>[], customerName?: string): { addedCount: number; blockedCount: number; overloadedCount: number; failedNumbers: string[] } => {
    const agencyId = currentUser?.id || currentUser?.username || '';
    const validItems: BetSlipItem[] = [];
    const failedNumbers: string[] = [];
    let blockedCount = 0;
    let overloadedCount = 0;

    // Track combined staged counts per number (DIRECT + BOX combined) in this batch
    const batchCounts: Record<string, number> = {};

    for (const item of items) {
      const numToTest = item.number.trim();
      const cleanKey = numToTest.includes(':') ? numToTest.split(':')[1].trim() : numToTest;
      const currentBatchCount = Math.max(batchCounts[numToTest] || 0, batchCounts[cleanKey] || 0);
      const validation = checkBetEligibility(agencyId, activeGameSlot, numToTest, item.count + currentBatchCount, item.type, customerName);
      if (!validation.ok) {
        if (validation.type === 'BLOCKED') blockedCount++;
        else overloadedCount++;
        const cleanFailNum = cleanKey;
        if (!failedNumbers.includes(cleanFailNum)) failedNumbers.push(cleanFailNum);
        continue;
      }
      batchCounts[numToTest] = (batchCounts[numToTest] || 0) + item.count;
      if (cleanKey !== numToTest) {
        batchCounts[cleanKey] = (batchCounts[cleanKey] || 0) + item.count;
      }
      const id = `bet_${Date.now()}_${Math.random().toString(36).substr(2, 4)}_${validItems.length}`;
      validItems.push({ ...item, id });
    }

    if (validItems.length > 0) {
      setBetSlip((prev) => [...prev, ...validItems]);
      addToast(`Added ${validItems.length} bet(s) to slip`, 'success');
    }

    return { addedCount: validItems.length, blockedCount, overloadedCount, failedNumbers };
  };

  const removeFromBetSlip = (id: string) => {
    setBetSlip((prev) => prev.filter((item) => item.id !== id));
  };

  const clearBetSlip = () => {
    setBetSlip([]);
  };

  const saveTicket = async (customerName?: string): Promise<PlacedTicket | null> => {
    if (isSavingTicketRef.current) {
      return null;
    }

    if (betSlip.length === 0) {
      addToast('Your bet slip is empty!', 'error');
      return null;
    }

    isSavingTicketRef.current = true;
    try {
      const agencyId = currentUser?.id || currentUser?.username || '';
      const cleanCustName = (customerName && customerName.trim() && customerName.trim().toLowerCase() !== 'customer') ? customerName.trim() : '';

      const betSlipCountByNum: Record<string, { num: string; count: number }> = {};
      for (const item of betSlip) {
        const rawNum = item.number.trim();
        const cleanKey = rawNum.includes(':') ? rawNum.split(':')[1].trim() : rawNum;
        if (!betSlipCountByNum[cleanKey]) {
          betSlipCountByNum[cleanKey] = { num: cleanKey, count: 0 };
        }
        betSlipCountByNum[cleanKey].count += item.count;
        if (rawNum !== cleanKey) {
          if (!betSlipCountByNum[rawNum]) {
            betSlipCountByNum[rawNum] = { num: rawNum, count: 0 };
          }
          betSlipCountByNum[rawNum].count += item.count;
        }
      }

      for (const { num, count } of Object.values(betSlipCountByNum)) {
        const validation = checkBetEligibility(agencyId, activeGameSlot, num, count, '', cleanCustName, true);
        if (!validation.ok) {
          throw new Error(validation.reason || 'Number Overloaded! Not in Booked.');
        }
      }

      const mode1Items = betSlip.filter((item) => {
        if (item.number.includes(':')) {
          const parts = item.number.split(':');
          return parts.length === 2 && parts[1].length === 1;
        }
        return false;
      });
      const mode1TotalCount = mode1Items.reduce((sum, item) => sum + item.count, 0);

      if (mode1TotalCount > 0 && mode1TotalCount < 5) {
        throw new Error('Minimum 5 Count Required!');
      }

      if (!betSlipIdempotencyKeyRef.current) {
        betSlipIdempotencyKeyRef.current = generateIdempotencyKey();
      }
      const total = betSlip.reduce((sum, item) => sum + item.totalAmount, 0);

      const newTicket = await customerService.placeTicket(
        activeGameSlot,
        betSlip,
        total,
        'SAVE',
        cleanCustName,
        betSlipIdempotencyKeyRef.current
      );

      if (currentUser) {
        newTicket.userId = currentUser.id;
        newTicket.userName = currentUser.name || currentUser.agencyName || currentUser.username;
        newTicket.agencyName = currentUser.name || currentUser.agencyName || currentUser.username;
      }
      newTicket.customerName = cleanCustName;

      setPlacedTickets((prev) => dedupeTickets([newTicket, ...prev]));

      // Immediately register newly placed 3-digit numbers with type across all slot name variants in taken3DigitNumbers state
      setTaken3DigitNumbers((prev) => {
        const next = { ...prev };
        const ticketItems = (newTicket.items && newTicket.items.length > 0) ? newTicket.items : betSlip;
        const itemsToAddSet = new Set<string>();
        for (let i = 0; i < ticketItems.length; i++) {
          const it = ticketItems[i];
          const raw = (it.number || '').trim();
          const clean = raw.includes(':') ? raw.split(':')[1].trim() : raw;
          if (clean.length === 3 && /^\d{3}$/.test(clean)) {
            const tUpper = (it.type || '').toUpperCase();
            const normT = (tUpper === 'BOX' || tUpper === 'SHUFFLE') ? 'BOX' : 'DIRECT';
            itemsToAddSet.add(`${clean}:${normT}`);
          }
        }
        if (itemsToAddSet.size > 0) {
          const normBase = activeGameSlot.replace(/\s*(game|dear)\s*/gi, '').trim();
          const slotVariants = [activeGameSlot, normBase, `${normBase} Game`, `${normBase} DEAR`];
          for (let s = 0; s < slotVariants.length; s++) {
            const k = slotVariants[s];
            if (k) {
              const existingSet = new Set(next[k] || []);
              itemsToAddSet.forEach((n) => existingSet.add(n));
              next[k] = Array.from(existingSet);
            }
          }
        }
        return next;
      });

      // Also trigger a background limits refresh to stay authoritative
      customerService.getLimits().then((lims) => {
        if (lims?.taken3DigitNumbers) {
          setTaken3DigitNumbers((prev) => ({ ...prev, ...lims.taken3DigitNumbers }));
        }
        if (lims?.globalNumberCounts) {
          setGlobalNumberCounts(lims.globalNumberCounts);
        }
      }).catch(() => null);

      setBetSlip([]);
      addToast(`Ticket #${newTicket.id} saved successfully!`, 'success');
      return newTicket;
    } catch (err: any) {
      throw err;
    } finally {
      isSavingTicketRef.current = false;
    }
  };



  const deleteTicket = async (ticketId: string): Promise<boolean> => {
    try {
      if (isAdminLoggedIn) {
        await adminService.deleteTicket(ticketId);
      } else {
        await customerService.deleteTicket(ticketId);
      }
      setPlacedTickets((prev) => prev.filter((t) => t.id !== ticketId && t.ticketId !== ticketId));
      addToast(`Bill #${ticketId} deleted successfully!`, 'success');
      return true;
    } catch (e: any) {
      addToast(e?.message || 'Failed to delete bill', 'error');
      return false;
    }
  };



  const publishGameResult = async (
    slot: GameSlot,
    prize1: string,
    prize2: string,
    prize3: string,
    prize4: string,
    compliments: string[][],
    prize5?: string,
    date?: string,
    targetSection?: '1ST' | 'OTHER'
  ) => {
    const todayStr = getBusinessDateIST();
    const targetDate = date && date.trim() ? date.trim() : todayStr;
    let savedResult: GameResult | null = null;

    try {
      const newRes = await adminService.publishResult(slot, prize1, prize2, prize3, prize4, compliments, prize5, targetDate, targetSection);

      const existingRes = allPublishedResults[`${targetDate}_${slot}`] || allPublishedResults[slot];
      const nowIso = new Date().toISOString();

      let pubAt1st = newRes?.publishedAt1st || existingRes?.publishedAt1st;
      let pubAtOther = newRes?.publishedAtOther || existingRes?.publishedAtOther;

      if (targetSection === '1ST') {
        pubAt1st = nowIso;
      } else if (targetSection === 'OTHER') {
        pubAtOther = nowIso;
      } else {
        if (prize1 && prize1.trim() && !pubAt1st) pubAt1st = nowIso;
        if ((prize2 || prize3 || prize4 || (compliments && compliments.length > 0)) && !pubAtOther) pubAtOther = nowIso;
      }

      const resultToApply: GameResult = {
        ...(newRes || {}),
        id: newRes?.id || existingRes?.id || `res_${Date.now()}`,
        date: targetDate,
        gameSlot: slot,
        prize1: (newRes?.prize1 || prize1 || existingRes?.prize1 || '').trim(),
        prize2: (newRes?.prize2 || prize2 || existingRes?.prize2 || '').trim(),
        prize3: (newRes?.prize3 || prize3 || existingRes?.prize3 || '').trim(),
        prize4: (newRes?.prize4 || prize4 || existingRes?.prize4 || '').trim(),
        prize5: (newRes?.prize5 || prize5 || existingRes?.prize5 || '').trim(),
        compliments: (newRes?.compliments && newRes.compliments.length > 0) ? newRes.compliments : compliments,
        publishedAt: newRes?.publishedAt || nowIso,
        publishedAt1st: pubAt1st,
        publishedAtOther: pubAtOther,
      };
      savedResult = resultToApply;
      const normDate = extractDateStr(targetDate);
      
      setAllPublishedResults((prev) => ({
        ...prev,
        [`${targetDate}_${slot}`]: resultToApply,
        [`${normDate}_${slot}`]: resultToApply,
        [slot]: resultToApply,
      }));

      setGameResults((prev) => ({ ...prev, [slot]: resultToApply }));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('lucky10_results_updated'));
      }
      addToast(`Winning numbers published for ${slot} (${targetDate})!`, 'success');

      // Immediately evaluate and update local placed tickets for this slot and date
      setPlacedTickets((prev) =>
        prev.map((t) => {
          const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
          if (t.gameSlot === slot && tDate === targetDate) {
            if (!resultToApply.prize1 || !resultToApply.prize1.trim()) {
              return {
                ...t,
                winAmount: 0.0,
                status: 'PENDING',
              };
            }
            const evalRes = evaluateTicket(t, resultToApply);
            return {
              ...t,
              winAmount: evalRes.totalWinAmount,
              status: evalRes.isWinner ? 'WON' : 'LOST',
            };
          }
          return t;
        })
      );
    } catch (err: any) {
      const msg = err?.message || 'Failed to publish result. Please try again.';
      addToast(msg, 'error');
      throw err;
    }

    // Also pull latest calculated records directly from server
    if (isAdminLoggedIn) {
      adminService.getAllTickets().then((tkts) => {
        if (tkts) {
          setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('lucky10_tickets_updated'));
          }
        }
      }).catch(() => {});
    } else if (currentUser) {
      customerService.getUserTickets().then((tkts) => {
        if (tkts) {
          setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('lucky10_tickets_updated'));
          }
        }
      }).catch(() => {});
    }

    return savedResult!;
  };

  const createUser = async (agencyName: string, username: string, password: string, mode: string): Promise<boolean> => {
    const cleanAgency = agencyName.trim();
    const cleanUsername = username.trim() || cleanAgency;
    const cleanPass = password.trim();

    try {
      const newUser = await adminService.createUser({ agencyName: cleanAgency, username: cleanUsername, password: cleanPass, mode });
      if (newUser && newUser.id) {
        const userToSave: UserAccount = {
          id: newUser.id,
          name: newUser.name || cleanAgency,
          email: newUser.email || `${cleanUsername.toLowerCase().replace(/[^a-z0-9]/g, '') || 'agency'}@lucky10.com`,
          username: newUser.username || cleanUsername,
          password: cleanPass,
          mode: newUser.mode || mode,
          role: newUser.role || 'CUSTOMER',
          isActive: newUser.isActive !== false,
          createdAt: newUser.createdAt || new Date().toISOString().split('T')[0],
        };
        setRegisteredUsers((prev) => [userToSave, ...prev.filter((u) => u.id !== userToSave.id)]);
        addToast(`Agency '${cleanAgency}' (User: ${cleanUsername}) created successfully!`, 'success');
        
        // Immediately refresh users from database
        adminService.getAllUsers().then((fresh) => {
          if (fresh) setRegisteredUsers(fresh);
        }).catch(() => {});
        return true;
      }
      throw new Error('Failed to create agency user on server');
    } catch (err: any) {
      const msg = err?.message || 'Failed to create user on server';
      addToast(msg, 'error');
      throw err;
    }
  };

  const deleteUser = async (userId: string) => {
    try {
      await adminService.deleteUser(userId);
      setRegisteredUsers((prev) => prev.filter((u) => u.id !== userId && u.name !== userId && u.username !== userId));
      addToast('User deleted successfully', 'info');
    } catch (err: any) {
      console.warn('Backend delete failed, removing locally:', err);
      setRegisteredUsers((prev) => prev.filter((u) => u.id !== userId && u.name !== userId && u.username !== userId));
      addToast('User deleted locally', 'info');
    }
  };

  const changeUserPassword = async (userId: string, newPass: string): Promise<boolean> => {
    const cleanPass = newPass.trim();
    if (!cleanPass) {
      addToast('Password cannot be empty', 'error');
      return false;
    }
    try {
      await adminService.changeUserPassword(userId, cleanPass);
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.id === userId || u.username === userId || u.name === userId
            ? { ...u, password: cleanPass }
            : u
        )
      );
      addToast('Password updated successfully!', 'success');
      return true;
    } catch (err: any) {
      console.warn('Backend password update failed, updating locally:', err);
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.id === userId || u.username === userId || u.name === userId
            ? { ...u, password: cleanPass }
            : u
        )
      );
      addToast('Password updated successfully!', 'success');
      return true;
    }
  };

  const updateUserMode = async (userId: string, newMode: string): Promise<boolean> => {
    const cleanMode = newMode.trim();
    if (!cleanMode) {
      addToast('Commission mode cannot be empty', 'error');
      return false;
    }
    try {
      await adminService.updateUserMode(userId, cleanMode);
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.id === userId || u.username === userId || u.name === userId
            ? { ...u, mode: cleanMode }
            : u
        )
      );
      if (currentUser && (currentUser.id === userId || currentUser.username === userId || currentUser.name === userId)) {
        setCurrentUser((prev) => (prev ? { ...prev, mode: cleanMode } : null));
      }
      addToast(`Commission rate updated to ${cleanMode}!`, 'success');
      return true;
    } catch (err: any) {
      console.warn('Backend mode update failed, updating locally:', err);
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.id === userId || u.username === userId || u.name === userId
            ? { ...u, mode: cleanMode }
            : u
        )
      );
      if (currentUser && (currentUser.id === userId || currentUser.username === userId || currentUser.name === userId)) {
        setCurrentUser((prev) => (prev ? { ...prev, mode: cleanMode } : null));
      }
      addToast(`Commission rate updated to ${cleanMode} locally!`, 'success');
      return true;
    }
  };

  const clearAllUsers = async () => {
    try {
      await adminService.clearAllUsers();
      setRegisteredUsers([]);
      addToast('All users deleted successfully!', 'success');
    } catch (err: any) {
      addToast(err.message || 'Failed to clear users', 'error');
    }
  };

  const toggleUserStatus = async (userId: string, targetActive?: boolean) => {
    try {
      const explicitActive = targetActive !== undefined ? targetActive : undefined;
      const res = await adminService.toggleUserStatus(userId, explicitActive);
      const newActive = res.isActive !== undefined ? res.isActive : (targetActive !== undefined ? targetActive : true);
      setRegisteredUsers((prev) =>
        prev.map((u) =>
          u.id === userId || u.name === userId || u.username === userId
            ? { ...u, isActive: newActive }
            : u
        )
      );
      addToast(`User ${newActive ? 'activated' : 'deactivated'} successfully`, 'info');
      // Fetch fresh authoritative users list from backend to ensure 100% database sync
      const freshUsers = await adminService.getAllUsers();
      if (freshUsers) setRegisteredUsers(freshUsers);
    } catch (err: any) {
      addToast(err?.message || 'Failed to update user status', 'error');
      try {
        const freshUsers = await adminService.getAllUsers();
        if (freshUsers) setRegisteredUsers(freshUsers);
      } catch {}
    }
  };

  const toggleAllUsersStatus = async (isActive: boolean) => {
    try {
      await adminService.toggleAllUsersStatus(isActive);
      setRegisteredUsers((prev) => prev.map((u) => ({ ...u, isActive })));
      addToast(`All users ${isActive ? 'activated' : 'deactivated'} successfully!`, 'success');
      const freshUsers = await adminService.getAllUsers();
      if (freshUsers) setRegisteredUsers(freshUsers);
    } catch (err: any) {
      addToast(err?.message || 'Failed to update all users status', 'error');
      try {
        const freshUsers = await adminService.getAllUsers();
        if (freshUsers) setRegisteredUsers(freshUsers);
      } catch {}
    }
  };

  const refreshAllData = useCallback(async () => {
    try {
      const todayStr = getBusinessDateIST();
      const [todayRes, lims] = await Promise.all([
        customerService.getTodayResults(todayStr).catch(() => ({})),
        customerService.getLimits().catch(() => null),
      ]);

      if (todayRes && Object.keys(todayRes).length > 0) {
        setGameResults((prev) => ({ ...prev, ...todayRes }));
        setAllPublishedResults((prev) => {
          const updated: Record<string, GameResult> = { ...prev, ...todayRes };
          Object.values(todayRes).forEach((r: any) => {
            if (r && r.date && r.gameSlot) {
              const normDate = extractDateStr(r.date);
              if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              updated[`${r.date}_${r.gameSlot}`] = r;
            }
          });
          return updated;
        });
      }

      if (lims) {
        if (lims.blockedNumbers) setBlockedNumbers(lims.blockedNumbers);
        if (lims.agencyLimits) setAgencyNumberLimits(lims.agencyLimits);
        if (lims.globalLimit) setGlobalLimitRule(lims.globalLimit);
        if (lims.globalNumberCounts) setGlobalNumberCounts(lims.globalNumberCounts);
      }

      if (isAdminLoggedIn) {
        const [users, tkts] = await Promise.all([
          adminService.getAllUsers().catch(() => null),
          adminService.getTicketsByDate(todayStr).catch(() => null),
        ]);
        if (users) setRegisteredUsers(users);
        if (tkts) setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
      } else if (currentUser) {
        const tkts = await customerService.getTicketsByDate(todayStr).catch(() => null);
        if (tkts) {
          setPlacedTickets((prev) => dedupeTickets([...tkts, ...prev]));
        }
      }
    } catch {}
  }, [currentUser, isAdminLoggedIn]);

  const refreshResults = useCallback(async (dateStr?: string) => {
    try {
      const targetDate = dateStr && dateStr.trim() ? dateStr.trim() : getBusinessDateIST();
      const byDateRes = await customerService.getResultsByDate(targetDate).catch(() => ({}));

      if (byDateRes && Object.keys(byDateRes).length > 0) {
        setGameResults((prev) => ({ ...prev, ...byDateRes }));
        setAllPublishedResults((prev) => {
          const updated: Record<string, GameResult> = { ...prev, ...byDateRes };
          Object.values(byDateRes).forEach((r: any) => {
            if (r && r.date && r.gameSlot) {
              const normDate = extractDateStr(r.date);
              if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              updated[`${r.date}_${r.gameSlot}`] = r;
            }
          });
          return updated;
        });
      }
    } catch {}
  }, []);

  // ── fetchDataForDate ──────────────────────────────────────────────────────────
  // Fetches tickets and results for a SPECIFIC business date from the backend,
  // merging them into global state without replacing other-date records.
  // This is the authoritative fix for historical-date data isolation:
  //   - Results are stored by `${date}_${slot}` key (already correct)
  //   - Tickets are merged by ID deduplication so any date's records persist
  // Live realtime events (today's publication) do NOT fire fetchDataForDate,
  // so historical date data is never overwritten by today's events.
  const fetchDataForDate = useCallback(async (date: string) => {
    if (!date || !date.trim()) return;
    const targetDate = date.trim();
    try {
      // 1. Fetch results for this date and merge into allPublishedResults
      const dateResults = await customerService.getResultsByDate(targetDate).catch(() => ({}));
      if (dateResults && Object.keys(dateResults).length > 0) {
        setAllPublishedResults((prev) => {
          const updated: Record<string, GameResult> = { ...prev };
          Object.values(dateResults).forEach((r: any) => {
            if (r && r.date && r.gameSlot) {
              const normDate = extractDateStr(r.date);
              if (normDate) updated[`${normDate}_${r.gameSlot}`] = r;
              updated[`${r.date}_${r.gameSlot}`] = r;
            }
          });
          return updated;
        });
      }

      // 2. Fetch tickets for this date and MERGE into placedTickets (never replace)
      // Admin sees all agencies; customer sees only their own.
      const dateTickets = isAdminLoggedIn
        ? await adminService.getTicketsByDate(targetDate).catch(() => [] as PlacedTicket[])
        : currentUser
          ? await customerService.getTicketsByDate(targetDate).catch(() => [] as PlacedTicket[])
          : [];

      if (dateTickets && dateTickets.length > 0) {
        setPlacedTickets((prev) => {
          // Build a set of existing ticket IDs for fast lookup
          const existingIds = new Set(prev.map((t) => t.ticketId || t.id));
          // Only add tickets not already in state (dedup by ID)
          const newTickets = dateTickets.filter((t) => {
            const tid = (t as any).ticketId || t.id;
            return tid && !existingIds.has(tid);
          });
          if (newTickets.length === 0) return prev;
          return dedupeTickets([...prev, ...newTickets]);
        });
      }
    } catch {
      // non-fatal — historical fetch failure must not crash the UI
    }
  }, [currentUser, isAdminLoggedIn]);

  const userTickets = useMemo(() => {
    if (!currentUser) return placedTickets;
    if (currentUser.role === 'ADMIN') return placedTickets;
    const cId = (currentUser.id || '').toLowerCase();
    const uUsername = (currentUser.username || '').toLowerCase();
    const uName = (currentUser.name || '').toLowerCase();

    return placedTickets.filter((t) => {
      if (!t.userId) return true;
      const tUid = (t.userId || '').toLowerCase();
      const tAgency = ((t as any).agencyName || '').toLowerCase();
      const tUser = ((t as any).userName || '').toLowerCase();
      return (
        tUid === cId ||
        tUid === uUsername ||
        tUid === uName ||
        (tAgency && (tAgency === uUsername || tAgency === uName)) ||
        (tUser && (tUser === uUsername || tUser === uName))
      );
    });
  }, [placedTickets, currentUser]);

  const contextValue = useMemo<AppContextType>(() => ({
    currentView,
    setCurrentView,
    currentUser,
    isAdminLoggedIn,
    registeredUsers,
    activeGameSlot,
    setActiveGameSlot,
    betSlip,
    addToBetSlip,
    addBatchToBetSlip,
    removeFromBetSlip,
    clearBetSlip,
    placedTickets,
    userTickets,
    saveTicket,
    deleteTicket,
    gameResults,
    allPublishedResults,
    getResultForSlotAndDate,
    refreshResults,
    fetchDataForDate,
    publishGameResult,
    registerUser,
    createUser,
    deleteUser,
    changeUserPassword,
    updateUserMode,
    clearAllUsers,
    toggleUserStatus,
    toggleAllUsersStatus,
    loginUser,
    loginAdmin,
    logout,
    toasts,
    addToast,
    removeToast,
    viewHistory,
    goBack,
    agencyNumberLimits,
    blockedNumbers,
    globalLimitRule,
    addAgencyLimit,
    removeAgencyLimit,
    addBlockedNumber,
    removeBlockedNumber,
    updateGlobalLimit,
    checkBetEligibility,
    refreshAllData,
    maintenanceState,
    updateMaintenance,
    taken3DigitNumbers,
  }), [
    currentView,
    setCurrentView,
    currentUser,
    isAdminLoggedIn,
    registeredUsers,
    activeGameSlot,
    setActiveGameSlot,
    betSlip,
    addToBetSlip,
    addBatchToBetSlip,
    removeFromBetSlip,
    clearBetSlip,
    placedTickets,
    userTickets,
    saveTicket,
    deleteTicket,
    gameResults,
    allPublishedResults,
    getResultForSlotAndDate,
    refreshResults,
    fetchDataForDate,
    publishGameResult,
    registerUser,
    createUser,
    deleteUser,
    changeUserPassword,
    updateUserMode,
    clearAllUsers,
    toggleUserStatus,
    toggleAllUsersStatus,
    loginUser,
    loginAdmin,
    logout,
    toasts,
    addToast,
    removeToast,
    viewHistory,
    goBack,
    agencyNumberLimits,
    blockedNumbers,
    globalLimitRule,
    addAgencyLimit,
    removeAgencyLimit,
    addBlockedNumber,
    removeBlockedNumber,
    updateGlobalLimit,
    checkBetEligibility,
    refreshAllData,
    maintenanceState,
    updateMaintenance,
    taken3DigitNumbers,
  ]);


  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
