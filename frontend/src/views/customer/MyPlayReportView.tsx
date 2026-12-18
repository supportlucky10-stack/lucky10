import React, { useState, useEffect, useRef } from 'react';
import { HeaderBanner } from '../../components/HeaderBanner';
import { useApp } from '../../context/AppContext';
import { evaluateBetItem, getCommissionPercent } from '../../utils/gameRulesEngine';
import { getBusinessDateIST, extractDateStr } from '../../utils/dateUtils';
import { shareBill, shareWinningReport, prepareBillFile } from '../../utils/billShareUtils';
import { copyTextToClipboard } from '../../utils/shareUtils';
import {
  ClipboardList,
  Trophy,
  BarChart3,
  Calendar,
  ChevronRight,
  Trash2,
  Copy,
  Check,
  CheckCircle2,
} from 'lucide-react';



const formatPlacedAtDate = (str?: string): string => {
  if (!str) return '';
  const clean = str.trim();

  // If the string contains ISO timezone marker ('Z' or '+XX:XX' or '-XX:XX'), format accurately in IST (Asia/Kolkata)
  if (clean.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(clean)) {
    try {
      const d = new Date(clean);
      if (!isNaN(d.getTime())) {
        const formatter = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: true,
        });
        const parts = formatter.formatToParts(d);
        const dd = parts.find((p) => p.type === 'day')?.value || '01';
        const mm = parts.find((p) => p.type === 'month')?.value || '01';
        const yyyy = parts.find((p) => p.type === 'year')?.value || '2026';
        const hh = parts.find((p) => p.type === 'hour')?.value || '12';
        const min = parts.find((p) => p.type === 'minute')?.value || '00';
        const ss = parts.find((p) => p.type === 'second')?.value || '00';
        const ampm = (parts.find((p) => p.type === 'dayPeriod')?.value || 'AM').toUpperCase();
        return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss} ${ampm}`;
      }
    } catch {
      // fallback
    }
  }

  const match = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (match) {
    const [, yyyy, mmStr, ddStr, hStr, mStr, sStr] = match;
    const dd = ddStr.padStart(2, '0');
    const mm = mmStr.padStart(2, '0');
    const rawH = parseInt(hStr, 10);
    const ampm = rawH >= 12 ? 'PM' : 'AM';
    const hh = String(rawH % 12 || 12).padStart(2, '0');
    const min = mStr || '00';
    const ss = sStr || '00';
    return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss} ${ampm}`;
  }
  const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})[T\s]?(\d{2})?:?(\d{2})?:?(\d{2})?\s*(AM|PM)?/i);
  if (dmyMatch) {
    const [, ddStr, mmStr, yyStr, hStr, mStr, sStr, ampmStr] = dmyMatch;
    const dd = ddStr.padStart(2, '0');
    const mm = mmStr.padStart(2, '0');
    const yyyy = yyStr.length === 2 ? `20${yyStr}` : yyStr;
    const rawH = hStr ? parseInt(hStr, 10) : 0;
    const ampm = ampmStr ? ampmStr.toUpperCase() : (rawH >= 12 ? 'PM' : 'AM');
    const hh = String(rawH % 12 || (rawH === 0 ? 12 : rawH)).padStart(2, '0');
    const min = mStr || '00';
    const ss = sStr || '00';
    return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss} ${ampm}`;
  }
  const d = new Date(clean);
  if (isNaN(d.getTime())) return str;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  const rawH = d.getHours();
  const ampm = rawH >= 12 ? 'PM' : 'AM';
  const hh = String(rawH % 12 || 12).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss} ${ampm}`;
};

const getDisplayGame = (item: { number?: string; type?: string }): string => {
  const num = (item.number || '').trim();
  if (num.includes(':')) {
    return num.split(':')[0].trim().toUpperCase();
  }
  const typeStr = (item.type || '').toUpperCase();
  if (typeStr === 'DIRECT' || typeStr === 'SUPER') return 'SUPER';
  if (typeStr === 'SHUFFLE' || typeStr === 'BOX') return 'BOX';
  if (['AB', 'BC', 'AC', 'A', 'B', 'C'].includes(typeStr)) return typeStr;
  if (num.length === 1) return 'A';
  if (num.length === 2) return 'AB';
  return 'SUPER';
};

const getGameDetailGroup = (item: { number?: string; type?: string }): 'SUPER' | 'BOX' | 'AB / BC / AC' | 'A / B / C' => {
  const g = getDisplayGame(item);
  if (g === 'SUPER') return 'SUPER';
  if (g === 'BOX') return 'BOX';
  if (['AB', 'BC', 'AC'].includes(g)) return 'AB / BC / AC';
  if (['A', 'B', 'C'].includes(g)) return 'A / B / C';
  return 'SUPER';
};

const getDisplayPlayMode = (item: { playMode?: string; type?: string; number?: string }): string => {
  if (item.playMode) return item.playMode.toUpperCase();
  const typeStr = (item.type || '').toUpperCase();
  if (typeStr.includes('SET')) return 'SET';
  if (typeStr.includes('R') || typeStr.includes('RANGE')) return 'R';
  return 'DIRECT';
};

const WINNING_SECTION_ORDER = ['SUPER', 'BOX', 'AB', 'BC', 'AC', 'A', 'B', 'C'];

const getCategoryOrderRank = (category: string): number => {
  const catUpper = (category || '').toUpperCase().trim();
  const idx = WINNING_SECTION_ORDER.indexOf(catUpper);
  return idx !== -1 ? idx : 999;
};

const getPrizePositionDisplay = (card: any, category?: string): string => {
  const catUpper = (category || card.gameMode || card.type || '').toUpperCase().trim();
  
  // Specific winning type for BOX category
  if (catUpper === 'BOX') {
    const p = (card.prize || '').toUpperCase();
    if (p.includes('DOUBLE DIRECT')) return 'DOUBLE DIRECT';
    if (p.includes('DOUBLE TURN')) return 'DOUBLE TURN';
    if (p.includes('ULTA') || p.includes('ULTRA')) return 'ULTRA TURN';
    if (p.includes('STRAIGHT')) return 'STRAIGHT';
    return 'WINNER';
  }

  // For all other non-SUPER sections (AB, BC, AC, A, B, C), badge must display WINNER
  if (catUpper && catUpper !== 'SUPER') {
    return 'WINNER';
  }

  // Inside SUPER section:
  const p = (card.prize || '').toUpperCase();
  if (p.includes('1ST')) return '1ST PRIZE';
  if (p.includes('2ND')) return '2ND PRIZE';
  if (p.includes('3RD')) return '3RD PRIZE';
  if (p.includes('4TH')) return '4TH PRIZE';
  if (p.includes('5TH')) return '5TH PRIZE';
  if (p.includes('COMPLIMENT')) return 'COMPLIMENTS';
  return '1ST PRIZE';
};

const getPrizeRank = (prizeStr: string): number => {
  const p = (prizeStr || '').toUpperCase();
  if (p.includes('STRAIGHT')) return 1;
  if (p.includes('DOUBLE DIRECT')) return 2;
  if (p.includes('DOUBLE TURN')) return 3;
  if (p.includes('ULTA')) return 4;
  if (p.includes('1ST') || p.includes('1 DIGIT') || p.includes('2 DIGIT') || p.includes('BOX')) return 1;
  if (p.includes('2ND')) return 2;
  if (p.includes('3RD')) return 3;
  if (p.includes('4TH')) return 4;
  if (p.includes('5TH')) return 5;
  if (p.includes('COMPLIMENT') || p.includes('6TH')) return 6;
  return 1;
};

const getDisplayNumber = (item: { number?: string; type?: string }): string => {
  const num = item.number || '';
  if (num.includes(':')) {
    return num.split(':')[1];
  }
  return num;
};

const formatCustomerName = (name?: string): string => {
  if (!name || name.trim().toLowerCase() === 'customer') return '';
  return name.trim();
};

type ReportSection = 'HUB' | 'SALES' | 'WINNING' | 'OVER_COUNT' | 'DAILY';

export const MyPlayReportView: React.FC = () => {
  const { userTickets, placedTickets, currentUser, getResultForSlotAndDate, setCurrentView, deleteTicket, addToast, refreshAllData, fetchDataForDate } = useApp();
  const [activeSection, setActiveSection] = useState<ReportSection>('HUB');

  // Auto-sync fresh tickets and results whenever Customer opens Reports or results/tickets update
  useEffect(() => {
    refreshAllData();

    const handleSync = () => {
      refreshAllData();
    };

    window.addEventListener('lucky10_results_updated', handleSync);
    window.addEventListener('lucky10_tickets_updated', handleSync);
    window.addEventListener('focus', handleSync);

    return () => {
      window.removeEventListener('lucky10_results_updated', handleSync);
      window.removeEventListener('lucky10_tickets_updated', handleSync);
      window.removeEventListener('focus', handleSync);
    };
  }, [refreshAllData]);

  // Dates & Form State for Sales Report Form
  const todayStr = getBusinessDateIST();

  const [fromDate, setFromDate] = useState<string>(todayStr);
  const [toDate, setToDate] = useState<string>(todayStr);
  const [isFullView, setIsFullView] = useState<boolean>(false);
  const [slotFilter, setSlotFilter] = useState<'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM'>('ALL');
  
  // Sales Report Filters
  const [digitFilter, setDigitFilter] = useState<'ALL' | 'NONE' | '1' | '2' | '3'>('NONE');
  const [subOptionFilter, setSubOptionFilter] = useState<string>('NONE');
  const [searchNumber, setSearchNumber] = useState<string>('');

  // Detailed Sales Report Overlay State
  const [showSalesDetails, setShowSalesDetails] = useState<boolean>(false);
  const [selectedSingleTicket, setSelectedSingleTicket] = useState<any | null>(null);
  const [deleteSingleTicketTarget, setDeleteSingleTicketTarget] = useState<any | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletedTicketIds, setDeletedTicketIds] = useState<string[]>([]);
  const [deletedSuccessBillId, setDeletedSuccessBillId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [copiedWinningCardId, setCopiedWinningCardId] = useState<string | null>(null);
  const [copiedPrizeCardId, setCopiedPrizeCardId] = useState<string | null>(null);
  const detailLongPressTimerRef = React.useRef<any>(null);

  // Strictly isolate tickets for the logged-in user / agency
  const currentUserTickets = React.useMemo(() => {
    const pool = userTickets && userTickets.length > 0 ? userTickets : placedTickets;
    if (!currentUser) return pool;
    if (currentUser.role === 'ADMIN') return pool.filter((t) => !deletedTicketIds.includes(t.id));
    const cId = (currentUser.id || '').toLowerCase();
    const uUsername = (currentUser.username || '').toLowerCase();
    const uName = (currentUser.name || '').toLowerCase();

    return pool.filter((t) => {
      if (deletedTicketIds.includes(t.id)) return false;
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
  }, [currentUser, placedTickets, userTickets, deletedTicketIds]);

  const [isSharingBill, setIsSharingBill] = useState(false);
  const cachedDetailBillFilePromiseRef = useRef<Promise<File | null> | null>(null);

  useEffect(() => {
    if (selectedSingleTicket) {
      const timer = setTimeout(() => {
        const agency =
          (selectedSingleTicket as any).agencyName ||
          (selectedSingleTicket as any).userName ||
          currentUser?.name ||
          currentUser?.agencyName ||
          'Agency';
        cachedDetailBillFilePromiseRef.current = prepareBillFile(selectedSingleTicket, 'bill-details-share-container', agency);
      }, 50);
      return () => clearTimeout(timer);
    } else {
      cachedDetailBillFilePromiseRef.current = null;
    }
  }, [selectedSingleTicket, currentUser]);

  const [copiedDetailBillId, setCopiedDetailBillId] = useState<string | null>(null);

  const handleCopyDetailBillId = async (id: string | number) => {
    const textToCopy = `Bill ID - ${id}`;
    const ok = await copyTextToClipboard(textToCopy);
    if (ok) {
      setCopiedDetailBillId(String(id));
      addToast(`Copied ${textToCopy}`, 'success');
      setTimeout(() => setCopiedDetailBillId(null), 2000);
    } else {
      addToast('Failed to copy Bill ID', 'error');
    }
  };

  const handleShareBillToWhatsApp = async () => {
    if (!selectedSingleTicket || isSharingBill) return;
    setIsSharingBill(true);
    try {
      const agency =
        (selectedSingleTicket as any).agencyName ||
        (selectedSingleTicket as any).userName ||
        currentUser?.name ||
        currentUser?.agencyName ||
        'Agency';
      let readyFile: File | null = null;
      if (cachedDetailBillFilePromiseRef.current) {
        readyFile = await cachedDetailBillFilePromiseRef.current;
      }
      if (!readyFile) {
        readyFile = await prepareBillFile(selectedSingleTicket, 'bill-details-share-container', agency);
      }
      await shareBill(
        selectedSingleTicket,
        'bill-details-share-container',
        agency,
        readyFile
      );
    } finally {
      setIsSharingBill(false);
    }
  };

  const handleShareWinningReportToWhatsApp = () => {
    shareWinningReport({
      slotFilter: winningSlotFilter === 'ALL' ? 'ALL' : winningSlotFilter,
      fromDate: formatDateDisplay(winningFromDate),
      toDate: formatDateDisplay(winningToDate),
      agencyName: currentUser?.name || currentUser?.agencyName || 'Agency',
      winningTotalCount,
      winningGrandTotal,
      categories: displayWinningCategories,
    });
  };

  const handleCopyWinningCard = (ticketId: string, cardId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    navigator.clipboard.writeText(ticketId);
    setCopiedWinningCardId(cardId);
    addToast(`Copied Bill ID ${ticketId}`, 'success');
    setTimeout(() => {
      setCopiedWinningCardId((prev) => (prev === cardId ? null : prev));
    }, 2000);
  };

  const getTemplatePrizeLabel = (card: any, category?: string): string => {
    const catUpper = (category || card.gameMode || card.type || '').toUpperCase().trim();
    const p = (card.prize || '').toUpperCase();

    if (catUpper === 'BOX' || p.includes('BOX')) {
      if (p.includes('DOUBLE DIRECT')) return 'Box - Double Direct';
      if (p.includes('DOUBLE TURN')) return 'Box - Double Turn';
      if (p.includes('ULTA') || p.includes('ULTRA')) return 'Box - Ultra Turn';
      if (p.includes('STRAIGHT')) return 'Box - Straight';
      return 'Box - Straight';
    }

    if (catUpper && catUpper !== 'SUPER') {
      return catUpper;
    }

    if (p.includes('1ST')) return '1st Prize';
    if (p.includes('2ND')) return '2nd Prize';
    if (p.includes('3RD')) return '3rd Prize';
    if (p.includes('4TH')) return '4th Prize';
    if (p.includes('5TH')) return '5th Prize';
    if (p.includes('COMPLIMENT') || p.includes('6TH')) return 'Compliments';
    return '1st Prize';
  };

  const handleCopyPrizeTemplate = async (card: any, category: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const prizeLabel = getTemplatePrizeLabel(card, category);
    const formattedAmount = Number(card.total || 0).toLocaleString('en-IN');
    const text =
      `🏆🏆🏆🏆🏆🏆🏆🏆\n\n` +
      `BILL ID : ${card.ticketId}\n` +
      `NUMBER : ${card.number}\n` +
      `COUNT : ${card.count}\n` +
      `PRIZE : ${prizeLabel}\n` +
      `AMOUNT : ₹${formattedAmount}/-`;
    await copyTextToClipboard(text);
    setCopiedPrizeCardId(card.id);
    addToast(`Copied ${prizeLabel} details`, 'success');
  };

  const startDetailLongPress = (tkt: any) => {
    detailLongPressTimerRef.current = setTimeout(() => {
      setDeleteSingleTicketTarget(tkt);
    }, 1200);
  };

  const cancelDetailLongPress = () => {
    if (detailLongPressTimerRef.current) {
      clearTimeout(detailLongPressTimerRef.current);
      detailLongPressTimerRef.current = null;
    }
  };

  // Dates & Form State for Winning Report Form (matching Image 1)
  const [winningFromDate, setWinningFromDate] = useState<string>(todayStr);
  const [winningToDate, setWinningToDate] = useState<string>(todayStr);
  const [isWinningFullView, setIsWinningFullView] = useState<boolean>(false);
  const [winningSlotFilter, setWinningSlotFilter] = useState<'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM'>('ALL');
  const [winningDigitFilter, setWinningDigitFilter] = useState<'ALL' | 'NONE' | '1' | '2' | '3'>('NONE');
  const [winningSubOptionFilter, setWinningSubOptionFilter] = useState<string>('NONE');
  const [winningSearchNumber, setWinningSearchNumber] = useState<string>('');
  
  // Detailed Winning Report Overlay State (matching Image 2)
  const [showWinningDetails, setShowWinningDetails] = useState<boolean>(false);
  const [selectedWinningCardId, setSelectedWinningCardId] = useState<string | null>(null);

  // Dates & Form State for Daily Report Form (matching Image 1)
  const [dailyFromDate, setDailyFromDate] = useState<string>(todayStr);
  const [dailyToDate, setDailyToDate] = useState<string>(todayStr);
  const [dailySlotFilter, setDailySlotFilter] = useState<'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM'>('ALL');

  // Dates & Form State for Over Count Report (Count Report)
  const [overCountDate, setOverCountDate] = useState<string>(todayStr);
  const [overCountToDate, setOverCountToDate] = useState<string>(todayStr);
  const [overCountSlot, setOverCountSlot] = useState<'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM'>('ALL');
  
  interface DisplayedCountReportData {
    rows: Array<{
      name: string;
      count: number;
      rate: string;
      cash: number;
    }>;
    totalCount: number;
    totalCash: number;
    slot: 'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM';
    fromDate: string;
    toDate: string;
  }
  const [displayedCountReport, setDisplayedCountReport] = useState<DisplayedCountReportData | null>(null);
  const [isCountReportLoading, setIsCountReportLoading] = useState<boolean>(false);

  const salesFromRef = React.useRef<HTMLInputElement>(null);
  const salesToRef = React.useRef<HTMLInputElement>(null);
  const winFromRef = React.useRef<HTMLInputElement>(null);
  const winToRef = React.useRef<HTMLInputElement>(null);
  const dailyFromRef = React.useRef<HTMLInputElement>(null);
  const dailyToRef = React.useRef<HTMLInputElement>(null);
  const countFromRef = React.useRef<HTMLInputElement>(null);
  const countToRef = React.useRef<HTMLInputElement>(null);

  const triggerDatePicker = (ref: React.RefObject<HTMLInputElement | null>) => {
    if (ref.current) {
      if ('showPicker' in ref.current && typeof (ref.current as any).showPicker === 'function') {
        try {
          (ref.current as any).showPicker();
        } catch (err) {
          ref.current.click();
        }
      } else {
        ref.current.click();
      }
    }
  };

  const resetDatesToCurrent = () => {
    const currentToday = getBusinessDateIST();
    setFromDate(currentToday);
    setToDate(currentToday);
    setWinningFromDate(currentToday);
    setWinningToDate(currentToday);
    setDailyFromDate(currentToday);
    setDailyToDate(currentToday);
    setOverCountDate(currentToday);
    setOverCountToDate(currentToday);
    setOverCountSlot('ALL');
    setDisplayedCountReport(null);
    setIsCountReportLoading(false);
  };

  // ── Historical Date Fetch ────────────────────────────────────────────────
  // Whenever a date filter changes, immediately fetch that date's authoritative
  // tickets + results from the backend and merge into global state.
  // This ensures historical dates show the correct data without logout/login.
  const allActiveDates = React.useMemo(() => {
    const dates = new Set<string>();
    const addRange = (from: string, to: string) => {
      if (!from || !to) return;
      const start = new Date(from);
      const end = new Date(to);
      const maxDays = 31;
      let count = 0;
      const cur = new Date(start);
      while (cur <= end && count < maxDays) {
        dates.add(cur.toISOString().split('T')[0]);
        cur.setDate(cur.getDate() + 1);
        count++;
      }
    };
    addRange(fromDate, toDate);
    addRange(winningFromDate, winningToDate);
    addRange(dailyFromDate, dailyToDate);
    addRange(overCountDate, overCountToDate);
    return Array.from(dates);
  }, [fromDate, toDate, winningFromDate, winningToDate, dailyFromDate, dailyToDate, overCountDate, overCountToDate]);

  useEffect(() => {
    if (!fetchDataForDate) return;
    allActiveDates.forEach((date) => {
      fetchDataForDate(date);
    });
  }, [allActiveDates, fetchDataForDate]);


  const handleSelectOverCountSlot = (slot: 'ALL' | '1 PM' | '3 PM' | '6 PM' | '8 PM') => {
    setOverCountSlot(slot);
    setDisplayedCountReport(null);
    setIsCountReportLoading(false);
  };

  const handleOverCountDateChange = (val: string) => {
    setOverCountDate(val);
    setDisplayedCountReport(null);
    setIsCountReportLoading(false);
  };

  const handleOverCountToDateChange = (val: string) => {
    setOverCountToDate(val);
    setDisplayedCountReport(null);
    setIsCountReportLoading(false);
  };

  const handleGenerateCountReport = () => {
    setDisplayedCountReport(null);
    setIsCountReportLoading(true);

    setTimeout(() => {
      const targetFrom = overCountDate;
      const targetTo = overCountToDate;
      const targetSlot = overCountSlot;
      const ticketSource = currentUserTickets;

      const filtered = ticketSource.filter((tkt) => {
        if (targetSlot !== 'ALL') {
          const slotPrefix = targetSlot.split(' ')[0];
          if (!tkt.gameSlot.startsWith(slotPrefix) && !tkt.gameSlot.includes(targetSlot)) {
            return false;
          }
        }
        const tktDate = extractDateStr(tkt.placedAt || (tkt as any).createdAt);
        if (tktDate < targetFrom || tktDate > targetTo) {
          return false;
        }
        return true;
      });

      let superCount = 0, superCash = 0;
      let boxCount = 0, boxCash = 0;
      let pairCount = 0, pairCash = 0;
      let singleCount = 0, singleCash = 0;

      filtered.forEach((tkt) => {
        tkt.items.forEach((item: any) => {
          const type = (item.type || '').toUpperCase();
          const numStr = String(item.number || '').trim();
          const cnt = Number(item.count || 0);
          const amt = Number(item.totalAmount || 0);

          // Detect 1-digit (A, B, C) - ₹12 unit price
          const is1Digit = numStr.startsWith('A:') || numStr.startsWith('B:') || numStr.startsWith('C:') || ['A', 'B', 'C', 'POSITION'].includes(type) || item.unitPrice === 12;
          // Detect 2-digit (AB, BC, AC) - ₹10 unit price
          const is2Digit = !is1Digit && (numStr.startsWith('AB:') || numStr.startsWith('AC:') || numStr.startsWith('BC:') || ['AB', 'AC', 'BC', 'PAIR'].includes(type));
          // Detect 3-digit Box - ₹10 unit price
          const isBox = !is1Digit && !is2Digit && (type === 'BOX' || type === 'SHUFFLE' || type === 'BOX COUNT');
          // Remaining is 3-digit Super - ₹10 unit price
          const isSuper = !is1Digit && !is2Digit && !isBox;

          if (is1Digit) {
            singleCount += cnt;
            singleCash += amt || (cnt * 12);
          } else if (is2Digit) {
            pairCount += cnt;
            pairCash += amt || (cnt * 10);
          } else if (isBox) {
            boxCount += cnt;
            boxCash += amt || (cnt * 10);
          } else if (isSuper) {
            superCount += cnt;
            superCash += amt || (cnt * 10);
          }
        });
      });

      const rows = [
        {
          name: 'SUPER',
          count: superCount,
          rate: superCount > 0 ? (superCash / superCount).toFixed(1) : '10.0',
          cash: superCash,
        },
        {
          name: 'BOX',
          count: boxCount,
          rate: boxCount > 0 ? (boxCash / boxCount).toFixed(1) : '10.0',
          cash: boxCash,
        },
        {
          name: 'AB/BC/AC',
          count: pairCount,
          rate: pairCount > 0 ? (pairCash / pairCount).toFixed(1) : '10.0',
          cash: pairCash,
        },
        {
          name: 'A/B/C',
          count: singleCount,
          rate: singleCount > 0 ? (singleCash / singleCount).toFixed(1) : '12.0',
          cash: singleCash,
        },
      ];

      const totalCount = superCount + boxCount + pairCount + singleCount;
      const totalCash = superCash + boxCash + pairCash + singleCash;

      setDisplayedCountReport({
        rows,
        totalCount,
        totalCash,
        slot: targetSlot,
        fromDate: targetFrom,
        toDate: targetTo,
      });
      setIsCountReportLoading(false);
    }, 120);
  };

  const [isDayDetail, setIsDayDetail] = useState<boolean>(true);
  const [isGameDetail, setIsGameDetail] = useState<boolean>(false);
  const [showDailyReportOverlay, setShowDailyReportOverlay] = useState<boolean>(false);
  const [activeDailyOverlayTab, setActiveDailyOverlayTab] = useState<'DAY' | 'GAME'>('DAY');

  // Helper to format YYYY-MM-DD -> DD-MM-YYYY
  const formatDateDisplay = (dateStr: string) => {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}-${parts[1]}-${parts[0]}`;
    }
    return dateStr;
  };

  // Dynamically filter daily rows between dailyFromDate and dailyToDate (inclusive) strictly from placed tickets
  const filteredDailyRows = React.useMemo(() => {
    const dateMap = new Map<string, { date: string; sale: number; prize: number }>();
    const ticketSource = currentUserTickets;

    ticketSource.forEach((t) => {
      const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
      if (tDate >= dailyFromDate && tDate <= dailyToDate) {
        if (dailySlotFilter === 'ALL' || t.gameSlot.toUpperCase().startsWith(dailySlotFilter.toUpperCase())) {
          const displayD = formatDateDisplay(tDate);
          const existing = dateMap.get(tDate) || { date: displayD, sale: 0, prize: 0 };
          existing.sale += t.totalAmount;
          
          const res = getResultForSlotAndDate(t.gameSlot, tDate);
          if (res) {
            t.items.forEach((item: any) => {
              const evalRes = evaluateBetItem(item, res);
              if (evalRes.isWinner) {
                existing.prize += evalRes.winAmount;
              }
            });
          }
          dateMap.set(tDate, existing);
        }
      }
    });

    // If no records in range, create at least selected fromDate entry
    if (dateMap.size === 0 && dailyFromDate && dailyToDate) {
      dateMap.set(dailyFromDate, {
        date: formatDateDisplay(dailyFromDate),
        sale: 0,
        prize: 0,
      });
    }

    return Array.from(dateMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([_, val]) => val);
  }, [dailyFromDate, dailyToDate, dailySlotFilter, currentUserTickets, todayStr, getResultForSlotAndDate]);

  const userCommissionPercent = React.useMemo(() => {
    return getCommissionPercent(currentUser?.mode);
  }, [currentUser]);

  // Aggregate dynamically calculated daily totals based on selected dates and filter
  const currentDailyTotalSale = filteredDailyRows.reduce((acc, r) => acc + r.sale, 0);
  const currentDailyTotalPrize = filteredDailyRows.reduce((acc, r) => acc + r.prize, 0);
  const currentDailyTotalComm = Math.round(currentDailyTotalSale * userCommissionPercent);
  const currentDailyNetTotal = currentDailyTotalSale - currentDailyTotalPrize - currentDailyTotalComm;

  // Game slot rows dynamically reflecting the selected date range & user tickets
  const dynamicGameRows = React.useMemo(() => {
    const ticketSource = currentUserTickets;

    if (dailySlotFilter === 'ALL') {
      const baseSlots = [
        { slotName: '1 PM', slotKey: '1 PM Game' },
        { slotName: '3 PM', slotKey: '3 PM Game' },
        { slotName: '6 PM', slotKey: '6 PM Game' },
        { slotName: '8 PM', slotKey: '8 PM Game' },
      ];

      return baseSlots.map((slot) => {
        const slotTickets = ticketSource.filter((t) => {
          const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
          return (
            tDate >= dailyFromDate &&
            tDate <= dailyToDate &&
            t.gameSlot === slot.slotKey
          );
        });
        const userSale = slotTickets.reduce((acc, t) => acc + t.totalAmount, 0);
        let userPrize = 0;
        slotTickets.forEach((t) => {
          const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
          const res = getResultForSlotAndDate(t.gameSlot, tDate);
          if (res) {
            t.items.forEach((item: any) => {
              const evalRes = evaluateBetItem(item, res);
              if (evalRes.isWinner) {
                userPrize += evalRes.winAmount;
              }
            });
          }
        });
        const userComm = Math.round(userSale * userCommissionPercent);

        return {
          slotName: slot.slotName,
          sale: userSale,
          prize: userPrize,
          comm: userComm,
        };
      });
    }

    // Specific game slot selected (1 PM / 3 PM / 6 PM / 8 PM):
    // Group bills into EXACTLY 4 rows: SUPER, BOX, AB / BC / AC, A / B / C
    const GAME_TYPE_GROUPS = ['SUPER', 'BOX', 'AB / BC / AC', 'A / B / C'] as const;
    const slotTickets = ticketSource.filter((t) => {
      const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
      return (
        tDate >= dailyFromDate &&
        tDate <= dailyToDate &&
        t.gameSlot.toUpperCase().startsWith(dailySlotFilter.toUpperCase())
      );
    });

    return GAME_TYPE_GROUPS.map((groupName) => {
      let groupSale = 0;
      let groupPrize = 0;

      slotTickets.forEach((t) => {
        const tDate = extractDateStr(t.placedAt || (t as any).createdAt);
        const res = getResultForSlotAndDate(t.gameSlot, tDate);

        t.items.forEach((item: any) => {
          if (getGameDetailGroup(item) === groupName) {
            const itemAmt = item.totalAmount ?? (item.count * (item.unitPrice || 10));
            groupSale += itemAmt;
            if (res) {
              const evalRes = evaluateBetItem(item, res);
              if (evalRes.isWinner) {
                groupPrize += evalRes.winAmount;
              }
            }
          }
        });
      });

      const groupComm = Math.round(groupSale * userCommissionPercent);

      return {
        slotName: groupName,
        sale: groupSale,
        prize: groupPrize,
        comm: groupComm,
      };
    });
  }, [dailyFromDate, dailyToDate, dailySlotFilter, currentUserTickets, todayStr, userCommissionPercent, getResultForSlotAndDate]);

  const filteredGameRows = dynamicGameRows;

  const allTickets = currentUserTickets;

  // Filter items matching digitFilter & subOptionFilter
  const isItemMatch = (item: any, digitF: string, subF: string) => {
    const itemType = (item.type || '').toUpperCase();
    const numStr = (item.number || '').toString().trim();
    const numLength = numStr.replace(/\D/g, '').length;

    // 1. Digit Filter
    if (digitF === '1') {
      const isOneDigit = numLength === 1 || ['A', 'B', 'C'].includes(itemType);
      if (!isOneDigit) return false;
    } else if (digitF === '2') {
      const isTwoDigit = numLength === 2 || ['AB', 'BC', 'AC'].includes(itemType);
      if (!isTwoDigit) return false;
    } else if (digitF === '3') {
      const isThreeDigit = numLength === 3 || ['SUPER', 'BOX', 'DIRECT', 'SHUFFLE'].includes(itemType);
      if (!isThreeDigit) return false;
    }

    // 2. Sub Option Filter
    if (subF !== 'ALL' && subF !== 'NONE') {
      const sub = subF.toUpperCase();
      if (sub === 'SUPER' || sub === 'DIRECT') {
        if (itemType !== 'SUPER' && itemType !== 'DIRECT') return false;
      } else if (sub === 'BOX' || sub === 'SHUFFLE') {
        if (itemType !== 'BOX' && itemType !== 'SHUFFLE') return false;
      } else {
        if (itemType !== sub) return false;
      }
    }

    return true;
  };

  // Filter tickets for Sales Report
  const displayTickets = allTickets
    .map((tkt) => {
      if (deletedTicketIds.includes(tkt.id)) return null;
      const tDate = extractDateStr(tkt.placedAt || (tkt as any).createdAt);
      if (fromDate && tDate < fromDate) return null;
      if (toDate && tDate > toDate) return null;
      if (slotFilter !== 'ALL' && !tkt.gameSlot.startsWith(slotFilter)) return null;

      const matchingItems = tkt.items.filter((item: any) => {
        if (searchNumber.trim() && !item.number.includes(searchNumber.trim())) {
          return false;
        }
        if (isFullView) {
          return isItemMatch(item, digitFilter, subOptionFilter);
        }
        return true;
      });

      if (matchingItems.length === 0) return null;

      return {
        ...tkt,
        displayItems: matchingItems,
        filteredTotalCount: matchingItems.reduce((acc, i) => acc + i.count, 0),
        filteredTotalAmount: matchingItems.reduce((acc, i) => acc + i.totalAmount, 0),
      };
    })
    .filter(Boolean) as any[];

  const totalDetailCount = displayTickets.reduce(
    (acc, tkt) => acc + tkt.filteredTotalCount,
    0
  );
  const grandDetailTotal = displayTickets.reduce((acc, tkt) => acc + tkt.filteredTotalAmount, 0);
  const getWinnerCardTheme = (_prize?: string) => {
    return {
      cardBorder: 'border-white shadow-[0_0_15px_rgba(255,255,255,0.25)]',
      cardBg: 'bg-neutral-950',
      headerBg: 'bg-gold-metallic border-b border-black/30',
      badge: 'border-2 border-black text-black bg-black/10 shadow-sm',
      totalText: 'text-gold',
      numberText: 'text-black',
    };
  };

  const getCategoryHeaderTheme = (_category?: string) => {
    return 'bg-gradient-to-r from-neutral-900 via-[#3a2a07] to-neutral-900 text-white border-2 border-gold/60 shadow-[0_0_20px_rgba(212,175,55,0.25)] font-black';
  };

  // Filter winning categories strictly from placed tickets matching winning numbers / status
  const displayWinningCategories = React.useMemo(() => {
    const ticketsToCheck = currentUserTickets;
    const catMap = new Map<string, any[]>();

    ticketsToCheck.forEach((ticket) => {
      const tDate = extractDateStr(ticket.placedAt);
      if (winningFromDate && tDate < winningFromDate) return;
      if (winningToDate && tDate > winningToDate) return;
      if (winningSlotFilter !== 'ALL' && !ticket.gameSlot.toUpperCase().startsWith(winningSlotFilter.toUpperCase())) return;

      const res = getResultForSlotAndDate(ticket.gameSlot, tDate);

      ticket.items.forEach((item: any, itemIdx: number) => {
        const num = getDisplayNumber(item);
        const count = item.count || 1;

        if (winningSearchNumber.trim() && !num.includes(winningSearchNumber.trim())) return;
        if (isWinningFullView && !isItemMatch(item, winningDigitFilter, winningSubOptionFilter)) return;

        const evalRes = evaluateBetItem(item, res);
        if (!evalRes.isWinner) return;

        const winAmt = evalRes.winAmount;
        if (winAmt > 0) {
          const gameTitle = getDisplayGame(item);
          const playModeTitle = getDisplayPlayMode(item);
          const catName = gameTitle;
          const existing = catMap.get(catName) || [];
          const prizesToDisplay = evalRes.winningPrizes && evalRes.winningPrizes.length > 0
            ? evalRes.winningPrizes
            : (evalRes.complimentOccurrences && evalRes.complimentOccurrences > 1
                ? Array.from({ length: evalRes.complimentOccurrences }, () => ({
                    prizeTitle: evalRes.prizeTitle,
                    winAmount: count * 20,
                  }))
                : [{
                    prizeTitle: evalRes.prizeTitle,
                    winAmount: winAmt,
                  }]);

          prizesToDisplay.forEach((prizeObj, pIdx) => {
            const pSuffix = prizesToDisplay.length > 1 ? `_p_${pIdx + 1}` : '';
            existing.push({
              id: item.id ? `w_${ticket.id}_${item.id}${pSuffix}` : `w_${ticket.id}_${itemIdx}_${num}_${prizeObj.prizeTitle}${pSuffix}`,
              ticketId: ticket.ticketId || ticket.id,
              userName: (ticket as any).agencyName || (ticket as any).userName || currentUser?.name || currentUser?.agencyName || 'Agency',
              agencyName: (ticket as any).agencyName || (ticket as any).userName || currentUser?.name || currentUser?.agencyName || 'Agency',
              customerName: formatCustomerName((ticket as any).customerName),
              prize: prizeObj.prizeTitle,
              number: num,
              count: count,
              total: prizeObj.winAmount,
              slot: ticket.gameSlot,
              type: gameTitle,
              gameMode: gameTitle,
              playMode: playModeTitle,
              placedAt: ticket.placedAt,
            });
          });
          catMap.set(catName, existing);
        }
      });
    });

    return Array.from(catMap.entries())
      .sort(([catA], [catB]) => getCategoryOrderRank(catA) - getCategoryOrderRank(catB))
      .map(([category, cards]) => {
        const sortedCards = [...cards].sort((a, b) => {
          const rankA = getPrizeRank(a.prize);
          const rankB = getPrizeRank(b.prize);
          if (rankA !== rankB) return rankA - rankB;
          return (b.ticketId || '').localeCompare(a.ticketId || '');
        });
        return { category, cards: sortedCards };
      });
  }, [currentUserTickets, winningSlotFilter, winningFromDate, winningToDate, winningSearchNumber, isWinningFullView, winningDigitFilter, winningSubOptionFilter, getResultForSlotAndDate, todayStr]);

  const winningTotalCount = displayWinningCategories.reduce(
    (acc, cat) => acc + cat.cards.reduce((cAcc: number, c: any) => cAcc + c.count, 0),
    0
  );
  const winningGrandTotal = displayWinningCategories.reduce(
    (acc, cat) => acc + cat.cards.reduce((cAcc: number, c: any) => cAcc + c.total, 0),
    0
  );

  const reportItems = [
    {
      id: 'SALES',
      title: 'SALES REPORT',
      icon: ClipboardList,
      description: 'View sales breakdown by game slot and date range',
      action: () => {
        resetDatesToCurrent();
        setActiveSection('SALES');
      },
    },
    {
      id: 'WINNING',
      title: 'WINNING REPORT',
      icon: Trophy,
      description: 'View winning tickets and total payout amounts',
      action: () => {
        resetDatesToCurrent();
        setActiveSection('WINNING');
      },
    },
    {
      id: 'OVER_COUNT',
      title: 'COUNT REPORT',
      icon: BarChart3,
      description: 'View total count matrix for games (Super, Box, Pair)',
      action: () => {
        resetDatesToCurrent();
        setActiveSection('OVER_COUNT');
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      },
    },
    {
      id: 'DAILY',
      title: 'DAILY REPORT',
      icon: Calendar,
      description: 'View daily opening balance, total sales, and net summary',
      action: () => {
        resetDatesToCurrent();
        setActiveSection('DAILY');
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      },
    },
  ];

  return (
    <div className="w-full min-h-screen bg-black text-white flex flex-col justify-start overflow-y-auto pb-28 sm:pb-36 antialiased select-none font-sans">
      {/* Header Banner */}
      <HeaderBanner
        title={
          activeSection === 'HUB'
            ? 'Report'
            : activeSection === 'SALES'
            ? 'SALES REPORT'
            : activeSection === 'WINNING'
            ? 'Winning Report'
            : activeSection === 'OVER_COUNT'
            ? 'COUNT REPORT'
            : 'DAILY REPORT'
        }
        showBack={true}
        onBackClick={
          activeSection !== 'HUB'
            ? () => {
                resetDatesToCurrent();
                setActiveSection('HUB');
                window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
              }
            : undefined
        }
      />

      <div className="max-w-md mx-auto w-full px-6 sm:px-8 py-5 space-y-4.5">
        
        {/* ================= 1. MAIN REPORT HUB MENU ================= */}
        {activeSection === 'HUB' && (
          <div className="space-y-3.5 animate-drop-in">
            {reportItems.map((item) => {
              const IconComp = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  className="w-full bg-neutral-950 p-4 sm:p-4.5 rounded-2xl border border-neutral-800 flex items-center justify-between shadow-md [@media(hover:hover)]:hover:border-gold/60 [@media(hover:hover)]:hover:bg-neutral-900/80 active:scale-[0.98] active:border-gold/60 transition-all cursor-pointer group focus:outline-none select-none outline-none [-webkit-tap-highlight-color:transparent]"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 sm:w-11 sm:h-11 bg-gold-metallic text-black rounded-xl border border-black flex items-center justify-center shrink-0 shadow-md [@media(hover:hover)]:group-hover:scale-105 transition-transform">
                      <IconComp className="w-5 h-5 stroke-[2.5]" />
                    </div>

                    <div className="text-left">
                      <span className="text-sm sm:text-base font-black text-gold tracking-wide uppercase block">
                        {item.title}
                      </span>
                    </div>
                  </div>

                  <ChevronRight className="w-5 h-5 text-neutral-500 [@media(hover:hover)]:group-hover:text-gold [@media(hover:hover)]:group-hover:translate-x-1 transition-all shrink-0" />
                </button>
              );
            })}
          </div>
        )}

        {/* ================= 2. SALES REPORT SUB-VIEW ================= */}
        {activeSection === 'SALES' && (
          <div className="space-y-5 animate-drop-in">
            
            {/* Sales Report Input Form Box */}
            <div className="bg-neutral-950 border border-neutral-800 p-5 rounded-2xl shadow-xl space-y-5">
              
              {/* Single-Line FROM DATE & TO DATE Row */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                {/* FROM DATE */}
                <div
                  onClick={() => triggerDatePicker(salesFromRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    From date
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(fromDate)}
                  </span>
                  <input
                    ref={salesFromRef}
                    type="date"
                    value={fromDate}
                    onChange={(e) => e.target.value && setFromDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>

                {/* TO DATE */}
                <div
                  onClick={() => triggerDatePicker(salesToRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    To date
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(toDate)}
                  </span>
                  <input
                    ref={salesToRef}
                    type="date"
                    value={toDate}
                    onChange={(e) => e.target.value && setToDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>
              </div>

              {/* Full View Toggle Switch */}
              <div className="flex items-center justify-between pt-1 pb-1">
                <span className="text-xs sm:text-sm font-black text-neutral-300 tracking-wide">
                  Full View
                </span>
                <button
                  onClick={() => setIsFullView(!isFullView)}
                  className={`w-12 h-6 rounded-full transition-colors p-0.5 relative cursor-pointer ${
                    isFullView ? 'bg-gold-metallic' : 'bg-slate-300'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-black shadow-md transition-transform ${
                      isFullView ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Slot Filter Radio Options (All, 1pm, 3pm, 6pm, 8pm) */}
              <div className="pt-2 border-t border-neutral-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {[
                    { id: 'ALL', label: 'All' },
                    { id: '1 PM', label: '1 PM' },
                    { id: '3 PM', label: '3 PM' },
                    { id: '6 PM', label: '6 PM' },
                    { id: '8 PM', label: '8 PM' },
                  ].map((opt) => {
                    const isChecked = slotFilter === opt.id;
                    return (
                      <label
                        key={opt.id}
                        onClick={() => setSlotFilter(opt.id as any)}
                        className="flex items-center gap-1.5 cursor-pointer group py-1 px-1 rounded-lg transition-all"
                      >
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all ${
                            isChecked
                              ? 'border-gold bg-black'
                              : 'border-neutral-600 bg-black group-hover:border-neutral-400'
                          }`}
                        >
                          {isChecked && <div className="w-2 h-2 rounded-full bg-gold-metallic" />}
                        </div>
                        <span
                          className={`text-xs font-black tracking-wide ${
                            isChecked ? 'text-gold' : 'text-neutral-300'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* FULL VIEW EXTRA OPTIONS (Digit selector, Sub-options, and Number Check Box) */}
              {isFullView && (
                <div className="pt-3 border-t border-neutral-900 space-y-3.5 animate-drop-in">
                  
                  {/* Row 1: Digit Count Selector (*, 1, 2, 3) - Compact Size */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider block">
                      SELECT DIGIT TYPE
                    </span>
                    <div className="flex items-center justify-center gap-2.5">
                      {[
                        { id: 'ALL', label: '★' },
                        { id: '1', label: '1' },
                        { id: '2', label: '2' },
                        { id: '3', label: '3' },
                      ].map((item) => {
                        const isSelected =
                          digitFilter === 'ALL'
                            ? true
                            : digitFilter !== 'NONE' && digitFilter === item.id;
                        return (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() => {
                              if (item.id === 'ALL') {
                                if (digitFilter === 'ALL') {
                                  setDigitFilter('NONE');
                                  setSubOptionFilter('NONE');
                                } else {
                                  setDigitFilter('ALL');
                                  setSubOptionFilter('NONE');
                                }
                              } else {
                                if (digitFilter === item.id) {
                                  setDigitFilter('NONE');
                                  setSubOptionFilter('NONE');
                                } else {
                                  setDigitFilter(item.id as any);
                                  setSubOptionFilter('NONE');
                                }
                              }
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center transition-all cursor-pointer shadow border ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={item.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Row 2: Sub-options on Second Line - Compact Size */}
                  <div className="flex items-center justify-center gap-1.5 pt-0.5 flex-nowrap overflow-x-auto">
                    {digitFilter === '1' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'A', label: 'A' },
                        { id: 'B', label: 'B' },
                        { id: 'C', label: 'C' },
                      ].map((opt) => {
                        const isSelected =
                          subOptionFilter === 'ALL'
                            ? true
                            : subOptionFilter !== 'NONE' && subOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setSubOptionFilter(subOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setSubOptionFilter(subOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black border-neutral-700 text-neutral-300 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {digitFilter === '2' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'AB', label: 'AB' },
                        { id: 'AC', label: 'AC' },
                        { id: 'BC', label: 'BC' },
                      ].map((opt) => {
                        const isSelected =
                          subOptionFilter === 'ALL'
                            ? true
                            : subOptionFilter !== 'NONE' && subOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setSubOptionFilter(subOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setSubOptionFilter(subOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`${
                              opt.id === 'ALL' ? 'w-7 h-7 sm:w-8 sm:h-8 rounded-full' : 'px-2.5 py-1 rounded-full text-[11px]'
                            } font-black flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {digitFilter === '3' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'SUPER', label: 'SUPER' },
                        { id: 'BOX', label: 'BOX' },
                      ].map((opt) => {
                        const isSelected =
                          subOptionFilter === 'ALL'
                            ? true
                            : subOptionFilter !== 'NONE' && subOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setSubOptionFilter(subOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setSubOptionFilter(subOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`${
                              opt.id === 'ALL' ? 'w-7 h-7 sm:w-8 sm:h-8 rounded-full' : 'px-2 py-1 rounded-full text-[10px] uppercase'
                            } font-black flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {(digitFilter === 'ALL' || digitFilter === 'NONE') && (
                      [
                        { id: 'ALL', label: '★' },
                      ].map((opt) => {
                        const isSelected = subOptionFilter === 'ALL';
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => setSubOptionFilter(subOptionFilter === 'ALL' ? 'NONE' : 'ALL')}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white shadow-[0_0_10px_rgba(255,255,255,0.3)] scale-105'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className="text-base sm:text-lg leading-none font-black">★</span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Row 3: Number Search Box (Crisp White Border) */}
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider block">
                      SEARCH BY NUMBER
                    </span>
                    <div className="relative">
                      <input
                        type="text"
                        maxLength={3}
                        value={searchNumber}
                        onChange={(e) => setSearchNumber(e.target.value.replace(/\D/g, ''))}
                        placeholder="Number"
                        className="w-full bg-black border-2 border-white/90 focus:border-gold text-white font-mono font-black text-sm px-4 py-2.5 rounded-xl placeholder:text-neutral-400 outline-none transition-all shadow-inner"
                      />
                      {searchNumber && (
                        <button
                          onClick={() => setSearchNumber('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white text-xs font-bold"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                </div>
              )}

              {/* SHOW REPORT Action Button */}
              <div className="pt-2">
                <button
                  onClick={() => setShowSalesDetails(true)}
                  className="w-full py-3.5 px-4 bg-gold-metallic hover:brightness-110 active:scale-[0.98] text-black font-black text-sm tracking-wider uppercase rounded-xl shadow-lg border border-gold-dark flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <span>SHOW REPORT</span>
                </button>
              </div>

            </div>
          </div>
        )}

        {/* ================= 3. WINNING REPORT SUB-VIEW (matching Image 1) ================= */}
        {activeSection === 'WINNING' && (
          <div className="space-y-5 animate-drop-in">
            
            {/* Winning Report Input Form Box */}
            <div className="bg-neutral-950 border border-neutral-800 p-5 rounded-2xl shadow-xl space-y-5">
              
              {/* Single-Line FROM DATE & TO DATE Row */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                {/* FROM DATE */}
                <div
                  onClick={() => triggerDatePicker(winFromRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    From date
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(winningFromDate)}
                  </span>
                  <input
                    ref={winFromRef}
                    type="date"
                    value={winningFromDate}
                    onChange={(e) => e.target.value && setWinningFromDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>

                {/* TO DATE */}
                <div
                  onClick={() => triggerDatePicker(winToRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    To date
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(winningToDate)}
                  </span>
                  <input
                    ref={winToRef}
                    type="date"
                    value={winningToDate}
                    onChange={(e) => e.target.value && setWinningToDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>
              </div>

              {/* Full View Toggle Switch */}
              <div className="flex items-center justify-between pt-1 pb-1">
                <span className="text-xs sm:text-sm font-black text-neutral-300 tracking-wide">
                  Full View
                </span>
                <button
                  type="button"
                  onClick={() => setIsWinningFullView(!isWinningFullView)}
                  className={`w-12 h-6 rounded-full transition-colors p-0.5 relative cursor-pointer ${
                    isWinningFullView ? 'bg-gold-metallic' : 'bg-slate-300'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-black shadow-md transition-transform ${
                      isWinningFullView ? 'translate-x-6' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Slot Filter Radio Options (All, 1pm, 3pm, 6pm, 8pm) */}
              <div className="pt-2 border-t border-neutral-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {[
                    { id: 'ALL', label: 'All' },
                    { id: '1 PM', label: '1 PM' },
                    { id: '3 PM', label: '3 PM' },
                    { id: '6 PM', label: '6 PM' },
                    { id: '8 PM', label: '8 PM' },
                  ].map((opt) => {
                    const isChecked = winningSlotFilter === opt.id;
                    return (
                      <label
                        key={opt.id}
                        onClick={() => setWinningSlotFilter(opt.id as any)}
                        className="flex items-center gap-1.5 cursor-pointer group py-1 px-1 rounded-lg transition-all"
                      >
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all ${
                            isChecked
                              ? 'border-gold bg-black'
                              : 'border-neutral-600 bg-black group-hover:border-neutral-400'
                          }`}
                        >
                          {isChecked && <div className="w-2 h-2 rounded-full bg-gold-metallic" />}
                        </div>
                        <span
                          className={`text-xs font-black tracking-wide ${
                            isChecked ? 'text-gold' : 'text-neutral-300'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* FULL VIEW EXTRA OPTIONS FOR WINNING REPORT */}
              {isWinningFullView && (
                <div className="pt-3 border-t border-neutral-900 space-y-3.5 animate-drop-in">
                  
                  {/* Row 1: Digit Count Selector (*, 1, 2, 3) - Compact Size */}
                  <div className="space-y-1">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider block">
                      SELECT DIGIT TYPE
                    </span>
                    <div className="flex items-center justify-center gap-2.5">
                      {[
                        { id: 'ALL', label: '★' },
                        { id: '1', label: '1' },
                        { id: '2', label: '2' },
                        { id: '3', label: '3' },
                      ].map((item) => {
                        const isSelected =
                          winningDigitFilter === 'ALL'
                            ? true
                            : winningDigitFilter !== 'NONE' && winningDigitFilter === item.id;
                        return (
                          <button
                            type="button"
                            key={item.id}
                            onClick={() => {
                              if (item.id === 'ALL') {
                                if (winningDigitFilter === 'ALL') {
                                  setWinningDigitFilter('NONE');
                                  setWinningSubOptionFilter('NONE');
                                } else {
                                  setWinningDigitFilter('ALL');
                                  setWinningSubOptionFilter('NONE');
                                }
                              } else {
                                if (winningDigitFilter === item.id) {
                                  setWinningDigitFilter('NONE');
                                  setWinningSubOptionFilter('NONE');
                                } else {
                                  setWinningDigitFilter(item.id as any);
                                  setWinningSubOptionFilter('NONE');
                                }
                              }
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center transition-all cursor-pointer shadow border ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={item.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Row 2: Sub-options on Second Line - Compact Size */}
                  <div className="flex items-center justify-center gap-1.5 pt-0.5 flex-nowrap overflow-x-auto">
                    {winningDigitFilter === '1' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'A', label: 'A' },
                        { id: 'B', label: 'B' },
                        { id: 'C', label: 'C' },
                      ].map((opt) => {
                        const isSelected =
                          winningSubOptionFilter === 'ALL'
                            ? true
                            : winningSubOptionFilter !== 'NONE' && winningSubOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setWinningSubOptionFilter(winningSubOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setWinningSubOptionFilter(winningSubOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black border-neutral-700 text-neutral-300 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {winningDigitFilter === '2' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'AB', label: 'AB' },
                        { id: 'AC', label: 'AC' },
                        { id: 'BC', label: 'BC' },
                      ].map((opt) => {
                        const isSelected =
                          winningSubOptionFilter === 'ALL'
                            ? true
                            : winningSubOptionFilter !== 'NONE' && winningSubOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setWinningSubOptionFilter(winningSubOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setWinningSubOptionFilter(winningSubOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`${
                              opt.id === 'ALL' ? 'w-7 h-7 sm:w-8 sm:h-8 rounded-full' : 'px-2.5 py-1 rounded-full text-[11px]'
                            } font-black flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {winningDigitFilter === '3' && (
                      [
                        { id: 'ALL', label: '★' },
                        { id: 'SUPER', label: 'SUPER' },
                        { id: 'BOX', label: 'BOX' },
                      ].map((opt) => {
                        const isSelected =
                          winningSubOptionFilter === 'ALL'
                            ? true
                            : winningSubOptionFilter !== 'NONE' && winningSubOptionFilter === opt.id;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => {
                              if (opt.id === 'ALL') {
                                setWinningSubOptionFilter(winningSubOptionFilter === 'ALL' ? 'NONE' : 'ALL');
                              } else {
                                setWinningSubOptionFilter(winningSubOptionFilter === opt.id ? 'NONE' : opt.id);
                              }
                            }}
                            className={`${
                              opt.id === 'ALL' ? 'w-7 h-7 sm:w-8 sm:h-8 rounded-full' : 'px-2 py-1 rounded-full text-[10px] uppercase'
                            } font-black flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white scale-105 shadow-[0_0_10px_rgba(255,255,255,0.3)]'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className={opt.label === '★' ? 'text-base sm:text-lg leading-none font-black' : ''}>{opt.label}</span>
                          </button>
                        );
                      })
                    )}

                    {(winningDigitFilter === 'ALL' || winningDigitFilter === 'NONE') && (
                      [
                        { id: 'ALL', label: '★' },
                      ].map((opt) => {
                        const isSelected = winningSubOptionFilter === 'ALL';
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            onClick={() => setWinningSubOptionFilter(winningSubOptionFilter === 'ALL' ? 'NONE' : 'ALL')}
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full font-black text-xs flex items-center justify-center border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-neutral-800 text-white border-2 border-white shadow-[0_0_10px_rgba(255,255,255,0.3)] scale-105'
                                : 'bg-black text-neutral-300 border-neutral-700 hover:border-neutral-500'
                            }`}
                          >
                            <span className="text-base sm:text-lg leading-none font-black">★</span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Row 3: Number Search Box (Crisp White Border) */}
                  <div className="space-y-1 pt-1">
                    <span className="text-[10px] font-black text-neutral-400 uppercase tracking-wider block">
                      SEARCH BY NUMBER
                    </span>
                    <div className="relative">
                      <input
                        type="text"
                        maxLength={3}
                        value={winningSearchNumber}
                        onChange={(e) => setWinningSearchNumber(e.target.value.replace(/\D/g, ''))}
                        placeholder="Number"
                        className="w-full bg-black border-2 border-white/90 focus:border-gold text-white font-mono font-black text-sm px-4 py-2.5 rounded-xl placeholder:text-neutral-400 outline-none transition-all shadow-inner"
                      />
                      {winningSearchNumber && (
                        <button
                          type="button"
                          onClick={() => setWinningSearchNumber('')}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white text-xs font-bold"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                </div>
              )}

              {/* SHOW REPORT Action Button */}
              <div className="pt-2">
                <button
                  onClick={() => setShowWinningDetails(true)}
                  className="w-full py-3.5 px-4 bg-gold-metallic hover:brightness-110 active:scale-[0.98] text-black font-black text-sm tracking-wider uppercase rounded-xl shadow-lg border border-gold-dark flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <span>SHOW REPORT</span>
                </button>
              </div>

            </div>

          </div>
        )}

        {/* ================= 4. DAILY REPORT SUB-VIEW (matching Image 1) ================= */}
        {activeSection === 'DAILY' && (
          <div className="space-y-5 animate-drop-in">
            <div className="bg-neutral-950 border border-neutral-800 p-5 rounded-2xl shadow-xl space-y-5 font-sans">
              {/* Single-Line FROM DATE & TO DATE Row */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                {/* FROM DATE */}
                <div
                  onClick={() => triggerDatePicker(dailyFromRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    FROM DATE
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(dailyFromDate)}
                  </span>
                  <input
                    ref={dailyFromRef}
                    type="date"
                    value={dailyFromDate}
                    onChange={(e) => e.target.value && setDailyFromDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>

                {/* TO DATE */}
                <div
                  onClick={() => triggerDatePicker(dailyToRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    TO DATE
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(dailyToDate)}
                  </span>
                  <input
                    ref={dailyToRef}
                    type="date"
                    value={dailyToDate}
                    onChange={(e) => e.target.value && setDailyToDate(e.target.value)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>
              </div>

              {/* Day Detail & Game Detail Checkbox Options (Mutually Exclusive) */}
              <div className="pt-2 border-t border-neutral-900 flex items-center justify-start gap-8">
                {/* Day Detail Checkbox */}
                <label
                  onClick={() => {
                    setIsDayDetail(true);
                    setIsGameDetail(false);
                    setActiveDailyOverlayTab('DAY');
                  }}
                  className="flex items-center gap-2.5 cursor-pointer group select-none"
                >
                  <div
                    className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${
                      isDayDetail
                        ? 'border-gold bg-gold text-black shadow-[0_0_10px_rgba(212,175,55,0.4)]'
                        : 'border-neutral-600 bg-black group-hover:border-neutral-400'
                    }`}
                  >
                    {isDayDetail && (
                      <svg className="w-3.5 h-3.5 fill-current stroke-current stroke-2" viewBox="0 0 24 24">
                        <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <span className={`text-xs sm:text-sm font-black tracking-wide ${isDayDetail ? 'text-gold' : 'text-neutral-300'}`}>
                    Day Detail
                  </span>
                </label>

                {/* Game Detail Checkbox */}
                <label
                  onClick={() => {
                    setIsGameDetail(true);
                    setIsDayDetail(false);
                    setActiveDailyOverlayTab('GAME');
                  }}
                  className="flex items-center gap-2.5 cursor-pointer group select-none"
                >
                  <div
                    className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all ${
                      isGameDetail
                        ? 'border-gold bg-gold text-black shadow-[0_0_10px_rgba(212,175,55,0.4)]'
                        : 'border-neutral-600 bg-black group-hover:border-neutral-400'
                    }`}
                  >
                    {isGameDetail && (
                      <svg className="w-3.5 h-3.5 fill-current stroke-current stroke-2" viewBox="0 0 24 24">
                        <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <span className={`text-xs sm:text-sm font-black tracking-wide ${isGameDetail ? 'text-gold' : 'text-neutral-300'}`}>
                    Game Detail
                  </span>
                </label>
              </div>

              {/* Slot Filter Radio Options (All, 1 PM, 3 PM, 6 PM, 8 PM) */}
              <div className="pt-2 border-t border-neutral-900 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {[
                    { id: 'ALL', label: 'All' },
                    { id: '1 PM', label: '1 PM' },
                    { id: '3 PM', label: '3 PM' },
                    { id: '6 PM', label: '6 PM' },
                    { id: '8 PM', label: '8 PM' },
                  ].map((opt) => {
                    const isChecked = dailySlotFilter === opt.id;
                    return (
                      <label
                        key={opt.id}
                        onClick={() => setDailySlotFilter(opt.id as any)}
                        className="flex items-center gap-1.5 cursor-pointer group py-1 px-1 rounded-lg transition-all"
                      >
                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center transition-all ${
                            isChecked
                              ? 'border-gold bg-black'
                              : 'border-neutral-600 bg-black group-hover:border-neutral-400'
                          }`}
                        >
                          {isChecked && <div className="w-2 h-2 rounded-full bg-gold-metallic" />}
                        </div>
                        <span
                          className={`text-xs font-black tracking-wide ${
                            isChecked ? 'text-gold' : 'text-neutral-300'
                          }`}
                        >
                          {opt.label}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* SHOW REPORT Action Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!isDayDetail && !isGameDetail) {
                      setIsDayDetail(true);
                      setActiveDailyOverlayTab('DAY');
                    } else if (isGameDetail && !isDayDetail) {
                      setActiveDailyOverlayTab('GAME');
                    } else {
                      setActiveDailyOverlayTab('DAY');
                    }
                    setShowDailyReportOverlay(true);
                  }}
                  className="w-full py-3.5 px-4 bg-gold-metallic hover:brightness-110 active:scale-[0.98] text-black font-black text-sm tracking-wider uppercase rounded-xl shadow-lg border border-gold-dark flex items-center justify-center gap-2 transition-all cursor-pointer"
                >
                  <span>SHOW REPORT</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================= DEDICATED FULL-SCREEN OVERLAY PAGE FOR SALES REPORT OUTPUT ================= */}
      {showSalesDetails && (
        <div className="fixed inset-0 bg-black text-white z-50 flex flex-col justify-start overflow-y-auto animate-drop-in font-sans">
          
          {/* Header Banner matching App Theme */}
          <HeaderBanner
            title="SALES REPORT"
            showBack={true}
            onBackClick={() => {
              setShowSalesDetails(false);
            }}
            onHomeClick={() => {
              resetDatesToCurrent();
              setShowSalesDetails(false);
              setCurrentView('GAME_DASHBOARD');
            }}
          />

          <div className="max-w-md mx-auto w-full px-4 sm:px-6 py-6 space-y-4">
            
            {/* Gold Sub-header Metric Banner matching App Theme with bold text, larger size, and rounded-2xl border */}
            <div className="bg-gold-metallic p-4 rounded-2xl text-black shadow-xl border-2 border-gold-dark space-y-2.5 font-mono">
              <div className="flex items-center justify-between font-black text-base sm:text-lg uppercase tracking-wider">
                <span>SALES REPORT &nbsp;( {slotFilter === 'ALL' ? 'ALL' : slotFilter} )</span>
              </div>
              <div className="flex items-center justify-between text-sm sm:text-base font-black pt-2 border-t border-black/30">
                <span>Total Count: {totalDetailCount}</span>
                <span>Grand Total: {grandDetailTotal}</span>
              </div>
            </div>

            {/* Number Search Indicator */}
            {searchNumber.trim() && (
              <div className="bg-neutral-900 border border-gold/60 p-3 rounded-xl flex items-center justify-between text-xs font-mono shadow-md">
                <span className="text-neutral-300">
                  SEARCHING NUMBER: <strong className="text-gold font-bold text-sm">"{searchNumber}"</strong>
                </span>
                <span className="text-emerald-400 font-extrabold">
                  {displayTickets.length} Bill(s) Matched
                </span>
              </div>
            )}

            {/* 1. WHEN FULL VIEW IS NOT ENABLED (Default White Border, Gold Border when Clicked) */}
            {!isFullView && (
              <div className="space-y-3">
                {displayTickets.length === 0 ? (
                  <div className="bg-neutral-950 p-6 rounded-2xl border-2 border-white/90 text-center font-mono text-xs font-bold text-neutral-400">
                    No bills found
                  </div>
                ) : (
                  displayTickets.map((tkt) => {
                    const isSelected = selectedSingleTicket?.id === tkt.id;
                    return (
                      <div
                        key={tkt.id}
                        onClick={() => setSelectedSingleTicket(tkt)}
                        className={`bg-neutral-950 text-white rounded-2xl p-4 shadow-xl border-2 transition-all cursor-pointer active:scale-[0.99] space-y-2 font-mono ${
                          isSelected
                            ? 'border-gold shadow-[0_0_15px_rgba(212,175,55,0.5)]'
                            : 'border-white/90 hover:border-gold'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-black text-gold text-sm">BILL ID: <strong className="text-white font-mono">{tkt.id}</strong></span>
                          <span className="text-gold text-sm font-black font-mono">TOTAL: <strong className="text-amber-400 font-mono text-base">{tkt.filteredTotalAmount}</strong></span>
                        </div>

                        <div className="text-xs font-bold text-neutral-300 flex items-center justify-between">
                          <span>COUNT: <strong className="text-white font-mono text-sm">{tkt.filteredTotalCount}</strong></span>
                          <span className="text-neutral-400 font-mono text-xs">{formatPlacedAtDate((tkt as any).placedAt || (tkt as any).createdAt || (tkt as any).timestamp || (tkt as any).date)}</span>
                        </div>

                        <div className="text-[11px] text-neutral-400 font-semibold pt-1 border-t border-neutral-850 flex items-center justify-between font-mono">
                          <span>CUSTOMER: <strong className="text-neutral-200 font-bold">{formatCustomerName((tkt as any).customerName)}</strong></span>
                          <span>SLOT: <strong className="text-white font-bold">{((tkt.gameSlot || (tkt as any).slot || '') as string).replace(/\s*Game$/i, '')}</strong></span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* 2. WHEN FULL VIEW IS ENABLED (Default White Border, Gold Border when Clicked) */}
            {isFullView && (
              <div className="space-y-3">
                {/* Table Header Row */}
                <div className="bg-neutral-900 text-gold font-black text-xs px-4 py-2.5 rounded-xl flex items-center justify-between shadow-md border border-neutral-800">
                  <div className="flex items-center gap-7 font-mono">
                    <span>GAME</span>
                    <span>NUM</span>
                    <span>CNT</span>
                  </div>
                  <span className="font-mono">T.AMT</span>
                </div>

                {displayTickets.length === 0 ? (
                  <div className="bg-neutral-950 p-6 rounded-2xl border-2 border-white/90 text-center font-mono text-xs font-bold text-neutral-400">
                    No bills found
                  </div>
                ) : (
                  displayTickets.map((tkt) => {
                    const isSelected = selectedSingleTicket?.id === tkt.id;
                    return (
                      <div
                        key={tkt.id}
                        onClick={() => setSelectedSingleTicket(tkt)}
                        className={`bg-neutral-950 rounded-2xl overflow-hidden shadow-xl border-2 transition-all cursor-pointer group active:scale-[0.99] ${
                          isSelected
                            ? 'border-gold shadow-[0_0_15px_rgba(212,175,55,0.5)]'
                            : 'border-white/90 hover:border-gold'
                        }`}
                      >
                        {/* Card Top Header */}
                        <div className="bg-[#1e1e1e] p-3 text-xs border-b border-neutral-800 space-y-1">
                          <div className="flex items-center justify-between font-mono">
                            <span className="font-black text-white text-sm">BILL ID: <strong className="text-gold font-bold">{tkt.id}</strong></span>
                            <span className="font-black text-white">TOTAL: <strong className="text-gold text-sm font-mono">{tkt.filteredTotalAmount}</strong></span>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-neutral-400 font-mono">
                            <span>COUNT: <strong className="text-white font-bold">{tkt.filteredTotalCount}</strong></span>
                            <span>{formatPlacedAtDate((tkt as any).placedAt || (tkt as any).createdAt || (tkt as any).timestamp || (tkt as any).date)}</span>
                          </div>
                          <div className="text-[11px] text-neutral-400 font-mono flex items-center justify-between pt-0.5">
                            <span>CUSTOMER: <strong className="text-neutral-200">{formatCustomerName((tkt as any).customerName)}</strong></span>
                            <span>SLOT: <strong className="text-white font-bold">{((tkt.gameSlot || (tkt as any).slot || '') as string).replace(/\s*Game$/i, '')}</strong></span>
                          </div>
                        </div>

                        {/* Card Items Table */}
                        <div className="bg-white text-black font-extrabold text-xs divide-y divide-neutral-200">
                          {tkt.displayItems.map((item: any, idx: number) => {
                            const isMatch = searchNumber.trim() && item.number.includes(searchNumber.trim());
                            return (
                              <div
                                key={idx}
                                className={`flex items-center justify-between px-4 py-2.5 transition-colors ${
                                  isMatch
                                    ? 'bg-amber-200 text-black border-l-4 border-amber-600 font-black'
                                    : idx % 2 === 1
                                    ? 'bg-fuchsia-50/80'
                                    : 'bg-white'
                                }`}
                              >
                                <div className="flex items-center gap-7 font-mono">
                                  <span className="font-black uppercase w-12 text-neutral-900">{getDisplayGame(item)}</span>
                                  <span className={`font-black tracking-wider w-10 ${isMatch ? 'text-amber-950 underline font-extrabold scale-105' : 'text-neutral-900'}`}>{getDisplayNumber(item)}</span>
                                  <span className="font-black text-neutral-800">{item.count}</span>
                                </div>
                                <span className="font-black text-neutral-900 font-mono">{item.totalAmount}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

          </div>
        </div>
      )}

      {/* ================= DEDICATED FULL-SCREEN OVERLAY PAGE FOR WINNING REPORT OUTPUT (matching Image 2) ================= */}
      {showWinningDetails && (
        <div className="fixed inset-0 bg-black text-white z-50 flex flex-col justify-start overflow-y-auto animate-drop-in font-sans">
          
          {/* Header Banner matching App Theme */}
          <HeaderBanner
            title="WINNING REPORT"
            showBack={true}
            onBackClick={() => {
              setShowWinningDetails(false);
            }}
            onHomeClick={() => {
              resetDatesToCurrent();
              setShowWinningDetails(false);
              setCurrentView('GAME_DASHBOARD');
            }}
            rightElement={
              <button
                type="button"
                onClick={handleShareWinningReportToWhatsApp}
                className="px-3 sm:px-3.5 py-1.5 bg-[#075e54] hover:bg-[#128c7e] active:scale-90 text-white font-black text-xs sm:text-sm rounded-xl shadow-md flex items-center gap-1.5 transition-all cursor-pointer border border-[#25d366]/40"
                title="Share to WhatsApp"
              >
                <svg className="w-4 h-4 fill-white shrink-0" viewBox="0 0 24 24">
                  <path d="M12.012 2c-5.506 0-9.989 4.478-9.99 9.984a9.93 9.93 0 0 0 1.371 5.034l-1.458 5.328 5.461-1.431a9.92 9.92 0 0 0 4.614 1.155h.004c5.505 0 9.988-4.478 9.99-9.984 0-2.668-1.039-5.176-2.927-7.062a9.92 9.92 0 0 0-7.065-2.924zm5.72 12.721c-.25.705-1.246 1.346-1.74 1.399-.445.048-1.025.074-1.656-.128-.386-.123-.882-.284-1.528-.563-2.696-1.164-4.448-3.902-4.584-4.084-.135-.182-1.107-1.474-1.107-2.81 0-1.336.7-1.993.951-2.259.251-.266.548-.333.73-.333.183 0 .365.002.525.01.171.008.401-.065.626.476.233.56.79 1.93.858 2.07.069.14.115.305.023.488-.092.183-.138.297-.274.457-.137.16-.288.358-.411.48-.137.137-.28.286-.12.56.16.274.71 1.171 1.524 1.895 1.047.93 1.931 1.22 2.205 1.357.274.137.434.114.594-.069.16-.183.685-.798.868-1.072.183-.274.365-.228.616-.137.251.091 1.598.753 1.872.89.274.137.457.205.525.32.069.114.069.662-.181 1.367z" />
                </svg>
                <span>Share</span>
              </button>
            }
          />

          <div className="max-w-md mx-auto w-full px-4 sm:px-6 py-6 space-y-4">
            
            {/* Gold Sub-header Metric Banner matching Image 2 */}
            <div className="bg-gold-metallic p-4 rounded-xl text-black shadow-lg border border-gold-dark space-y-2.5 font-mono">
              <div className="flex items-center justify-between font-black text-lg sm:text-xl uppercase tracking-wider">
                <span>WINNING REPORT &nbsp;( {winningSlotFilter === 'ALL' ? 'ALL' : winningSlotFilter} )</span>
              </div>
              <div className="flex items-center justify-between text-base sm:text-lg font-black pt-2 border-t border-black/30">
                <span>Total Count: {winningTotalCount}</span>
                <span>Total: {winningGrandTotal}</span>
              </div>
            </div>

            {/* Number Search Indicator */}
            {winningSearchNumber.trim() && (
              <div className="bg-neutral-900 border border-gold/60 p-3 rounded-xl flex items-center justify-between text-xs font-mono shadow-md">
                <span className="text-neutral-300">
                  SEARCHING NUMBER: <strong className="text-gold font-bold text-sm">"{winningSearchNumber}"</strong>
                </span>
                <span className="text-emerald-400 font-extrabold">
                  {displayWinningCategories.length} Category(s) Matched
                </span>
              </div>
            )}


            {/* Grouped Category Winning Breakdown (matching Image 2 with Color Boxes) */}
            {displayWinningCategories.length === 0 ? (
              <div className="bg-neutral-950 p-6 rounded-2xl border-2 border-white/90 text-center font-mono text-xs font-bold text-neutral-400">
                No winnings found
              </div>
            ) : (
              displayWinningCategories.map((group) => (
                <div key={group.category} className="space-y-3">
                  
                  {/* Category Dark Section Header Bar (Glowing dark gold pill banner matching reference) */}
                  <div className={`${getCategoryHeaderTheme(group.category)} text-base sm:text-lg font-black tracking-widest uppercase py-2.5 sm:py-3 px-4 rounded-2xl text-center font-mono transition-all`}>
                    {group.category}
                  </div>

                  {/* Category Cards List (Color-styled boxes for each winner tier) */}
                  <div className="space-y-3">
                    {group.cards.map((card: any) => {
                      const isSelected = selectedWinningCardId === card.id;
                      const theme = getWinnerCardTheme(card.prize);
                      return (
                        <div
                          key={card.id}
                          onClick={() => setSelectedWinningCardId(isSelected ? null : card.id)}
                          className={`${theme.cardBg} rounded-2xl overflow-hidden shadow-xl border-2 transition-all cursor-pointer font-mono active:scale-[0.99] ${
                            isSelected
                              ? 'border-gold shadow-[0_0_20px_rgba(212,175,55,0.6)] scale-[1.01]'
                              : `${theme.cardBorder} hover:scale-[1.005]`
                          }`}
                        >
                          {/* Card Prize Header Bar with vivid glowing colors */}
                          <div className="bg-gradient-to-r from-neutral-950 via-neutral-900 to-neutral-950 px-4 py-2.5 font-mono flex items-center justify-between border-b border-gold/30 shadow-inner">
                            <span className="bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black text-xs px-3 py-1 rounded-lg shadow-[0_0_12px_rgba(16,185,129,0.5)] border border-emerald-300/60 uppercase tracking-widest flex items-center gap-1.5">
                              🏆 {getPrizePositionDisplay(card, group.category)}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(e) => handleCopyPrizeTemplate(card, group.category, e)}
                                className={`px-2 py-1 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all cursor-pointer inline-flex items-center gap-1 border active:scale-95 ${
                                  copiedPrizeCardId === card.id
                                    ? 'bg-emerald-950/90 text-emerald-300 border-emerald-400/70 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                                    : 'bg-neutral-900 hover:bg-neutral-800 text-neutral-300 hover:text-gold border-neutral-700 hover:border-gold/50'
                                }`}
                                title="Copy prize details"
                              >
                                {copiedPrizeCardId === card.id ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-400" />
                                    <span>Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                              <span className="text-amber-300 font-black text-base font-mono tracking-widest bg-black px-2.5 py-0.5 rounded-lg border border-amber-400/50 shadow-[0_0_10px_rgba(251,191,36,0.35)]">
                                {card.number}
                              </span>
                            </div>
                          </div>

                          {/* Agency & Customer Info Bar */}
                          <div className="bg-black/75 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 text-xs font-mono">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-neutral-400 font-bold uppercase tracking-wider">AGENCY:</span>
                              <span className="text-amber-400 font-extrabold text-xs tracking-wide">{card.agencyName || card.userName || currentUser?.name || currentUser?.agencyName || 'Agency'}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-neutral-400 font-bold uppercase tracking-wider">CUSTOMER:</span>
                              <span className="text-white font-extrabold text-xs">{formatCustomerName(card.customerName)}</span>
                            </div>
                          </div>

                          {/* Bill ID & Slot Info Bar */}
                          <div className="bg-neutral-950/90 px-4 py-1.5 flex flex-wrap items-center justify-between text-[11px] font-mono border-t border-neutral-900 text-neutral-400 gap-1">
                            <div className="flex items-center gap-1.5">
                              <span>Bill: <strong className="text-neutral-300 font-bold">{card.ticketId}</strong></span>
                              <button
                                type="button"
                                onClick={(e) => handleCopyWinningCard(card.ticketId, card.id, e)}
                                className="p-1 rounded bg-neutral-800 hover:bg-neutral-700 active:scale-90 text-neutral-300 hover:text-gold transition-all cursor-pointer inline-flex items-center justify-center border border-neutral-700 hover:border-gold/50"
                                title="Copy Bill ID"
                              >
                                {copiedWinningCardId === card.id ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                            <span>Slot: <strong className="text-gold font-bold">{(card.slot || '').replace(/\s*Game$/i, '')}</strong></span>
                          </div>

                          {/* Card Bottom Row with distinct text colors */}
                          <div className="bg-black/95 px-4 py-3 flex items-center justify-between font-mono text-xs border-t border-white/5">
                            <span className="text-neutral-300">
                              COUNT: <strong className="text-white font-black text-sm ml-1 font-mono">{card.count}</strong>
                            </span>
                            <span className="text-gold font-bold">
                              TOTAL: <strong className={`font-black text-base ml-1 font-mono ${theme.totalText}`}>₹{card.total}</strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                </div>
              ))
            )}

          </div>
        </div>
      )}

      {/* ================= BILL DETAILS SINGLE VIEW (Clean view without delete button) ================= */}
      {selectedSingleTicket && !deleteSingleTicketTarget && (
        <div className="fixed inset-0 bg-black text-white z-50 flex flex-col justify-start overflow-y-auto animate-drop-in font-sans">
          
          {/* Header Banner matching App Theme */}
          <HeaderBanner
            title="BILL DETAILS"
            showBack={true}
            onBackClick={() => setSelectedSingleTicket(null)}
            onHomeClick={() => {
              setSelectedSingleTicket(null);
              setCurrentView('GAME_DASHBOARD');
            }}
            rightElement={
              <button
                type="button"
                disabled={isSharingBill}
                onClick={handleShareBillToWhatsApp}
                className="px-3 sm:px-3.5 py-1.5 bg-[#075e54] hover:bg-[#128c7e] active:scale-90 text-white font-black text-xs sm:text-sm rounded-xl shadow-md flex items-center gap-1.5 transition-all cursor-pointer border border-[#25d366]/40 disabled:opacity-70 disabled:cursor-wait"
                title="Share to WhatsApp"
              >
                <svg className="w-4 h-4 fill-white shrink-0" viewBox="0 0 24 24">
                  <path d="M12.012 2c-5.506 0-9.989 4.478-9.99 9.984a9.93 9.93 0 0 0 1.371 5.034l-1.458 5.328 5.461-1.431a9.92 9.92 0 0 0 4.614 1.155h.004c5.505 0 9.988-4.478 9.99-9.984 0-2.668-1.039-5.176-2.927-7.062a9.92 9.92 0 0 0-7.065-2.924zm5.72 12.721c-.25.705-1.246 1.346-1.74 1.399-.445.048-1.025.074-1.656-.128-.386-.123-.882-.284-1.528-.563-2.696-1.164-4.448-3.902-4.584-4.084-.135-.182-1.107-1.474-1.107-2.81 0-1.336.7-1.993.951-2.259.251-.266.548-.333.73-.333.183 0 .365.002.525.01.171.008.401-.065.626.476.233.56.79 1.93.858 2.07.069.14.115.305.023.488-.092.183-.138.297-.274.457-.137.16-.288.358-.411.48-.137.137-.28.286-.12.56.16.274.71 1.171 1.524 1.895 1.047.93 1.931 1.22 2.205 1.357.274.137.434.114.594-.069.16-.183.685-.798.868-1.072.183-.274.365-.228.616-.137.251.091 1.598.753 1.872.89.274.137.457.205.525.32.069.114.069.662-.181 1.367z" />
                </svg>
                <span>{isSharingBill ? 'Sharing...' : 'Share'}</span>
              </button>
            }
          />

          <div className="max-w-md mx-auto w-full px-4 sm:px-6 py-6 space-y-4">
            
            {/* Bill Card Container (Long-press to go to Delete Bill page) */}
            <div
              id="bill-details-card-container"
              onMouseDown={() => startDetailLongPress(selectedSingleTicket)}
              onMouseUp={cancelDetailLongPress}
              onMouseLeave={cancelDetailLongPress}
              onTouchStart={() => startDetailLongPress(selectedSingleTicket)}
              onTouchEnd={cancelDetailLongPress}
              className="bg-neutral-950 border border-gold/40 rounded-2xl overflow-hidden shadow-2xl space-y-0 cursor-pointer"
            >
              
              {/* Bill ID Header Bar */}
              <div className="bg-neutral-900 border-b border-neutral-800 p-3.5 flex items-center justify-between font-mono gap-2">
                <div className="shrink-0 min-w-0">
                  <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">BILL ID</span>
                  <div className="flex items-center gap-2">
                    <span className="text-gold font-black text-base">{selectedSingleTicket.id}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCopyDetailBillId(selectedSingleTicket.id);
                      }}
                      className={`p-1 rounded-md border transition-all cursor-pointer flex items-center justify-center active:scale-90 ${
                        copiedDetailBillId === String(selectedSingleTicket.id)
                          ? 'bg-emerald-950 border-emerald-500 text-emerald-400'
                          : 'bg-neutral-800 hover:bg-neutral-700 border-neutral-700 text-gold hover:text-white'
                      }`}
                      title="Copy Bill ID"
                    >
                      {copiedDetailBillId === String(selectedSingleTicket.id) ? (
                        <Check className="w-3 h-3 stroke-[3] text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="text-right shrink-0 whitespace-nowrap">
                  <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">DATE &amp; TIME</span>
                  <span className="text-white font-extrabold text-xs whitespace-nowrap font-mono">{formatPlacedAtDate(selectedSingleTicket.placedAt)}</span>
                </div>
              </div>

              {/* Agency, Customer & Slot Info Bar */}
              <div className="bg-white px-3 sm:px-4 py-2 border-b border-neutral-200 grid grid-cols-3 gap-2 text-xs font-mono text-neutral-800 items-center">
                <div className="text-left">Agency: <strong className="text-black font-bold ml-1">{(selectedSingleTicket as any).agencyName || (selectedSingleTicket as any).userName || currentUser?.name || currentUser?.agencyName || 'Agency'}</strong></div>
                <div className="text-center">{formatCustomerName((selectedSingleTicket as any).customerName) ? <>Customer: <strong className="text-black font-bold ml-1">{formatCustomerName((selectedSingleTicket as any).customerName)}</strong></> : null}</div>
                <div className="text-right">Slot: <strong className="text-black font-bold ml-1">{(selectedSingleTicket.gameSlot || '').replace(/\s*Game$/i, '')}</strong></div>
              </div>

              {/* Table Column Headers Bar */}
              <div className="bg-pink-100 text-neutral-900 font-mono text-xs font-black px-3 sm:px-4 py-1.5 grid grid-cols-4 items-center text-center border-b border-neutral-200 uppercase tracking-wider">
                <span className="text-left">GAME</span>
                <span>NUM</span>
                <span>COUNT</span>
                <span className="text-right">AMOUNT</span>
              </div>

              {/* Table Rows in White Theme */}
              <div className="divide-y divide-neutral-200 font-mono text-xs font-bold bg-white text-black">
                {selectedSingleTicket.items.map((item: any, idx: number) => (
                  <div
                    key={idx}
                    className="grid grid-cols-4 px-3 sm:px-4 py-1.5 bg-white text-center items-center font-mono hover:bg-neutral-50 transition-colors"
                  >
                    <span className="text-left uppercase text-black font-black">{getDisplayGame(item)}</span>
                    <span className="text-black font-black tracking-wider text-xs sm:text-sm">{getDisplayNumber(item)}</span>
                    <span className="text-black font-black text-xs sm:text-sm">{item.count}</span>
                    <span className="text-right text-black font-mono font-bold">₹{item.totalAmount}</span>
                  </div>
                ))}
              </div>

              {/* Bill Total Footer Bar (Clean Layout without DELETE button) */}
              <div className="bg-neutral-900 border-t border-neutral-800 px-3 sm:px-4 py-2.5 flex items-center justify-between font-mono gap-2">
                <span className="text-xs text-white uppercase font-black tracking-wider whitespace-nowrap shrink-0">TOTAL AMOUNT</span>
                <span className="text-white font-black text-base sm:text-lg whitespace-nowrap shrink-0">₹{selectedSingleTicket.totalAmount}</span>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* Off-screen Bill Receipt Container for fixed 396px high-quality capture across all phones */}
      {selectedSingleTicket && (
        <div
          style={{
            position: 'fixed',
            left: '0',
            top: '0',
            width: '396px',
            zIndex: -50,
            pointerEvents: 'none',
          }}
          aria-hidden="true"
        >
          <div
            id="bill-details-share-container"
            style={{ width: '396px', position: 'relative', left: '0', top: '0', margin: '0' }}
            className="bg-neutral-950 border border-gold/40 rounded-2xl overflow-hidden shadow-2xl space-y-0 text-white font-sans"
          >
            {/* Bill ID Header Bar */}
            <div className="bg-neutral-900 border-b border-neutral-800 p-3.5 flex items-center justify-between font-mono gap-2">
              <div className="shrink-0 min-w-0">
                <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">BILL ID</span>
                <div className="flex items-center gap-2">
                  <span className="text-gold font-black text-base">{selectedSingleTicket.id}</span>
                </div>
              </div>

              <div className="text-right shrink-0 whitespace-nowrap">
                <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">DATE &amp; TIME</span>
                <span className="text-white font-extrabold text-xs whitespace-nowrap font-mono">{formatPlacedAtDate(selectedSingleTicket.placedAt)}</span>
              </div>
            </div>

            {/* Agency, Customer & Slot Info Bar */}
            <div className="bg-white px-3 sm:px-4 py-2 border-b border-neutral-200 grid grid-cols-3 gap-2 text-xs font-mono text-neutral-800 items-center">
              <div className="text-left">Agency: <strong className="text-black font-bold ml-1">{(selectedSingleTicket as any).agencyName || (selectedSingleTicket as any).userName || currentUser?.name || currentUser?.agencyName || 'Agency'}</strong></div>
              <div className="text-center">{formatCustomerName((selectedSingleTicket as any).customerName) ? <>Customer: <strong className="text-black font-bold ml-1">{formatCustomerName((selectedSingleTicket as any).customerName)}</strong></> : null}</div>
              <div className="text-right">Slot: <strong className="text-black font-bold ml-1">{(selectedSingleTicket.gameSlot || '').replace(/\s*Game$/i, '')}</strong></div>
            </div>

            {/* Table Column Headers Bar */}
            <div className="bg-pink-100 text-neutral-900 font-mono text-xs font-black px-3 sm:px-4 py-1.5 grid grid-cols-4 items-center text-center border-b border-neutral-200 uppercase tracking-wider">
              <span className="text-left">GAME</span>
              <span>NUM</span>
              <span>COUNT</span>
              <span className="text-right">AMOUNT</span>
            </div>

            {/* Table Rows in White Theme */}
            <div className="divide-y divide-neutral-200 font-mono text-xs font-bold bg-white text-black">
              {selectedSingleTicket.items.map((item: any, idx: number) => (
                <div
                  key={idx}
                  className="grid grid-cols-4 px-3 sm:px-4 py-1.5 bg-white text-center items-center font-mono hover:bg-neutral-50 transition-colors"
                >
                  <span className="text-left uppercase text-black font-black">{getDisplayGame(item)}</span>
                  <span className="text-black font-black tracking-wider text-xs sm:text-sm">{getDisplayNumber(item)}</span>
                  <span className="text-black font-black text-xs sm:text-sm">{item.count}</span>
                  <span className="text-right text-black font-mono font-bold">₹{item.totalAmount}</span>
                </div>
              ))}
            </div>

            {/* Bill Total Footer Bar */}
            <div className="bg-neutral-900 border-t border-neutral-800 px-3 sm:px-4 py-2.5 flex items-center justify-between font-mono gap-2">
              <span className="text-xs text-white uppercase font-black tracking-wider whitespace-nowrap shrink-0">TOTAL AMOUNT</span>
              <span className="text-white font-black text-base sm:text-lg whitespace-nowrap shrink-0">₹{selectedSingleTicket.totalAmount}</span>
            </div>
          </div>
        </div>
      )}

      {/* ================= DELETE BILL PAGE (Navigated to when long-pressed from Bill Details) ================= */}
      {deleteSingleTicketTarget && (
        <div className="fixed inset-0 bg-black text-white z-50 flex flex-col justify-start overflow-y-auto animate-drop-in font-sans">
          
          {/* Header Banner matching App Theme */}
          <HeaderBanner
            title="DELETE BILL"
            showBack={true}
            onBackClick={() => setDeleteSingleTicketTarget(null)}
            onHomeClick={() => {
              setDeleteSingleTicketTarget(null);
              setSelectedSingleTicket(null);
              setCurrentView('GAME_DASHBOARD');
            }}
          />

          <div className="max-w-md mx-auto w-full px-4 sm:px-6 py-6 space-y-4">
            
            {/* Bill Card Container with DELETE option */}
            <div className="bg-neutral-950 border-2 border-rose-600/60 rounded-2xl overflow-hidden shadow-[0_0_30px_rgba(225,29,72,0.2)] space-y-0">
              
              {/* Bill ID Header Bar */}
              <div className="bg-neutral-900 border-b border-neutral-800 p-3 sm:p-3.5 flex items-center justify-between font-mono gap-2">
                <div className="shrink-0 min-w-0">
                  <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">BILL ID</span>
                  <div className="flex items-center gap-2">
                    <span className="text-gold font-black text-base">{deleteSingleTicketTarget.id}</span>
                  </div>
                </div>

                <div className="text-right shrink-0 whitespace-nowrap">
                  <span className="text-[10px] text-neutral-400 uppercase tracking-wider block font-bold">DATE &amp; TIME</span>
                  <span className="text-white font-extrabold text-xs whitespace-nowrap font-mono">{formatPlacedAtDate(deleteSingleTicketTarget.placedAt)}</span>
                </div>
              </div>

              {/* Customer & Slot Info Bar */}
              <div className="bg-white px-3 sm:px-4 py-2 border-b border-neutral-200 flex items-center justify-between text-xs font-mono text-neutral-800">
                <span>Slot <strong className="text-black font-bold">{(deleteSingleTicketTarget.gameSlot || '').replace(/\s*Game$/i, '')}</strong></span>
                <span>Customer <strong className="text-black font-bold">{formatCustomerName((deleteSingleTicketTarget as any).customerName)}</strong></span>
              </div>

              {/* Table Column Headers Bar */}
              <div className="bg-pink-100 text-neutral-900 font-mono text-xs font-black px-3 sm:px-4 py-1.5 flex items-center justify-between border-b border-neutral-200 uppercase">
                <div className="flex items-center gap-8 sm:gap-10">
                  <span className="w-14 sm:w-16">GAME</span>
                  <span className="w-14 sm:w-16">NUM</span>
                  <span>COUNT</span>
                </div>
                <span>AMOUNT</span>
              </div>

              {/* Table Rows in White Theme */}
              <div className="divide-y divide-neutral-200 font-mono text-xs font-bold bg-white text-black">
                {deleteSingleTicketTarget.items.map((item: any, idx: number) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-3 sm:px-4 py-1.5 bg-white"
                  >
                    <div className="flex items-center gap-8 sm:gap-10">
                      <span className="w-14 sm:w-16 uppercase text-black font-black">{getDisplayGame(item)}</span>
                      <span className="w-14 sm:w-16 text-black font-black tracking-wider text-xs sm:text-sm">{getDisplayNumber(item)}</span>
                      <span className="text-black font-black text-xs sm:text-sm">{item.count}</span>
                    </div>
                    <span className="text-black font-mono font-bold">₹{item.totalAmount}</span>
                  </div>
                ))}
              </div>

              {/* Bill Total Footer Bar with DELETE Button */}
              <div className="bg-neutral-900 border-t border-neutral-800 p-3.5 flex items-center justify-between font-mono gap-2">
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-white uppercase font-black whitespace-nowrap">TOTAL AMOUNT</span>
                  <span className="text-white font-black text-base whitespace-nowrap">₹{deleteSingleTicketTarget.totalAmount}</span>
                </div>

                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(deleteSingleTicketTarget.id)}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded-xl text-xs font-black uppercase flex items-center gap-1.5 transition-all cursor-pointer shadow border border-rose-500"
                >
                  <Trash2 className="w-4 h-4 stroke-[2.5]" />
                  <span>DELETE</span>
                </button>
              </div>

            </div>

          </div>
        </div>
      )}

      {/* ================= DEDICATED FULL-SCREEN OVERLAY PAGE FOR DAILY REPORT (matching Image 3 & Image 4) ================= */}
      {showDailyReportOverlay && (
        <div className="fixed inset-0 bg-black text-white z-50 flex flex-col justify-start overflow-y-auto animate-drop-in font-sans">
          {/* Header Banner matching App Theme */}
          <HeaderBanner
            title="DAILY REPORT"
            showBack={true}
            onBackClick={() => {
              setShowDailyReportOverlay(false);
            }}
            onHomeClick={() => {
              resetDatesToCurrent();
              setShowDailyReportOverlay(false);
              setCurrentView('GAME_DASHBOARD');
            }}
          />

          <div className="max-w-md mx-auto w-full px-3 sm:px-4 py-4 space-y-4">
            
            {/* If both Day Detail & Game Detail are selected, show a tab switcher */}
            {isDayDetail && isGameDetail && (
              <div className="flex bg-neutral-900 p-1 rounded-xl border border-neutral-800 text-xs font-black">
                <button
                  onClick={() => setActiveDailyOverlayTab('DAY')}
                  className={`flex-1 py-2 rounded-lg transition-all cursor-pointer ${
                    activeDailyOverlayTab === 'DAY'
                      ? 'bg-gold-metallic text-black shadow font-black'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  Day Detail
                </button>
                <button
                  onClick={() => setActiveDailyOverlayTab('GAME')}
                  className={`flex-1 py-2 rounded-lg transition-all cursor-pointer ${
                    activeDailyOverlayTab === 'GAME'
                      ? 'bg-gold-metallic text-black shadow font-black'
                      : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  Game Detail
                </button>
              </div>
            )}

            {/* Dark Gold Header Metric Card matching App Design */}
            <div className="bg-gradient-to-b from-neutral-900 via-neutral-950 to-black border-2 border-gold/60 rounded-2xl p-4 text-white shadow-[0_0_20px_rgba(212,175,55,0.15)] space-y-2.5 font-mono">
              <div className="font-black text-base sm:text-lg uppercase tracking-wider text-gold flex items-center justify-between">
                <span>DAILY REPORT &nbsp; ( {dailySlotFilter} )</span>
              </div>
              <div className="text-xs sm:text-sm font-bold text-neutral-300 flex items-center gap-3">
                <span className="text-gold font-black">DATE</span>
                <span className="font-mono tracking-wide text-white">
                  {formatDateDisplay(dailyFromDate)} &nbsp;&nbsp; to &nbsp;&nbsp; {formatDateDisplay(dailyToDate)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between text-xs sm:text-sm font-black pt-2 border-t border-neutral-800 gap-y-2">
                <div className="flex items-center gap-4 sm:gap-6">
                  <span>
                    Total:{' '}
                    <strong className={`font-mono text-sm sm:text-base ${currentDailyNetTotal < 0 ? 'text-rose-400' : 'text-yellow-400'}`}>
                      {currentDailyNetTotal}
                    </strong>
                  </span>
                  <span>
                    Sale:{' '}
                    <strong className="font-mono text-white text-sm sm:text-base">
                      {currentDailyTotalSale}
                    </strong>
                  </span>
                </div>
                <div className="flex items-center gap-4 sm:gap-6">
                  <span>
                    Prize:{' '}
                    <strong className="font-mono text-rose-400 text-sm sm:text-base">
                      {currentDailyTotalPrize}
                    </strong>
                  </span>
                  <span>
                    Comm:{' '}
                    <strong className="font-mono text-sm sm:text-base text-rose-400">
                      {currentDailyTotalComm}
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            {/* 1. DAY DETAIL TABLE (Our Signature Dark Gold Theme) */}
            {activeDailyOverlayTab === 'DAY' && (
              <div className="w-full border-2 border-gold/60 rounded-2xl overflow-hidden bg-neutral-950 text-white shadow-[0_0_25px_rgba(212,175,55,0.12)] font-mono">
                {/* Table Header Bar */}
                <div className="grid grid-cols-5 bg-gradient-to-r from-neutral-900 via-[#3a2a07] to-neutral-900 border-b border-gold/40 font-black py-3 px-2 text-center uppercase tracking-wider text-gold text-xs sm:text-sm shadow-inner">
                  <span className="text-center">DATE / NAME</span>
                  <span className="text-center">SALE</span>
                  <span className="text-center">PRIZE</span>
                  <span className="text-center">COMM</span>
                  <span className="text-center">TOTAL</span>
                </div>

                {/* Table Rows dynamically filtered by Date */}
                <div className="divide-y divide-neutral-850 font-mono">
                  {filteredDailyRows.map((row, idx) => {
                    const comm = Math.round(row.sale * userCommissionPercent);
                    const rowTotal = row.sale - row.prize - comm;
                    const customerDisplayName = currentUser?.name || currentUser?.username || 'PLAYER';
                    const isNegative = rowTotal < 0;
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-5 items-center px-2 py-3 text-center even:bg-neutral-900/40 odd:bg-black hover:bg-neutral-850/80 transition-colors"
                      >
                        {/* DATE / NAME Column: Day and customer name */}
                        <div className="flex flex-col items-center justify-center text-[10px] sm:text-xs leading-tight">
                          <span className="font-black tracking-tight text-white text-[10px] sm:text-[11px] font-mono">
                            {row.date}
                          </span>
                          <span className="font-black text-gold text-[9px] sm:text-[10px] uppercase tracking-wider truncate max-w-[80px]">
                            {customerDisplayName}
                          </span>
                        </div>

                        {/* SALE Column (Bold white font) */}
                        <div className="text-xs sm:text-sm font-black text-neutral-100 font-mono flex items-center justify-center">
                          {row.sale}
                        </div>

                        {/* PRIZE Column (Rose / Coral font) */}
                        <div className="text-xs sm:text-sm font-black text-rose-400 font-mono flex items-center justify-center">
                          {row.prize}
                        </div>

                        {/* COMM Column (Red font) */}
                        <div className="text-xs sm:text-sm font-black font-mono flex items-center justify-center text-rose-400">
                          {comm}
                        </div>

                        {/* TOTAL Column (Yellow if positive, Red if negative) */}
                        <div className={`text-xs sm:text-sm font-black font-mono flex items-center justify-center ${isNegative ? 'text-rose-400' : 'text-yellow-400'}`}>
                          {rowTotal}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2. GAME DETAIL TABLE (Our Signature Dark Gold Theme) */}
            {activeDailyOverlayTab === 'GAME' && (
              <div className="w-full border-2 border-gold/60 rounded-2xl overflow-hidden bg-neutral-950 text-white shadow-[0_0_25px_rgba(212,175,55,0.12)] font-mono">
                {/* Table Header Bar */}
                <div className="grid grid-cols-5 bg-gradient-to-r from-neutral-900 via-[#3a2a07] to-neutral-900 border-b border-gold/40 font-black py-3 px-2 text-center uppercase tracking-wider text-gold text-xs sm:text-sm shadow-inner">
                  <span className="text-center">NAME</span>
                  <span className="text-center">SALE</span>
                  <span className="text-center">PRIZE</span>
                  <span className="text-center">COMM</span>
                  <span className="text-center">TOTAL</span>
                </div>

                {/* Table Rows for 1 PM, 3 PM, 6 PM, 8 PM (Filtered by selected slot) */}
                <div className="divide-y divide-neutral-850 font-mono">
                  {filteredGameRows.map((row, idx) => {
                    const rowTotal = row.sale - row.prize - (row.comm || 0);
                    const isNegative = rowTotal < 0;
                    return (
                      <div
                        key={idx}
                        className="grid grid-cols-5 items-center px-2 py-3.5 text-center even:bg-neutral-900/40 odd:bg-black hover:bg-neutral-850/80 transition-colors"
                      >
                        {/* NAME Column: Clean gold slot text */}
                        <div className="text-gold font-black text-xs sm:text-sm flex items-center justify-center uppercase tracking-wider">
                          {row.slotName}
                        </div>

                        {/* SALE Column (Bold white font) */}
                        <div className="text-xs sm:text-sm font-black text-neutral-100 font-mono flex items-center justify-center">
                          {row.sale}
                        </div>

                        {/* PRIZE Column (Rose / Coral font) */}
                        <div className="text-xs sm:text-sm font-black text-rose-400 font-mono flex items-center justify-center">
                          {row.prize}
                        </div>

                        {/* COMM Column (Red font) */}
                        <div className="text-xs sm:text-sm font-black font-mono flex items-center justify-center text-rose-400">
                          {row.comm || 0}
                        </div>

                        {/* TOTAL Column (Yellow if positive, Red if negative) */}
                        <div className={`text-xs sm:text-sm font-black font-mono flex items-center justify-center ${isNegative ? 'text-rose-400' : 'text-yellow-400'}`}>
                          {rowTotal}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

        {/* ================= 4. COUNT REPORT SUB-VIEW ================= */}
        {activeSection === 'OVER_COUNT' && (
          <div className="space-y-4 pt-1 px-3 sm:px-5 animate-drop-in">
            {/* Input Form Box with FROM DATE & TO DATE */}
            <div className="bg-[#0c0c0c] border border-neutral-800 p-4 sm:p-5 rounded-2xl shadow-xl space-y-4 font-sans">
              {/* Single-Line FROM DATE & TO DATE Row */}
              <div className="flex items-center gap-2.5 sm:gap-3">
                {/* FROM DATE */}
                <div
                  onClick={() => triggerDatePicker(countFromRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    FROM DATE
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(overCountDate)}
                  </span>
                  <input
                    ref={countFromRef}
                    type="date"
                    value={overCountDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleOverCountDateChange(e.target.value);
                      }
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>

                {/* TO DATE */}
                <div
                  onClick={() => triggerDatePicker(countToRef)}
                  className="relative flex-1 bg-black border border-neutral-700 [@media(hover:hover)]:hover:border-gold/60 rounded-xl px-3 sm:px-4 py-2 cursor-pointer group transition-all block overflow-hidden shadow-inner h-[44px] flex flex-col justify-center"
                >
                  <span className="text-[9px] sm:text-[10px] font-black text-neutral-400 uppercase tracking-wider block pointer-events-none leading-none">
                    TO DATE
                  </span>
                  <span className="text-white font-black text-xs sm:text-sm tracking-wide block mt-0.5 font-mono pointer-events-none truncate">
                    {formatDateDisplay(overCountToDate)}
                  </span>
                  <input
                    ref={countToRef}
                    type="date"
                    value={overCountToDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        handleOverCountToDateChange(e.target.value);
                      }
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 full-date-input"
                  />
                </div>
              </div>

              {/* Slot Selection Pills (ALL, 1 PM, 3 PM, 6 PM, 8 PM) */}
              <div className="grid grid-cols-5 gap-1.5 sm:gap-2 w-full pt-1">
                {(['ALL', '1 PM', '3 PM', '6 PM', '8 PM'] as const).map((opt) => {
                  const isSelected = overCountSlot === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => handleSelectOverCountSlot(opt)}
                      className={`py-2 px-1 text-[11px] sm:text-xs font-black uppercase text-center rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-gold-metallic text-black border-gold-dark shadow-md scale-[1.02]'
                          : 'bg-black text-white border-neutral-800 hover:border-neutral-700'
                      }`}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>

              {/* SHOW REPORT Banner Button */}
              <div className="w-full pt-1">
                <button
                  type="button"
                  onClick={handleGenerateCountReport}
                  className="w-full py-3 bg-gradient-to-b from-[#edd177] via-[#c89825] to-[#996e19] text-black font-black text-xs sm:text-sm tracking-wider uppercase rounded-xl shadow-xl cursor-pointer hover:brightness-110 active:scale-95 transition-all border border-gold-dark"
                >
                  SHOW REPORT
                </button>
              </div>
            </div>

            {/* Loading Indicator */}
            {isCountReportLoading && (
              <div className="w-full py-8 flex flex-col items-center justify-center gap-2 text-gold animate-pulse font-mono">
                <div className="w-6 h-6 border-2 border-gold border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-300">Generating report...</span>
              </div>
            )}

            {/* Summary Table (Rendered ONLY when SHOW REPORT has generated displayedCountReport) */}
            {!isCountReportLoading && displayedCountReport && (
              <div className="w-full border-2 border-gold/70 rounded-2xl overflow-hidden bg-[#0c0c0c] text-white text-xs sm:text-sm font-bold shadow-[0_0_25px_rgba(184,137,40,0.15)] animate-drop-in font-mono">
                {/* Header Row */}
                <div className="grid grid-cols-4 bg-gradient-to-r from-neutral-900 via-[#3a2a07] to-neutral-900 border-b-2 border-gold/70 font-extrabold py-3 px-2 sm:px-3 text-center uppercase tracking-wider text-gold text-[11px] sm:text-xs shadow-inner">
                  <span className="text-left pl-2">GAME</span>
                  <span>COUNT</span>
                  <span>RATE</span>
                  <span>CASH</span>
                </div>

                {/* Data Rows */}
                <div className="divide-y divide-gold/70">
                  {displayedCountReport.rows.map((row) => (
                    <div key={row.name} className="grid grid-cols-4 py-3 px-2 sm:px-3 items-center text-center font-bold hover:bg-neutral-900/60 transition-colors">
                      <span className="text-left font-black text-white pl-2 tracking-wide text-xs">{row.name}</span>
                      <span className="font-mono text-neutral-200 text-xs sm:text-sm">{row.count > 0 ? row.count : '-'}</span>
                      <span className="font-mono text-neutral-200 text-xs sm:text-sm">{row.count > 0 ? (typeof row.rate === 'number' ? `₹${row.rate}` : row.rate) : '-'}</span>
                      <span className="font-mono text-neutral-200 text-xs sm:text-sm">{row.cash > 0 ? `₹${row.cash.toFixed(0)}` : '-'}</span>
                    </div>
                  ))}
                </div>

                {/* Total Row */}
                <div className="grid grid-cols-4 py-3 px-2 sm:px-3 items-center text-center border-t-2 border-gold/70 bg-black font-black text-xs sm:text-sm">
                  <span className="text-left pl-2 uppercase font-black text-rose-400">TOTAL</span>
                  <span className="font-mono text-gold text-xs sm:text-sm">{displayedCountReport.totalCount > 0 ? displayedCountReport.totalCount : '-'}</span>
                  <span className="font-mono text-neutral-500">-</span>
                  <span className="font-mono text-gold text-xs sm:text-sm">{displayedCountReport.totalCash > 0 ? `₹${displayedCountReport.totalCash.toFixed(0)}` : '-'}</span>
                </div>
              </div>
            )}

          </div>
        )}

      {/* DELETE PERMISSION CONFIRMATION DIALOG MODAL (Top-level centered modal) */}
      {confirmDeleteId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[9999] flex items-center justify-center p-4 animate-drop-in select-none">
          <div className="bg-neutral-950 border-2 border-rose-600 rounded-2xl max-w-xs w-full p-5 shadow-[0_0_40px_rgba(225,29,72,0.4)] space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-rose-950 text-rose-500 border border-rose-800 flex items-center justify-center mx-auto shadow-inner">
              <Trash2 className="w-6 h-6 stroke-[2.5]" />
            </div>
            <div>
              <h4 className="font-black text-white text-base uppercase tracking-wide">DELETE BILL PERMISSION</h4>
              <p className="text-xs text-neutral-400 mt-1 font-mono">
                Are you sure you want to delete Bill ID <strong className="text-gold font-bold">{confirmDeleteId}</strong> completely?
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2 font-mono">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setConfirmDeleteId(null)}
                className="flex-1 py-2.5 bg-neutral-900 text-neutral-300 font-black text-xs rounded-xl border border-neutral-700 hover:text-white cursor-pointer transition-colors"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={async () => {
                  if (!confirmDeleteId || isDeleting) return;
                  const targetId = confirmDeleteId;
                  setIsDeleting(true);
                  try {
                    const success = await deleteTicket(targetId);
                    if (success) {
                      setDeletedTicketIds((prev) => [...prev, targetId]);
                      setConfirmDeleteId(null);
                      setDeleteSingleTicketTarget(null);
                      setSelectedSingleTicket(null);
                      setDeletedSuccessBillId(targetId);
                    }
                  } catch (err: any) {
                    addToast(err?.message || 'Failed to delete bill', 'error');
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className={`flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-black text-xs uppercase rounded-xl shadow cursor-pointer active:scale-95 transition-all ${
                  isDeleting ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                {isDeleting ? 'DELETING...' : 'YES, DELETE'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BILL DELETED SUCCESS MODAL */}
      {deletedSuccessBillId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[9999] flex items-center justify-center p-4 animate-drop-in select-none">
          <div className="bg-neutral-950 border-2 border-emerald-500 rounded-2xl max-w-xs w-full p-5 shadow-[0_0_40px_rgba(16,185,129,0.35)] space-y-4 text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-7 h-7 stroke-[2.5]" />
            </div>
            <div className="space-y-1 font-mono">
              <h4 className="font-black text-white text-base uppercase tracking-wide">
                BILL DELETED!
              </h4>
              <p className="text-sm font-bold text-emerald-400">
                Bill #{deletedSuccessBillId}
              </p>
              <p className="text-xs text-neutral-400">
                Permanently removed from all records and reports.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDeletedSuccessBillId(null)}
              className="w-full py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:brightness-110 active:scale-95 text-white font-black text-xs uppercase tracking-wider rounded-xl shadow cursor-pointer transition-all border border-emerald-400 font-mono"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
