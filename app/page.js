'use client';

import { useState, useEffect, useReducer, useCallback, useMemo, useRef } from 'react';
import Header from '@/components/Header';
import WeekGrid from '@/components/WeekGrid';
import WhiteboardView from '@/components/WhiteboardView';
import TaskSidebar from '@/components/TaskSidebar';
import AssignmentModal from '@/components/AssignmentModal';
import TaskModal from '@/components/TaskModal';
import SettingsModal from '@/components/SettingsModal';
import MeetingModal from '@/components/MeetingModal';
import Screensaver from '@/components/Screensaver';
import RentmanSyncModal from '@/components/RentmanSyncModal';
import WarehouseView from '@/components/WarehouseView';
import { getWeekDetails } from '@/lib/weekUtils';

// Helper to format date and time in Swedish for data timestamping
export function formatDataTimestamp(isoStr) {
  if (!isoStr) return 'tidigare tillfälle';
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return 'tidigare tillfälle';
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    
    const yesterday = new Date();
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = d.toDateString() === yesterday.toDateString();

    const timeStr = d.toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

    if (isToday) {
      return `Idag kl. ${timeStr}`;
    }
    if (isYesterday) {
      return `Igår kl. ${timeStr}`;
    }
    const dateStr = d.toLocaleDateString('sv-SE', { weekday: 'short', day: 'numeric', month: 'short' });
    return `${dateStr} kl. ${timeStr}`;
  } catch (e) {
    return 'tidigare tillfälle';
  }
}

// Helper to determine default week: on Sunday afternoon (from 14:00 onwards),
// auto-advance to next week (offset 1) so upcoming workweek is immediately visible on the TV
export function getDefaultWeekOffset() {
  const now = new Date();
  if (now.getDay() === 0 && now.getHours() >= 14) {
    return 1;
  }
  return 0;
}

// --- State Reducer ---
const initialState = {
  functions: [],
  unscheduledFunctions: [],
  crew: { internal: [], freelancers: [] },
  tasks: [],
  weekStart: null,
  weekEnd: null,
  isLoading: true,
  isBackgroundSyncing: false,
  error: null,
  isOffline: false,
  lastUpdated: null,
  selectedFunction: null,
  selectedTask: null,
  isTaskModalOpen: false,
  weekOffset: getDefaultWeekOffset(),
  pendingRentmanSync: [],
};

function hasRentmanFunctions(funcs) {
  return Array.isArray(funcs) && funcs.some(f =>
    f &&
    f.type !== 'appointment' &&
    f.type !== 'google_calendar' &&
    f.source !== 'google_calendar' &&
    !String(f.id).startsWith('app-') &&
    !String(f.id).startsWith('gcal-')
  );
}

function dashboardReducer(state, action) {
  switch (action.type) {
    case 'FETCH_START': {
      const isSilent = Boolean(action.payload?.silent);
      return {
        ...state,
        // Only trigger full skeleton loading if we genuinely have no functions loaded yet
        isLoading: isSilent ? false : (state.functions.length === 0),
        isBackgroundSyncing: isSilent,
      };
    }
    case 'FETCH_SUCCESS': {
      const payload = action.payload || {};
      const incomingFunctions = payload.functions || [];
      const isStaleOrOffline = Boolean(payload.isStale || payload.isOffline);
      const incomingHasRentman = hasRentmanFunctions(incomingFunctions);
      const stateHasRentman = hasRentmanFunctions(state.functions);

      // CRITICAL DATA PRESERVATION:
      // Never wipe existing functions (especially Rentman cards when only Google Calendar survived)
      // during an offline/stale/incomplete response!
      const missingRentmanOnPartial = Boolean(payload.missingRentmanData || (isStaleOrOffline && !incomingHasRentman));
      const shouldKeepFunctions =
        (incomingFunctions.length === 0 && state.functions.length > 0) ||
        (stateHasRentman && missingRentmanOnPartial);
      const finalFunctions = shouldKeepFunctions ? state.functions : incomingFunctions;

      let finalLastUpdated = state.lastUpdated;
      if (!isStaleOrOffline && !payload.missingRentmanData && !shouldKeepFunctions) {
        finalLastUpdated = payload.lastUpdated || new Date().toISOString();
      } else if (!shouldKeepFunctions && payload.lastUpdated && !payload.missingRentmanData) {
        finalLastUpdated = payload.lastUpdated;
      }

      return {
        ...state,
        isLoading: false,
        isBackgroundSyncing: false,
        functions: finalFunctions,
        unscheduledFunctions: (shouldKeepFunctions && (!payload.unscheduledFunctions || payload.unscheduledFunctions.length === 0))
          ? state.unscheduledFunctions
          : (payload.unscheduledFunctions || []),
        crew: (payload.crew && (payload.crew.internal?.length > 0 || payload.crew.freelancers?.length > 0)) ? payload.crew : state.crew,
        tasks: (payload.tasks && payload.tasks.length > 0) ? payload.tasks : state.tasks,
        weekStart: payload.weekStart || state.weekStart,
        weekEnd: payload.weekEnd || state.weekEnd,
        pendingRentmanSync: payload.pendingRentmanSync || state.pendingRentmanSync,
        error: isStaleOrOffline ? (payload.fetchError || 'Kunde inte nå Rentman — visar sparad data.') : null,
        isOffline: isStaleOrOffline,
        lastUpdated: finalLastUpdated,
      };
    }
    case 'FETCH_ERROR':
      return {
        ...state,
        isLoading: false,
        isBackgroundSyncing: false,
        error: action.payload || 'Nätverksanslutningen bröts',
        isOffline: true,
        // Existing functions, crew, tasks are kept intact!
      };
    case 'SET_OFFLINE':
      return {
        ...state,
        isOffline: action.payload.isOffline,
        error: action.payload.isOffline ? (action.payload.error || state.error || 'Ingen internetanslutning') : null
      };
    case 'SELECT_FUNCTION':
      return { ...state, selectedFunction: action.payload };
    case 'CLOSE_MODAL':
      return { ...state, selectedFunction: null };
    case 'OPEN_TASK_MODAL':
      return { ...state, selectedTask: action.payload, isTaskModalOpen: true };
    case 'CLOSE_TASK_MODAL':
      return { ...state, selectedTask: null, isTaskModalOpen: false };
    case 'NAVIGATE_WEEK': {
      const { offset, cachedData } = action.payload;
      if (cachedData) {
        return {
          ...state,
          weekOffset: offset,
          isLoading: false,
          isBackgroundSyncing: false,
          error: cachedData.isOffline ? (cachedData.fetchError || 'Visar sparad vy') : null,
          isOffline: Boolean(cachedData.isOffline),
          lastUpdated: cachedData.lastUpdated || state.lastUpdated,
          functions: cachedData.functions || [],
          unscheduledFunctions: cachedData.unscheduledFunctions || [],
          crew: cachedData.crew || state.crew,
          tasks: cachedData.tasks || state.tasks,
          weekStart: cachedData.weekStart,
          weekEnd: cachedData.weekEnd,
          pendingRentmanSync: cachedData.pendingRentmanSync || state.pendingRentmanSync,
        };
      }
      return {
        ...state,
        weekOffset: offset,
        isLoading: true,
        isBackgroundSyncing: false,
        error: null,
        functions: [],
        unscheduledFunctions: [],
      };
    }
    case 'CHANGE_WEEK':
      return { ...state, weekOffset: state.weekOffset + action.payload, isLoading: true, functions: [] };
    case 'RESET_WEEK':
      return { ...state, weekOffset: getDefaultWeekOffset() };
    case 'OPTIMISTIC_ASSIGN': {
      const { functionId, crewId, crewName, crewCategory, projectCrewId } = action.payload;
      return {
        ...state,
        functions: state.functions.map(f =>
          f.id === functionId
            ? {
                ...f,
                assignedCrew: [
                  ...f.assignedCrew,
                  { projectCrewId, crewId, name: crewName, category: crewCategory },
                ],
              }
            : f
        ),
        selectedFunction: state.selectedFunction?.id === functionId
          ? {
              ...state.selectedFunction,
              assignedCrew: [
                ...state.selectedFunction.assignedCrew,
                { projectCrewId, crewId, name: crewName, category: crewCategory },
              ],
            }
          : state.selectedFunction,
      };
    }
    case 'OPTIMISTIC_UNASSIGN': {
      const { projectCrewId: pcId } = action.payload;
      return {
        ...state,
        functions: state.functions.map(f => ({
          ...f,
          assignedCrew: f.assignedCrew.filter(c => c.projectCrewId !== pcId),
        })),
        pendingRentmanSync: state.pendingRentmanSync
          ? state.pendingRentmanSync.filter(p => p.id !== pcId)
          : [],
        selectedFunction: state.selectedFunction
          ? {
              ...state.selectedFunction,
              assignedCrew: state.selectedFunction.assignedCrew.filter(
                c => c.projectCrewId !== pcId
              ),
            }
          : null,
      };
    }
    default:
      return state;
  }
}

// --- Helper: Get adaptive refresh interval ---
function getRefreshInterval() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 1=Mon, ...
  const hour = now.getHours();

  // Tuesday afternoon meeting (13:00-17:00)
  if (day === 2 && hour >= 13 && hour < 17) {
    return 45 * 1000; // 45 seconds
  }

  // Weekday office hours (07:00-18:00)
  if (day >= 1 && day <= 5 && hour >= 7 && hour < 18) {
    return 60 * 1000; // 1 minute (auto-sync with Google Calendar & Rentman)
  }

  // Off-hours & weekends
  return 3 * 60 * 1000; // 3 minutes
}

// --- Helper: Check if screensaver should be active ---
function shouldShowScreensaver(settings) {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 6=Sat
  const hour = now.getHours();
  const minute = now.getMinutes();
  const time = hour + minute / 60;

  // Weekend
  if (day === 0 || day === 6) return true;

  const startArr = (settings?.startTime || '09:50').split(':').map(Number);
  const endArr = (settings?.endTime || '19:00').split(':').map(Number);
  const startDecimal = startArr[0] + (startArr[1] || 0) / 60;
  const endDecimal = endArr[0] + (endArr[1] || 0) / 60;

  if (time < startDecimal || time >= endDecimal) return true;

  return false;
}

// Cache TTL for client-side week data
const CLIENT_WEEK_CACHE_TTL = 45 * 1000; // 45 seconds (ensures fresh calendar & Rentman updates)

// Helper: ISO week string for any local Date
function getIsoWeekStrForDate(date) {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNum = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
  const year = utc.getUTCFullYear();
  return `${year}-W${String(weekNum).padStart(2, '0')}`;
}

// Helper: Compute ordered unique ISO week strings covering a rolling day range
function getRequiredWeekStrings(startOffsetDays, weeksForward) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() + startOffsetDays);
  const end = new Date(today);
  end.setDate(today.getDate() + weeksForward * 7 - 1);

  const seen = new Set();
  const result = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const wk = getIsoWeekStrForDate(cursor);
    if (!seen.has(wk)) {
      seen.add(wk);
      result.push(wk);
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return result;
}

// --- Main Dashboard Component ---
export default function Dashboard() {
  const [state, dispatch] = useReducer(dashboardReducer, initialState);
  const [screensaverActive, setScreensaverActive] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isMeetingModalOpen, setIsMeetingModalOpen] = useState(false);
  const [isSyncModalOpen, setIsSyncModalOpen] = useState(false);
  const [editingMeeting, setEditingMeeting] = useState(null);
  const [retryCountdown, setRetryCountdown] = useState(null);
  const [currentView, setCurrentView] = useState('office'); // 'office' | 'warehouse'
  const [officeMode, setOfficeMode] = useState('cards'); // 'cards' | 'whiteboard'
  const [wbStartOffsetDays, setWbStartOffsetDays] = useState(0);
  const [wbWeeksForward, setWbWeeksForward] = useState(3);
  const [rollingWeeksFunctions, setRollingWeeksFunctions] = useState({});
  const [rollingLoadingWeeks, setRollingLoadingWeeks] = useState([]);
  const [warehouseData, setWarehouseData] = useState(null);
  const [isWarehouseLoading, setIsWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState(null);
  const [nextWeekFunctions, setNextWeekFunctions] = useState([]);

  // On Sunday, prefetch next week immediately so screensaver tomorrowEventCount is ready right away
  useEffect(() => {
    const now = new Date();
    if (now.getDay() === 0) {
      const { weekStr: nextWeekStr } = getWeekDetails(1);
      fetch(`/api/schedule?week=${nextWeekStr}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data?.functions) {
            if (!data.isOffline && !data.isStale) {
              weekCacheRef.current.set(nextWeekStr, { data, timestamp: Date.now() });
            }
            setNextWeekFunctions(data.functions);
          }
        })
        .catch(() => {});
    }
  }, []);

  const [settings, setSettings] = useState({
    startTime: '07:00',
    endTime: '19:00',
    wakeDuration: 2,
    showUnscheduledInGrid: false,
    defaultView: 'office',
    defaultOfficeMode: 'cards'
  });
  const screensaverTimerRef = useRef(null);
  const wakeTimeoutRef = useRef(null);
  const forceSleepRef = useRef(false);

  const isAnyModalOpen = isSettingsModalOpen || isMeetingModalOpen || isSyncModalOpen || state.isTaskModalOpen || Boolean(state.selectedFunction);
  const isAnyModalOpenRef = useRef(isAnyModalOpen);
  useEffect(() => {
    isAnyModalOpenRef.current = isAnyModalOpen;
  }, [isAnyModalOpen]);

  // Fetch Warehouse Data
  const fetchWarehouseData = useCallback(async (forceRefresh = false) => {
    setIsWarehouseLoading(true);
    try {
      const res = await fetch(`/api/warehouse${forceRefresh ? '?refresh=true' : ''}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setWarehouseData(data);
      setWarehouseError(null);
      if (typeof window !== 'undefined' && data) {
        try { localStorage.setItem('dashboard_warehouse_data', JSON.stringify(data)); } catch(e){}
      }
    } catch (err) {
      console.error('Failed to fetch warehouse data:', err);
      if (typeof window !== 'undefined') {
        try {
          const cached = localStorage.getItem('dashboard_warehouse_data');
          if (cached) {
            setWarehouseData(prev => prev || JSON.parse(cached));
          }
        } catch(e){}
      }
      setWarehouseError(err.message);
    } finally {
      setIsWarehouseLoading(false);
    }
  }, []);

  // Fetch warehouse data immediately when switching to warehouse view
  useEffect(() => {
    if (currentView === 'warehouse') {
      const timer = setTimeout(() => {
        fetchWarehouseData();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [currentView, fetchWarehouseData]);

  // Periodic warehouse refresh: deferred initial load on startup, only poll when viewing warehouse
  useEffect(() => {
    // Initial fetch deferred by 4 seconds so schedule gets 100% bandwidth on startup
    const initialTimer = setTimeout(() => {
      fetchWarehouseData();
    }, 4000);

    const interval = setInterval(() => {
      if (currentView === 'warehouse') {
        fetchWarehouseData();
      }
    }, 60 * 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [currentView, fetchWarehouseData]);

  // Warehouse Actions
  const handleTogglePack = useCallback(async (subprojectId, isPacked) => {
    setWarehouseData(prev => {
      if (!prev?.toPack) return prev;
      return {
        ...prev,
        toPack: prev.toPack.map(p => p.id === subprojectId ? { ...p, isPacked } : p)
      };
    });
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_pack', subprojectId, isPacked })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleToggleReturn = useCallback(async (subprojectId, isReturned) => {
    setWarehouseData(prev => {
      if (!prev?.returns) return prev;
      return {
        ...prev,
        returns: prev.returns.map(r => r.id === subprojectId ? { ...r, isUnchecked: false, isOverdue: false } : r)
      };
    });
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_return', subprojectId, isReturned })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleToggleRepairTested = useCallback(async (repairId, isTested) => {
    setWarehouseData(prev => {
      if (!prev?.testingAndRepairs) return prev;
      return {
        ...prev,
        testingAndRepairs: prev.testingAndRepairs.map(r => r.id === repairId ? { ...r, isTested } : r)
      };
    });
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_repair_tested', repairId, isTested })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);


  const handleReportLostEquipment = useCallback(async (lostData) => {
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'report_lost_equipment', ...lostData })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleResolveLostEquipment = useCallback(async (id, status) => {
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resolve_lost_equipment', id, status })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleDeleteLostEquipment = useCallback(async (id) => {
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_lost_equipment', id })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleAddQuickNote = useCallback(async (text) => {
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_note', text, author: 'Lager' })
      });
      fetchWarehouseData(true);
    } catch (e) {
      console.error(e);
    }
  }, [fetchWarehouseData]);

  const handleToggleQuickNote = useCallback(async (noteId) => {
    setWarehouseData(prev => {
      if (!prev?.quickNotes) return prev;
      return {
        ...prev,
        quickNotes: prev.quickNotes.map(n => n.id === noteId ? { ...n, done: !n.done } : n)
      };
    });
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'toggle_note', noteId })
      });
    } catch (e) {
      console.error(e);
    }
  }, []);

  const handleDeleteQuickNote = useCallback(async (noteId) => {
    setWarehouseData(prev => {
      if (!prev?.quickNotes) return prev;
      return {
        ...prev,
        quickNotes: prev.quickNotes.filter(n => n.id !== noteId)
      };
    });
    try {
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_note', noteId })
      });
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Keyboard shortcut: Press 1 for Kontor, 2 for Lager
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
        return;
      }
      if (isAnyModalOpenRef.current) return;

      if (e.key === '1') {
        setCurrentView('office');
      } else if (e.key === '2') {
        setCurrentView('warehouse');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Idle reset function: called on ANY user interaction when awake
  const resetIdleTimerRef = useRef(null);
  const resetIdleTimer = useCallback(() => {
    if (wakeTimeoutRef.current) {
      clearTimeout(wakeTimeoutRef.current);
      wakeTimeoutRef.current = null;
    }

    // If screensaver is currently showing, don't schedule sleep
    if (screensaverActive) return;

    // Check if we are outside office hours or in manual sleep mode
    const outsideOfficeHours = shouldShowScreensaver(settings);
    if (outsideOfficeHours || forceSleepRef.current) {
      const minutes = Math.max(1, Number(settings?.wakeDuration) || 2);
      const durationMs = minutes * 60 * 1000;

      wakeTimeoutRef.current = setTimeout(() => {
        wakeTimeoutRef.current = null;
        // Never put the screen to sleep if a modal is open!
        if (isAnyModalOpenRef.current) {
          resetIdleTimerRef.current?.();
          return;
        }
        setScreensaverActive(true);
      }, durationMs);
    }
  }, [screensaverActive, settings]);
  useEffect(() => {
    resetIdleTimerRef.current = resetIdleTimer;
  }, [resetIdleTimer]);

  // Global activity listener (click, touch, pointer, keydown) to keep screen awake on interaction
  useEffect(() => {
    const onActivity = () => {
      if (!screensaverActive) {
        resetIdleTimer();
      }
    };

    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('touchstart', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });

    // Initialize the idle timer
    resetIdleTimer();

    return () => {
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('touchstart', onActivity);
      window.removeEventListener('keydown', onActivity);
      if (wakeTimeoutRef.current) {
        clearTimeout(wakeTimeoutRef.current);
        wakeTimeoutRef.current = null;
      }
    };
  }, [screensaverActive, resetIdleTimer]);

  // Inactivity auto-return timer:
  // If user opened a detailed card view, navigated to another week or day, or switched view,
  // after 1 minute (60s) of inactivity automatically return to the default overview.
  const overviewIdleTimerRef = useRef(null);

  const isNotOnDefaultOverview = Boolean(
    isAnyModalOpen ||
    state.weekOffset !== getDefaultWeekOffset() ||
    currentView !== (settings?.defaultView || 'office') ||
    officeMode !== (settings?.defaultOfficeMode || 'cards') ||
    (officeMode === 'whiteboard' && (wbStartOffsetDays !== 0 || wbWeeksForward !== 3))
  );

  const resetOverviewIdleTimer = useCallback(() => {
    if (overviewIdleTimerRef.current) {
      clearTimeout(overviewIdleTimerRef.current);
      overviewIdleTimerRef.current = null;
    }

    if (screensaverActive) return;

    if (isNotOnDefaultOverview) {
      overviewIdleTimerRef.current = setTimeout(() => {
        overviewIdleTimerRef.current = null;

        // 1. Close all open detailed views and modals
        dispatch({ type: 'CLOSE_MODAL' });
        dispatch({ type: 'CLOSE_TASK_MODAL' });
        setIsMeetingModalOpen(false);
        setIsSettingsModalOpen(false);
        setIsSyncModalOpen(false);
        setEditingMeeting(null);

        // 2. Return to default week
        const defaultOffset = getDefaultWeekOffset();
        if (state.weekOffset !== defaultOffset) {
          dispatch({ type: 'RESET_WEEK' });
        }

        // 3. Return to default view (e.g. office) and default office layout
        const defView = settings?.defaultView || 'office';
        if (currentView !== defView) {
          setCurrentView(defView);
        }
        const defOfficeMode = settings?.defaultOfficeMode || 'cards';
        if (officeMode !== defOfficeMode) {
          setOfficeMode(defOfficeMode);
        }
        if (wbStartOffsetDays !== 0) setWbStartOffsetDays(0);
        if (wbWeeksForward !== 3) setWbWeeksForward(3);

        // 4. Reset WeekGrid / Whiteboard scroll to today
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('reset-week-scroll'));
          window.dispatchEvent(new CustomEvent('reset-whiteboard-scroll'));
        }
      }, 60 * 1000); // 1 minute of inactivity
    }
  }, [isNotOnDefaultOverview, screensaverActive, state.weekOffset, currentView, officeMode, wbStartOffsetDays, wbWeeksForward, settings?.defaultView, settings?.defaultOfficeMode]);

  useEffect(() => {
    resetOverviewIdleTimer();

    let lastActivityReset = 0;
    const onUserActivity = () => {
      const now = Date.now();
      // Throttle timer resets so high-frequency mousemove/scroll events stay zero-overhead
      if (now - lastActivityReset < 500) return;
      lastActivityReset = now;
      resetOverviewIdleTimer();
    };

    window.addEventListener('pointerdown', onUserActivity, { passive: true });
    window.addEventListener('mousemove', onUserActivity, { passive: true });
    window.addEventListener('touchstart', onUserActivity, { passive: true });
    window.addEventListener('keydown', onUserActivity, { passive: true });
    window.addEventListener('wheel', onUserActivity, { passive: true });
    window.addEventListener('scroll', onUserActivity, { passive: true, capture: true });

    return () => {
      window.removeEventListener('pointerdown', onUserActivity);
      window.removeEventListener('mousemove', onUserActivity);
      window.removeEventListener('touchstart', onUserActivity);
      window.removeEventListener('keydown', onUserActivity);
      window.removeEventListener('wheel', onUserActivity);
      window.removeEventListener('scroll', onUserActivity, { capture: true });
      if (overviewIdleTimerRef.current) {
        clearTimeout(overviewIdleTimerRef.current);
        overviewIdleTimerRef.current = null;
      }
    };
  }, [resetOverviewIdleTimer]);

  useEffect(() => {
    const saved = localStorage.getItem('dashboard_settings');
    if (saved) {
      try { 
        const parsed = JSON.parse(saved);
        const timer = setTimeout(() => {
          setSettings(parsed);
          if (parsed.defaultView && (parsed.defaultView === 'office' || parsed.defaultView === 'warehouse')) {
            setCurrentView(parsed.defaultView);
          }
          if (parsed.defaultOfficeMode && (parsed.defaultOfficeMode === 'cards' || parsed.defaultOfficeMode === 'whiteboard')) {
            setOfficeMode(parsed.defaultOfficeMode);
          }
        }, 0);
        return () => clearTimeout(timer);
      } catch(e) {}
    }
  }, []);

  const handleSaveSettings = useCallback((newSettings) => {
    setSettings(newSettings);
    localStorage.setItem('dashboard_settings', JSON.stringify(newSettings));
    if (newSettings.defaultView && newSettings.defaultView !== currentView) {
      setCurrentView(newSettings.defaultView);
    }
    if (newSettings.defaultOfficeMode && newSettings.defaultOfficeMode !== officeMode) {
      setOfficeMode(newSettings.defaultOfficeMode);
    }
    setIsSettingsModalOpen(false);
    if (wakeTimeoutRef.current) {
      clearTimeout(wakeTimeoutRef.current);
      wakeTimeoutRef.current = null;
    }
    resetIdleTimer();
  }, [resetIdleTimer, currentView, officeMode]);

  const handleToggleUnscheduledInGrid = useCallback(() => {
    setSettings(prev => {
      const next = { ...prev, showUnscheduledInGrid: !prev?.showUnscheduledInGrid };
      localStorage.setItem('dashboard_settings', JSON.stringify(next));
      return next;
    });
  }, []);

  // Cache of fetched weeks: weekStr -> { data, timestamp }
  const weekCacheRef = useRef(new Map());
  const rollingInFlightRef = useRef(new Set());
  const rollingWeeksFunctionsRef = useRef({});
  useEffect(() => {
    rollingWeeksFunctionsRef.current = rollingWeeksFunctions;
  }, [rollingWeeksFunctions]);
  const currentOffsetRef = useRef(state.weekOffset);
  useEffect(() => {
    currentOffsetRef.current = state.weekOffset;
  }, [state.weekOffset]);
  const functionsLengthRef = useRef(state.functions.length);
  useEffect(() => {
    functionsLengthRef.current = state.functions.length;
  }, [state.functions.length]);
  const prefetchTimerRef = useRef(null);
  const isFetchingScheduleRef = useRef(false);
  const activeFetchWeekRef = useRef(null);
  const scheduleAbortRef = useRef(null);
  const retrySecondsRef = useRef(10);

  // Background auto-sync to Google Calendar
  const isSyncingCalendarRef = useRef(false);
  const isCalendarConfiguredRef = useRef(true);
  const lastCalendarSyncTimeRef = useRef(0);
  const fetchDataRef = useRef(null);

  const triggerAutoCalendarSync = useCallback(async (functionsToSync = null, force = false, canceledFunctions = undefined) => {
    if (!isCalendarConfiguredRef.current && !force) return;
    const now = Date.now();
    // Throttle automatic periodic syncs to at most once every 3 minutes unless forced
    if (!force && (now - lastCalendarSyncTimeRef.current < 180 * 1000)) {
      return;
    }
    if (isSyncingCalendarRef.current) return;

    try {
      isSyncingCalendarRef.current = true;
      lastCalendarSyncTimeRef.current = now;
      const res = await fetch('/api/calendar/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          action: 'sync',
          syncRange: 'upcoming',
          functions: Array.isArray(functionsToSync) && functionsToSync.length > 0 ? functionsToSync : undefined,
          canceledFunctions: Array.isArray(canceledFunctions) ? canceledFunctions : undefined
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.notConfigured) {
          isCalendarConfiguredRef.current = false;
        } else if (data.success) {
          isCalendarConfiguredRef.current = true;
          if (data.result?.rentmanUpdated > 0) {
            weekCacheRef.current.clear();
            fetchDataRef.current?.(true, true);
          }
        }
      }
    } catch (e) {
      console.warn('Auto calendar sync error:', e?.message);
    } finally {
      isSyncingCalendarRef.current = false;
    }
  }, []);

  // Gentle, idle-only prefetch of adjacent weeks to avoid saturating Rentman API
  const scheduleIdlePrefetch = useCallback((baseOffset) => {
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }

    // Wait 2.5s of idle before prefetching next week (+1)
    prefetchTimerRef.current = setTimeout(() => {
      const nextOffset = baseOffset + 1;
      const { weekStr: nextWeekStr } = getWeekDetails(nextOffset);
      const existingNext = weekCacheRef.current.get(nextWeekStr);

      const doPrefetchNext = !existingNext || (Date.now() - existingNext.timestamp > CLIENT_WEEK_CACHE_TTL);
      if (doPrefetchNext) {
        fetch(`/api/schedule?week=${nextWeekStr}`)
          .then(res => res.ok ? res.json() : null)
          .then(data => {
            if (data?.functions && !data.isOffline && !data.isStale && !data.missingRentmanData && !data.hadPartialError) {
              weekCacheRef.current.set(nextWeekStr, { data, timestamp: Date.now() });
              if (nextOffset === 1 || baseOffset === 0) {
                setNextWeekFunctions(data.functions);
              }
            }
          })
          .catch(() => {});
      }

      // After another 2.5s of idle, prefetch previous week (-1)
      prefetchTimerRef.current = setTimeout(() => {
        const prevOffset = baseOffset - 1;
        const { weekStr: prevWeekStr } = getWeekDetails(prevOffset);
        const existingPrev = weekCacheRef.current.get(prevWeekStr);

        const doPrefetchPrev = !existingPrev || (Date.now() - existingPrev.timestamp > CLIENT_WEEK_CACHE_TTL);
        if (doPrefetchPrev) {
          fetch(`/api/schedule?week=${prevWeekStr}`)
            .then(res => res.ok ? res.json() : null)
            .then(data => {
              if (data?.functions && !data.isOffline && !data.isStale && !data.missingRentmanData && !data.hadPartialError) {
                weekCacheRef.current.set(prevWeekStr, { data, timestamp: Date.now() });
              }
            })
            .catch(() => {});
        }
      }, 2500);
    }, 2500);
  }, []);

  // Fetch data with client-side cache and optional forceRefresh.
  // Note: Never short-circuit on navigator.onLine because kiosk browsers can report stale false offline states.
  const fetchData = useCallback(async (forceRefresh = false, silent = false) => {
    const targetOffset = state.weekOffset;
    const { weekStr } = getWeekDetails(targetOffset);

    // If not forcing refresh, check client cache first
    if (!forceRefresh) {
      const cached = weekCacheRef.current.get(weekStr);
      if (cached?.data && !cached.data.isOffline && !cached.data.isStale && (Date.now() - cached.timestamp < CLIENT_WEEK_CACHE_TTL)) {
        dispatch({ type: 'FETCH_SUCCESS', payload: cached.data });
        setRetryCountdown(null);
        scheduleIdlePrefetch(targetOffset);
        return;
      }
    }

    // Avoid piling up overlapping background/retry requests for the same week
    if (isFetchingScheduleRef.current) {
      if (activeFetchWeekRef.current === weekStr && silent) {
        return;
      }
      // Abort stale/previous request if switching weeks or explicitly forced
      scheduleAbortRef.current?.abort();
    }

    const controller = new AbortController();
    scheduleAbortRef.current = controller;
    isFetchingScheduleRef.current = true;
    activeFetchWeekRef.current = weekStr;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 25000);

    const readLocalWeekFallback = () => {
      if (typeof window === 'undefined') return null;
      try {
        const stored = localStorage.getItem(`dashboard_week_${weekStr}`);
        return stored ? JSON.parse(stored) : null;
      } catch (e) {
        return null;
      }
    };

    dispatch({ type: 'FETCH_START', payload: { silent } });
    try {
      const res = await fetch(`/api/schedule?week=${weekStr}${forceRefresh ? '&refresh=true' : ''}`, {
        signal: controller.signal,
        cache: 'no-store'
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      // Ignore stale response if user navigated to another week while waiting
      if (currentOffsetRef.current !== targetOffset) return;

      const isIncompleteOffline = Boolean(
        (data.isOffline || data.isStale || data.missingRentmanData) &&
        (!hasRentmanFunctions(data.functions) || data.missingRentmanData)
      );

      if (isIncompleteOffline) {
        const localFallback = readLocalWeekFallback();
        if (localFallback && hasRentmanFunctions(localFallback.functions)) {
          dispatch({
            type: 'FETCH_SUCCESS',
            payload: {
              ...localFallback,
              isOffline: true,
              isStale: true,
              fetchError: data.fetchError || 'Kunde inte nå Rentman — visar sparad vy.'
            }
          });
          return;
        }
      }

      if (!data.isOffline && !data.isStale && !data.missingRentmanData && !data.hadPartialError) {
        weekCacheRef.current.set(weekStr, { data, timestamp: Date.now() });
        // Save to localStorage for resilient offline backup
        if (typeof window !== 'undefined' && data?.functions && data.functions.length > 0) {
          try {
            localStorage.setItem(`dashboard_week_${weekStr}`, JSON.stringify(data));
          } catch (e) {}
        }
      }

      dispatch({ type: 'FETCH_SUCCESS', payload: data });
      if (!data.isOffline && !data.isStale) {
        setRetryCountdown(null);
      }
      // Auto-sync current & upcoming weeks to Google Calendar in background (fire-and-forget)
      if ((targetOffset === 0 || targetOffset === 1) && !data.isOffline) {
        triggerAutoCalendarSync(null, false);
      }
      // Gentle idle prefetch
      scheduleIdlePrefetch(targetOffset);
    } catch (err) {
      // Ignore intentional aborts caused by week switching or newer manual request
      if (err?.name === 'AbortError' && !timedOut) {
        return;
      }
      if (currentOffsetRef.current !== targetOffset) return;

      console.error('Failed to fetch schedule:', err);

      const localFallback = readLocalWeekFallback();
      if (localFallback && (localFallback.functions?.length > 0 || functionsLengthRef.current === 0)) {
        dispatch({
          type: 'FETCH_SUCCESS',
          payload: {
            ...localFallback,
            isOffline: true,
            isStale: true,
            fetchError: timedOut
              ? 'Tidsgräns överskreds — visar sparad vy.'
              : 'Nätverksanslutningen bröts — visar sparad vy.'
          }
        });
      } else {
        dispatch({ type: 'FETCH_ERROR', payload: err?.message || 'Ingen nätverksanslutning' });
      }
    } finally {
      clearTimeout(timeoutId);
      if (scheduleAbortRef.current === controller) {
        scheduleAbortRef.current = null;
        isFetchingScheduleRef.current = false;
        activeFetchWeekRef.current = null;
      }
    }
  }, [state.weekOffset, scheduleIdlePrefetch, triggerAutoCalendarSync]);

  useEffect(() => {
    fetchDataRef.current = fetchData;
  }, [fetchData]);

  // Automatic retry timer on error or offline (retries cleanly without overlapping requests)
  useEffect(() => {
    if (!state.error && !state.isOffline) {
      retrySecondsRef.current = 10;
      const timer = setTimeout(() => setRetryCountdown(null), 0);
      return () => clearTimeout(timer);
    }

    retrySecondsRef.current = 10;
    const initTimer = setTimeout(() => setRetryCountdown(10), 0);
    const timer = setInterval(() => {
      if (isFetchingScheduleRef.current) return;
      retrySecondsRef.current -= 1;
      if (retrySecondsRef.current <= 0) {
        retrySecondsRef.current = 15;
        setRetryCountdown(15);
        fetchData(true, true);
      } else {
        setRetryCountdown(retrySecondsRef.current);
      }
    }, 1000);

    return () => {
      clearTimeout(initTimer);
      clearInterval(timer);
    };
  }, [state.error, state.isOffline, fetchData]);

  // Auto-detect browser online/offline events and tab visibility/focus recovery
  useEffect(() => {
    const handleOffline = () => {
      console.warn('Browser network offline event received — verifying connection...');
      dispatch({
        type: 'SET_OFFLINE',
        payload: { isOffline: true, error: 'Ingen internetanslutning' }
      });
    };

    const handleOnline = () => {
      console.log('Network online — re-fetching schedule...');
      fetchData(true, true);
      fetchWarehouseData(true);
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchData(false, true);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [fetchData, fetchWarehouseData]);

  // Automatic page reload when a new server version or build is deployed
  const loadedCommitRef = useRef(null);
  useEffect(() => {
    const checkVersion = async () => {
      try {
        const res = await fetch('/api/system/update?t=' + Date.now());
        if (!res.ok) return;
        const data = await res.json();
        const serverCommit = data.currentCommit;

        if (!serverCommit || serverCommit === 'unknown') return;

        if (!loadedCommitRef.current) {
          loadedCommitRef.current = serverCommit;
          return;
        }

        // If server commit changed, reload the page
        if (loadedCommitRef.current !== serverCommit) {
          console.log(`Ny version upptäckt (${loadedCommitRef.current} -> ${serverCommit}). Laddar om sidan...`);
          // Avoid interrupting user while editing in a modal unless in screensaver
          if (isAnyModalOpenRef.current && !screensaverActive) return;
          window.location.reload();
        }
      } catch (e) {
        // Ignore network blips during service restart
      }
    };

    const interval = setInterval(checkVersion, 3 * 60 * 1000); // Check every 3 minutes
    checkVersion();

    return () => clearInterval(interval);
  }, [screensaverActive]);

  // --- Rolling Multi-Week Fetch for Whiteboard View ---
  const requiredRollingWeeks = useMemo(
    () => getRequiredWeekStrings(wbStartOffsetDays, wbWeeksForward),
    [wbStartOffsetDays, wbWeeksForward]
  );

  const fetchRollingWeeks = useCallback(async (weekStrs, forceRefresh = false) => {
    if (!Array.isArray(weekStrs) || weekStrs.length === 0) return;

    const hydratedUpdates = {};
    const weeksToFetch = [];

    for (const wk of weekStrs) {
      const cached = weekCacheRef.current.get(wk);
      const isFresh = Boolean(
        cached?.data &&
        !cached.data.isOffline &&
        !cached.data.isStale &&
        (Date.now() - cached.timestamp < CLIENT_WEEK_CACHE_TTL)
      );

      if (!forceRefresh && isFresh) {
        if (!rollingWeeksFunctionsRef.current[wk]) {
          hydratedUpdates[wk] = cached.data.functions || [];
        }
        continue;
      }

      // Immediately hydrate from localStorage fallback if we don't have in-memory rows yet
      if (!rollingWeeksFunctionsRef.current[wk] && typeof window !== 'undefined') {
        try {
          const stored = localStorage.getItem(`dashboard_week_${wk}`);
          if (stored) {
            const parsed = JSON.parse(stored);
            if (Array.isArray(parsed?.functions) && parsed.functions.length > 0) {
              hydratedUpdates[wk] = parsed.functions;
            }
          }
        } catch (e) {}
      }

      if (!rollingInFlightRef.current.has(wk)) {
        weeksToFetch.push(wk);
      }
    }

    if (Object.keys(hydratedUpdates).length > 0) {
      setRollingWeeksFunctions((prev) => ({ ...prev, ...hydratedUpdates }));
    }

    if (weeksToFetch.length === 0) return;

    const loadingNow = weeksToFetch.filter(
      (wk) => !rollingWeeksFunctionsRef.current[wk] && !hydratedUpdates[wk]
    );
    if (loadingNow.length > 0) {
      setRollingLoadingWeeks((prev) => Array.from(new Set([...prev, ...loadingNow])));
    }

    // Fetch with concurrency limit of 2 so Rentman API is never saturated
    const fetchOneWeek = async (wk) => {
      rollingInFlightRef.current.add(wk);
      try {
        const res = await fetch(`/api/schedule?week=${wk}${forceRefresh ? '&refresh=true' : ''}`, {
          cache: 'no-store'
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();

        const incomingFunctions = Array.isArray(data?.functions) ? data.functions : [];
        const isIncomplete = Boolean(
          (data.isOffline || data.isStale || data.missingRentmanData) &&
          (!hasRentmanFunctions(incomingFunctions) || data.missingRentmanData)
        );

        if (!isIncomplete && incomingFunctions.length >= 0) {
          if (!data.isOffline && !data.isStale && !data.missingRentmanData && !data.hadPartialError) {
            weekCacheRef.current.set(wk, { data, timestamp: Date.now() });
            if (typeof window !== 'undefined' && incomingFunctions.length > 0) {
              try {
                localStorage.setItem(`dashboard_week_${wk}`, JSON.stringify(data));
              } catch (e) {}
            }
          }
          setRollingWeeksFunctions((prev) => {
            const prevList = prev[wk];
            if (incomingFunctions.length === 0 && prevList && prevList.length > 0 && (data.isOffline || data.isStale)) {
              return prev;
            }
            return { ...prev, [wk]: incomingFunctions };
          });
        }
      } catch (err) {
        console.warn(`Failed to fetch rolling week ${wk}:`, err?.message);
      } finally {
        rollingInFlightRef.current.delete(wk);
        setRollingLoadingWeeks((prev) => prev.filter((item) => item !== wk));
      }
    };

    const queue = [...weeksToFetch];
    const workerCount = Math.min(2, queue.length);
    await Promise.all(
      Array.from({ length: workerCount }).map(async () => {
        while (queue.length > 0) {
          const nextWk = queue.shift();
          if (nextWk) await fetchOneWeek(nextWk);
        }
      })
    );
  }, []);

  // Load rolling weeks whenever Whiteboard view is active or its date range expands
  useEffect(() => {
    if (currentView !== 'office' || officeMode !== 'whiteboard') return;
    const timer = setTimeout(() => {
      fetchRollingWeeks(requiredRollingWeeks, false);
    }, 0);
    return () => clearTimeout(timer);
  }, [currentView, officeMode, requiredRollingWeeks, fetchRollingWeeks]);

  const handleLoadEarlierDays = useCallback(() => {
    setWbStartOffsetDays((prev) => {
      if (prev === 0) {
        const todayIsoDay = new Date().getDay() || 7; // 1=Mon ... 7=Sun
        if (todayIsoDay > 1) {
          return -(todayIsoDay - 1);
        }
        return -7;
      }
      return prev - 7;
    });
  }, []);

  const handleLoadMoreWeeks = useCallback(() => {
    setWbWeeksForward((prev) => Math.min(16, prev + 2));
  }, []);

  const handleResetWhiteboardRange = useCallback(() => {
    setWbStartOffsetDays(0);
    setWbWeeksForward(3);
  }, []);

  // Initial fetch + adaptive interval
  useEffect(() => {
    const initTimer = setTimeout(() => {
      fetchData();
    }, 0);

    let intervalId;
    const setupInterval = () => {
      const interval = getRefreshInterval();
      intervalId = setInterval(() => {
        fetchData(true, true);
        if (currentView === 'office' && officeMode === 'whiteboard') {
          fetchRollingWeeks(requiredRollingWeeks, true);
        }
        // Recalculate interval in case time-of-day changed
        clearInterval(intervalId);
        setupInterval();
      }, interval);
    };
    setupInterval();

    return () => {
      clearTimeout(initTimer);
      clearInterval(intervalId);
    };
  }, [fetchData, currentView, officeMode, requiredRollingWeeks, fetchRollingWeeks]);

  // Periodic screensaver schedule check (every 1 minute)
  useEffect(() => {
    const checkSchedule = () => {
      if (forceSleepRef.current) return; // Stay asleep if manually triggered

      if (shouldShowScreensaver(settings)) {
        if (!wakeTimeoutRef.current && !screensaverActive) {
          if (!isAnyModalOpenRef.current) {
            setScreensaverActive(true);
          }
        }
      } else {
        // Within office hours: wake up and cancel any sleep timeout
        if (wakeTimeoutRef.current) {
          clearTimeout(wakeTimeoutRef.current);
          wakeTimeoutRef.current = null;
        }
        setScreensaverActive(false);
      }
    };

    checkSchedule();
    screensaverTimerRef.current = setInterval(checkSchedule, 60 * 1000);

    return () => {
      if (screensaverTimerRef.current) clearInterval(screensaverTimerRef.current);
    };
  }, [settings, screensaverActive]);

  // Handle screensaver wake
  const handleWake = useCallback(() => {
    setScreensaverActive(false);
    forceSleepRef.current = false;
    resetIdleTimer();
    fetchData(false, true);
  }, [resetIdleTimer, fetchData]);

  // Shared helper to navigate to a specific week offset cleanly
  const navigateToWeekOffset = useCallback((targetOffset) => {
    if (prefetchTimerRef.current) {
      clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }

    const prevOffset = currentOffsetRef.current;
    currentOffsetRef.current = targetOffset;
    const { weekStr } = getWeekDetails(targetOffset);
    const cached = weekCacheRef.current.get(weekStr);

    let weekData = (cached?.data && !cached.data.isOffline && !cached.data.isStale && (Date.now() - cached.timestamp < CLIENT_WEEK_CACHE_TTL))
      ? cached.data
      : null;

    if (!weekData && typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem(`dashboard_week_${weekStr}`);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed?.functions?.length > 0) {
            // Show localStorage immediately while background sync runs, without falsely triggering the offline banner
            weekData = { ...parsed, isOffline: false, isStale: false };
          }
        }
      } catch (e) {}
    }

    dispatch({
      type: 'NAVIGATE_WEEK',
      payload: { offset: targetOffset, cachedData: weekData }
    });

    if (weekData) {
      scheduleIdlePrefetch(targetOffset);
    }

    if (prevOffset === targetOffset) {
      fetchData(true, true);
    }
  }, [scheduleIdlePrefetch, fetchData]);

  // Handle week navigation: instant switch if cached, or skeleton if loading
  const handleWeekChange = useCallback((delta) => {
    navigateToWeekOffset(currentOffsetRef.current + delta);
  }, [navigateToWeekOffset]);

  const handleResetWeek = useCallback(() => {
    navigateToWeekOffset(getDefaultWeekOffset());
  }, [navigateToWeekOffset]);

  // Handle function selection
  const handleFunctionClick = useCallback((func) => {
    dispatch({ type: 'SELECT_FUNCTION', payload: func });
  }, []);

  // --- Task Handlers ---
  const handleTaskClick = useCallback((task) => {
    dispatch({ type: 'OPEN_TASK_MODAL', payload: task });
  }, []);

  const handleCreateTask = useCallback(() => {
    dispatch({ type: 'OPEN_TASK_MODAL', payload: null });
  }, []);

  const handleSaveTask = useCallback(async (taskData) => {
    try {
      const isNew = !taskData.id;
      const method = isNew ? 'POST' : 'PUT';
      const res = await fetch('/api/tasks', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(taskData),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to save task');
      }
      dispatch({ type: 'CLOSE_TASK_MODAL' });
      weekCacheRef.current.clear();
      fetchData(true); // Refresh tasks
      fetchWarehouseData(true);
    } catch (err) {
      console.error(err);
      alert(`Misslyckades att spara uppgiften: ${err.message}`);
    }
  }, [fetchData, fetchWarehouseData]);

  const handleToggleTaskComplete = useCallback(async (task) => {
    try {
      const res = await fetch('/api/tasks', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: task.id,
          name: task.name,
          color: task.color || '3b82f6',
          completed: !task.isCompleted,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to toggle task completion');
      }
      weekCacheRef.current.clear();
      fetchData(true);
      fetchWarehouseData(true);
    } catch (err) {
      console.error(err);
      alert(`Misslyckades att uppdatera uppgiftens status: ${err.message}`);
    }
  }, [fetchData, fetchWarehouseData]);

  const handleTaskAssign = useCallback(async (taskId, crewId) => {
    try {
      const res = await fetch('/api/tasks/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, crewId }),
      });
      if (!res.ok) throw new Error('Failed to assign task');
      dispatch({ type: 'CLOSE_TASK_MODAL' });
      weekCacheRef.current.clear();
      fetchData(true);
    } catch (err) {
      console.error(err);
      alert('Misslyckades att tilldela uppgiften.');
    }
  }, [fetchData]);

  const handleTaskUnassign = useCallback(async (taskId, crewId, assignmentId) => {
    try {
      const res = await fetch('/api/tasks/assign', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, crewId, assignmentId }),
      });
      if (!res.ok) throw new Error('Failed to unassign crew from task');
      dispatch({ type: 'CLOSE_TASK_MODAL' });
      weekCacheRef.current.clear();
      fetchData(true);
    } catch (err) {
      console.error(err);
      alert('Misslyckades att ta bort tilldelning från uppgiften.');
    }
  }, [fetchData]);

  // --- Meeting Handlers ---
  const handleSaveMeeting = useCallback(async (meetingData) => {
    try {
      const isEdit = Boolean(meetingData.id);
      const res = await fetch('/api/meetings', {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(meetingData),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || 'Failed to save meeting');
      }
      setIsMeetingModalOpen(false);
      setEditingMeeting(null);
      weekCacheRef.current.clear();
      await fetchData(true);
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
      triggerAutoCalendarSync(null, true);
    } catch (err) {
      console.error(err);
      alert(`Misslyckades att ${meetingData.id ? 'ändra' : 'boka'} mötet: ${err.message}`);
    }
  }, [fetchData, triggerAutoCalendarSync, officeMode, fetchRollingWeeks, requiredRollingWeeks]);

  const handleDeleteMeeting = useCallback(async (meetingId) => {
    try {
      const res = await fetch(`/api/meetings?id=${meetingId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Failed to delete meeting');
      dispatch({ type: 'CLOSE_MODAL' });
      setIsMeetingModalOpen(false);
      setEditingMeeting(null);
      weekCacheRef.current.clear();
      await fetchData(true);
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
      triggerAutoCalendarSync(null, true);
    } catch (err) {
      console.error(err);
      alert('Misslyckades att ta bort mötet.');
    }
  }, [fetchData, triggerAutoCalendarSync, officeMode, fetchRollingWeeks, requiredRollingWeeks]);

  // Handle crew assignment
  const handleAssign = useCallback(async (crewId) => {
    if (!state.selectedFunction) return;

    const allCrew = [...state.crew.internal, ...state.crew.freelancers];
    const crewMember = allCrew.find(c => c.id === crewId);
    if (!crewMember) return;

    // Optimistic update with temp ID
    const tempId = `temp-${Date.now()}`;
    const optimisticCrewEntry = {
      projectCrewId: tempId,
      crewId,
      name: crewMember.name,
      source: 'local',
      category: crewMember.folderId === 40 ? 'internal' : 'freelancer',
    };
    dispatch({
      type: 'OPTIMISTIC_ASSIGN',
      payload: {
        functionId: state.selectedFunction.id,
        crewId,
        crewName: crewMember.name,
        crewCategory: optimisticCrewEntry.category,
        projectCrewId: tempId,
      },
    });
    setRollingWeeksFunctions((prev) => {
      const next = {};
      let changed = false;
      for (const [wk, list] of Object.entries(prev)) {
        if (Array.isArray(list) && list.some((f) => f.id === state.selectedFunction.id)) {
          changed = true;
          next[wk] = list.map((f) =>
            f.id === state.selectedFunction.id
              ? { ...f, assignedCrew: [...(f.assignedCrew || []), optimisticCrewEntry] }
              : f
          );
        } else {
          next[wk] = list;
        }
      }
      return changed ? next : prev;
    });

    try {
      const res = await fetch('/api/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          functionId: state.selectedFunction.id,
          crewId,
          functionName: state.selectedFunction.name,
          projectName: state.selectedFunction.projectName,
          projectColor: state.selectedFunction.projectColor,
          planperiod_start: state.selectedFunction.planperiod_start,
          planperiod_end: state.selectedFunction.planperiod_end,
          crewName: crewMember.name,
          crewCategory: crewMember.category || (crewMember.folderId === 40 ? 'internal' : 'freelancer'),
        }),
      });
      if (!res.ok) throw new Error('Assignment failed');
      // Refresh to get real IDs
      weekCacheRef.current.clear();
      await fetchData(true);
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
      triggerAutoCalendarSync(null, true);
    } catch (err) {
      console.error('Failed to assign crew:', err);
      fetchData(true); // Revert optimistic update
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
    }
  }, [state.selectedFunction, state.crew, fetchData, triggerAutoCalendarSync, officeMode, fetchRollingWeeks, requiredRollingWeeks]);

  // Handle crew unassignment
  const handleUnassign = useCallback(async (projectCrewId, isAppointment = false, functionId = null, crewId = null) => {
    dispatch({
      type: 'OPTIMISTIC_UNASSIGN',
      payload: { projectCrewId },
    });
    setRollingWeeksFunctions((prev) => {
      const next = {};
      let changed = false;
      for (const [wk, list] of Object.entries(prev)) {
        if (Array.isArray(list) && list.some((f) => f.assignedCrew?.some((c) => c.projectCrewId === projectCrewId))) {
          changed = true;
          next[wk] = list.map((f) => ({
            ...f,
            assignedCrew: (f.assignedCrew || []).filter((c) => c.projectCrewId !== projectCrewId),
          }));
        } else {
          next[wk] = list;
        }
      }
      return changed ? next : prev;
    });

    try {
      const res = await fetch('/api/unassign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          projectCrewId, 
          isAppointment,
          functionId: functionId || state.selectedFunction?.id,
          crewId
        }),
      });
      if (!res.ok) throw new Error('Unassignment failed');
      weekCacheRef.current.clear();
      await fetchData(true);
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
      triggerAutoCalendarSync(null, true);
    } catch (err) {
      console.error('Failed to unassign crew:', err);
      fetchData(true); // Revert
      if (officeMode === 'whiteboard') {
        fetchRollingWeeks(requiredRollingWeeks, true);
      }
    }
  }, [state.selectedFunction, fetchData, triggerAutoCalendarSync, officeMode, fetchRollingWeeks, requiredRollingWeeks]);

  // Count events for tomorrow (screensaver display)
  const tomorrowEventCount = useMemo(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const y = tomorrow.getFullYear();
    const m = String(tomorrow.getMonth() + 1).padStart(2, '0');
    const d = String(tomorrow.getDate()).padStart(2, '0');
    const tomorrowStr = `${y}-${m}-${d}`;

    // Combine current week's functions and next week's functions to smoothly handle week transitions (especially Sundays)
    const candidateFunctions = [...state.functions, ...(nextWeekFunctions || [])];
    const seen = new Set();
    let count = 0;

    for (const f of candidateFunctions) {
      if (!f || seen.has(f.id)) continue;
      seen.add(f.id);
      const start = f.planperiod_start ? f.planperiod_start.slice(0, 10) : null;
      const end = (f.planperiod_end || f.planperiod_start) ? (f.planperiod_end || f.planperiod_start).slice(0, 10) : null;
      if (start && end && start <= tomorrowStr && end >= tomorrowStr) {
        count++;
      }
    }
    return count;
  }, [state.functions, nextWeekFunctions]);

  // Compute current week's Monday immediately based on offset
  const currentWeekInfo = useMemo(() => getWeekDetails(state.weekOffset), [state.weekOffset]);
  const weekStartDate = currentWeekInfo.monday;

  // Filter functions for the week grid based on settings & interval rules
  const gridFunctions = useMemo(() => {
    const showUnscheduled = Boolean(settings?.showUnscheduledInGrid);
    return state.functions.filter(f => {
      if (!f.isUnscheduled) return true;
      // If unscheduled:
      // 1. Must be enabled by user setting/toggle
      // 2. Must be within an interval timeframe (never show in grid if no interval)
      return showUnscheduled && Boolean(f.hasIntervalDuration);
    });
  }, [state.functions, settings?.showUnscheduledInGrid]);

  // Combined deduplicated functions across all rolling weeks for Whiteboard view
  const whiteboardFunctions = useMemo(() => {
    const showUnscheduled = Boolean(settings?.showUnscheduledInGrid);
    const seen = new Map();

    for (const wk of requiredRollingWeeks) {
      const sourceList =
        wk === currentWeekInfo.weekStr && state.functions.length > 0
          ? state.functions
          : (rollingWeeksFunctions[wk] || []);

      for (const f of sourceList) {
        if (!f || !f.id) continue;
        if (f.isUnscheduled && !(showUnscheduled && Boolean(f.hasIntervalDuration))) {
          continue;
        }
        // Prefer the active week's live state if duplicate across week boundaries
        if (!seen.has(f.id) || wk === currentWeekInfo.weekStr) {
          seen.set(f.id, f);
        }
      }
    }

    return Array.from(seen.values());
  }, [requiredRollingWeeks, rollingWeeksFunctions, state.functions, currentWeekInfo.weekStr, settings?.showUnscheduledInGrid]);

  return (
    <div className="h-screen w-screen overflow-hidden p-4 flex flex-col gap-3">
      {/* Header */}
      <Header
        currentView={currentView}
        onViewChange={setCurrentView}
        officeMode={officeMode}
        onOfficeModeChange={setOfficeMode}
        warehouseAlertCount={
          (warehouseData?.stats?.toPackTodayCount || 0) +
          (warehouseData?.stats?.returnsOverdueCount || 0) +
          (warehouseData?.stats?.uncheckedCount || 0)
        }
        weekStart={weekStartDate}
        onWeekChange={handleWeekChange}
        onResetWeek={handleResetWeek}
        isCurrentWeek={state.weekOffset === getDefaultWeekOffset()}
        isWeekLoading={state.isLoading || state.isBackgroundSyncing || (officeMode === 'whiteboard' && rollingLoadingWeeks.length > 0)}
        onCreateMeeting={() => setIsMeetingModalOpen(true)}
        pendingSyncCount={state.pendingRentmanSync?.length || 0}
        onOpenSyncModal={() => setIsSyncModalOpen(true)}
        showUnscheduledInGrid={Boolean(settings?.showUnscheduledInGrid)}
        onToggleUnscheduledInGrid={handleToggleUnscheduledInGrid}
        unscheduledCount={state.unscheduledFunctions?.length || 0}
        onOpenSettings={() => setIsSettingsModalOpen(true)}
        onEnterSleep={() => {
          forceSleepRef.current = true;
          setScreensaverActive(true);
        }}
        isOffline={Boolean(state.isOffline || state.error)}
        lastUpdated={state.lastUpdated}
      />

      {/* Red Alert Banner if offline, network error occurs, or stale fallback is displayed */}
      {(state.error || state.isOffline) && (
        <div className="bg-red-950/85 border-2 border-red-500/60 text-red-100 px-4 py-3 rounded-2xl flex items-center justify-between text-sm backdrop-blur-md shadow-[0_0_25px_rgba(239,68,68,0.35)] shrink-0 gap-4 transition-all">
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="relative flex h-3.5 w-3.5 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3.5 w-3.5 bg-red-500 shadow-sm"></span>
            </span>
            <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 min-w-0">
              <div className="flex items-center gap-2">
                <svg className="w-4 h-4 text-red-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.828-2.828m2.828 2.828L3 3m15.364 2.636A9 9 0 005.636 5.636m12.728 0L3 21" />
                </svg>
                <span className="font-bold text-sm tracking-wide text-white">
                  Internetproblem / Ingen anslutning
                </span>
              </div>
              <span className="hidden sm:inline text-red-400/60">•</span>
              <span className="text-red-200 text-xs font-medium">
                Behåller tidigare vy — visar sparad data från{' '}
                <strong className="text-white underline decoration-red-400/50 underline-offset-2">
                  {formatDataTimestamp(state.lastUpdated)}
                </strong>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            {retryCountdown !== null && (
              <span className="text-red-200/90 text-xs font-mono bg-black/40 px-2.5 py-1 rounded-lg border border-red-500/30">
                Återansluter om {retryCountdown}s...
              </span>
            )}
            <button
              onClick={() => {
                fetchData(true);
                if (currentView === 'warehouse') fetchWarehouseData(true);
                if (currentView === 'office' && officeMode === 'whiteboard') {
                  fetchRollingWeeks(requiredRollingWeeks, true);
                }
              }}
              className="px-4 py-1.5 bg-red-600 hover:bg-red-500 active:scale-95 text-white font-bold rounded-xl text-xs transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Återanslut nu
            </button>
          </div>
        </div>
      )}

      {/* Main content: Office View OR Warehouse View */}
      {currentView === 'office' ? (
        <div className="flex-1 flex gap-3 min-h-0">
          {/* Week Grid with immediate skeleton loader */}
          <div className="flex-1 min-w-0">
            {state.error && state.functions.length === 0 ? (
              <div className="h-full flex items-center justify-center">
                <div className="text-center glass-panel p-8 max-w-md">
                  <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-red-500/20 text-red-400 flex items-center justify-center text-xl">
                    ⚠️
                  </div>
                  <p className="text-red-400 text-xl font-semibold mb-2">Kunde inte ansluta till Rentman</p>
                  <p className="text-white/50 text-sm mb-4">{state.error}</p>
                  {retryCountdown !== null && (
                    <p className="text-blue-400 text-xs font-mono mb-4 animate-pulse">
                      Återansluter automatiskt om {retryCountdown} sekunder...
                    </p>
                  )}
                  <button
                    onClick={() => fetchData(true)}
                    className="touch-interactive px-6 py-3 bg-blue-600 hover:bg-blue-500 active:scale-95 rounded-xl font-medium transition-all shadow-lg"
                  >
                    Försök nu
                  </button>
                </div>
              </div>
            ) : officeMode === 'whiteboard' ? (
              <WhiteboardView
                functions={whiteboardFunctions}
                startOffsetDays={wbStartOffsetDays}
                weeksForward={wbWeeksForward}
                loadingWeekStrs={rollingLoadingWeeks}
                onLoadEarlier={handleLoadEarlierDays}
                onLoadMore={handleLoadMoreWeeks}
                onResetRange={handleResetWhiteboardRange}
                onFunctionClick={handleFunctionClick}
                isInitialLoading={state.isLoading && whiteboardFunctions.length === 0}
              />
            ) : (
              <WeekGrid
                functions={gridFunctions}
                weekStart={weekStartDate}
                isLoading={state.isLoading}
                onFunctionClick={handleFunctionClick}
              />
            )}
          </div>

          {/* Task Sidebar & Action Buttons */}
          <div className="w-[450px] flex-shrink-0 flex flex-col gap-3">
            <div className="flex-1 min-h-0">
              <TaskSidebar 
                tasks={state.tasks} 
                unscheduledFunctions={state.unscheduledFunctions || []}
                onTaskClick={handleTaskClick} 
                onCreateTask={handleCreateTask} 
                onFunctionClick={handleFunctionClick}
                onToggleTaskComplete={handleToggleTaskComplete}
              />
            </div>
            <div className="flex gap-3 pr-10">
              <button
                onClick={() => setIsSettingsModalOpen(true)}
                className="flex-1 bg-white/5 hover:bg-white/10 active:scale-95 transition-all p-3.5 rounded-2xl border border-white/10 flex items-center justify-center gap-2 text-white font-medium shadow-sm"
              >
                <svg className="w-5 h-5 text-white/70" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                Inställningar
              </button>
              <button
                onClick={() => {
                  forceSleepRef.current = true;
                  setScreensaverActive(true);
                }}
                className="flex-1 bg-white/5 hover:bg-white/10 active:scale-95 transition-all p-3.5 rounded-2xl border border-white/10 flex items-center justify-center gap-2 text-white font-medium shadow-sm"
              >
                <svg className="w-5 h-5 text-indigo-300" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z"></path></svg>
                Sovläge
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <WarehouseView
            warehouseData={warehouseData}
            isLoading={isWarehouseLoading}
            error={warehouseError}
            onRefresh={() => fetchWarehouseData(true)}
            onTogglePack={handleTogglePack}
            onToggleReturn={handleToggleReturn}
            onToggleRepairTested={handleToggleRepairTested}
            onReportLostEquipment={handleReportLostEquipment}
            onResolveLostEquipment={handleResolveLostEquipment}
            onDeleteLostEquipment={handleDeleteLostEquipment}
            onOpenTaskModal={handleTaskClick}
            onToggleTaskComplete={handleToggleTaskComplete}
            onAddQuickNote={handleAddQuickNote}
            onToggleQuickNote={handleToggleQuickNote}
            onDeleteQuickNote={handleDeleteQuickNote}
            onOpenSettings={() => setIsSettingsModalOpen(true)}
            onEnterSleep={() => {
              forceSleepRef.current = true;
              setScreensaverActive(true);
            }}
          />
        </div>
      )}

      {/* Assignment Modal */}
      {state.selectedFunction && (
        <AssignmentModal
          func={state.selectedFunction}
          crew={state.crew}
          onAssign={handleAssign}
          onUnassign={handleUnassign}
          onEditMeeting={(meeting) => {
            dispatch({ type: 'CLOSE_MODAL' });
            setEditingMeeting(meeting);
            setIsMeetingModalOpen(true);
          }}
          onDeleteMeeting={handleDeleteMeeting}
          onClose={() => dispatch({ type: 'CLOSE_MODAL' })}
        />
      )}

      {/* Task Modal */}
      {state.isTaskModalOpen && (
        <TaskModal
          task={state.selectedTask}
          crew={state.crew}
          onClose={() => dispatch({ type: 'CLOSE_TASK_MODAL' })}
          onSave={handleSaveTask}
          onAssign={handleTaskAssign}
          onUnassignCrew={handleTaskUnassign}
        />
      )}

      {/* Meeting Modal */}
      {isMeetingModalOpen && (
        <MeetingModal
          meeting={editingMeeting}
          crew={state.crew}
          onClose={() => {
            setIsMeetingModalOpen(false);
            setEditingMeeting(null);
          }}
          onSave={handleSaveMeeting}
          onDelete={handleDeleteMeeting}
        />
      )}

      {/* Settings Modal */}
      {isSettingsModalOpen && (
        <SettingsModal
          currentSettings={settings}
          onSave={handleSaveSettings}
          onClose={() => setIsSettingsModalOpen(false)}
        />
      )}

      {/* Rentman Sync Checklist Modal */}
      {isSyncModalOpen && (
        <RentmanSyncModal
          pendingList={state.pendingRentmanSync || []}
          onDismiss={async (localId) => {
            await handleUnassign(localId);
            fetchData();
          }}
          onUnassign={async (localId, isApp, fnId, crewId) => {
            await handleUnassign(localId, isApp, fnId, crewId);
            fetchData();
          }}
          onClose={() => setIsSyncModalOpen(false)}
        />
      )}

      {/* Screensaver */}
      <Screensaver
        isActive={screensaverActive}
        onWake={handleWake}
        nextDayEventCount={tomorrowEventCount}
      />
    </div>
  );
}
