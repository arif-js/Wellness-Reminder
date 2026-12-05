import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Check,
  ChevronRight,
  Clock3,
  Droplets,
  Footprints,
  Pause,
  Play,
  Power,
  RotateCcw,
  Settings2,
  SkipForward,
  StretchHorizontal,
  SunMedium,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react';

import {
  DEFAULT_SETTINGS,
  DESCRIPTIONS,
  EMPTY_PROGRESS,
  GOAL_OPTIONS,
  INTERVAL_OPTIONS,
  LABELS,
  PROGRESS_KEY_BY_KIND,
  REMINDER_ORDER,
  SESSION_OPTIONS,
  SNOOZE_OPTIONS,
  type ProgressKey,
  type ReminderKind,
  type SchedulerAction,
  type SettingsState,
  type StoreState,
} from './config';
import { desktop } from '@/lib/desktop';
import { loadPersisted, savePersisted, type PersistedState } from '@/lib/storage';

interface OverlayState {
  kind: ReminderKind;
  source: 'reminder' | 'session';
}

/** Local calendar date — the day rolls over at the user's midnight, not UTC. */
function dayKey(date = new Date()) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

// Mirrors OVERDUE_GRACE_MS in electron/scheduler.cjs: a reminder that fires
// more than this late did so because the machine or tab was asleep, not because
// of timer drift, and is dropped rather than shown stale.
const OVERDUE_GRACE_MS = 2 * 60 * 1000;

function intervalFor(settings: SettingsState, kind: ReminderKind) {
  const minutes = kind === 'hydration'
    ? settings.hydrationInterval
    : kind === 'movement'
      ? settings.movementInterval
      : settings.stretchInterval;
  return minutes * 60 * 1000;
}

function nextKind(kind: ReminderKind): ReminderKind {
  return REMINDER_ORDER[(REMINDER_ORDER.indexOf(kind) + 1) % REMINDER_ORDER.length];
}

function makeDefaultStore(settings: SettingsState = DEFAULT_SETTINGS): StoreState {
  const sessionSeconds = settings.sessionMinutes * 60;
  const firstKind = REMINDER_ORDER[0];
  return {
    day: dayKey(),
    today: { ...EMPTY_PROGRESS },
    settings,
    nextReminder: scheduleAt(settings, firstKind, Date.now() + intervalFor(settings, firstKind)),
    session: {
      running: false,
      totalSeconds: sessionSeconds,
      remainingSeconds: sessionSeconds,
    },
  };
}

/** Folds whatever survived the last launch onto a fresh default store. */
function mergeStored(saved: Partial<PersistedState> | null): StoreState {
  const settings: SettingsState = {
    ...DEFAULT_SETTINGS,
    ...saved?.settings,
    goals: { ...DEFAULT_SETTINGS.goals, ...saved?.settings?.goals },
  };
  const fresh = makeDefaultStore(settings);
  // Anything not stamped with today is dropped; only the settings carry over.
  if (!saved || saved.day !== dayKey()) return fresh;
  return {
    ...fresh,
    day: saved.day,
    today: {
      hydration: saved.today?.hydration ?? EMPTY_PROGRESS.hydration,
      movements: saved.today?.movements ?? EMPTY_PROGRESS.movements,
      stretches: saved.today?.stretches ?? EMPTY_PROGRESS.stretches,
    },
    nextReminder: saved.nextReminder ?? fresh.nextReminder,
  };
}

/**
 * On the desktop build this goes through the main process, which is what makes
 * macOS raise its own permission prompt. In a browser it falls back to the
 * Notification API, which needs permission granted first.
 */
function pushNotification(title: string, body: string) {
  if (desktop?.notify) {
    void desktop.notify({ title, body });
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    new Notification(title, { body, tag: 'wellness-reminder' });
  }
}

function formatSession(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60).toString().padStart(2, '0');
  const remainder = (safe % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function formatUntil(milliseconds: number) {
  if (milliseconds <= 30_000) return 'now';
  const minutes = Math.ceil(milliseconds / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder ? `in ${hours}h ${remainder}m` : `in ${hours} hr`;
}

function formatTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function timeInMinutes(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesOfDay(timestamp: number) {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
}

function isQuietTime(timestamp: number, start: string, end: string) {
  const current = minutesOfDay(timestamp);
  const quietStart = timeInMinutes(start);
  const quietEnd = timeInMinutes(end);
  return quietStart < quietEnd
    ? current >= quietStart && current < quietEnd
    : current >= quietStart || current < quietEnd;
}

/**
 * Mirrors `advanceReminder` in electron/scheduler.cjs. A reminder due inside
 * quiet hours is dropped, never deferred to the end of quiet hours, so nothing
 * accumulates overnight and arrives in a burst when quiet hours lift.
 */
function advanceReminder(settings: SettingsState, firedKind: ReminderKind, from: number) {
  let kind = nextKind(firedKind);
  let dueAt = from + intervalFor(settings, kind);

  for (let guard = 0; guard < 500; guard += 1) {
    if (!isQuietTime(dueAt, settings.quietStart, settings.quietEnd)) break;
    kind = nextKind(kind);
    dueAt += intervalFor(settings, kind);
  }

  return { kind, dueAt };
}

/** Mirrors `scheduleAt` in electron/scheduler.cjs. */
function scheduleAt(settings: SettingsState, kind: ReminderKind, dueAt: number) {
  if (!isQuietTime(dueAt, settings.quietStart, settings.quietEnd)) return { kind, dueAt };
  return advanceReminder(settings, kind, dueAt);
}

function ProgressCard({
  icon: Icon,
  tone,
  label,
  description,
  value,
  goal,
  actionLabel,
  onAction,
}: {
  icon: LucideIcon;
  tone: 'water' | 'movement' | 'stretch';
  label: string;
  description: string;
  value: number;
  goal: number;
  actionLabel: string;
  onAction: () => void;
}) {
  const percentage = goal > 0 ? Math.min(100, Math.round((value / goal) * 100)) : 0;
  return (
    <article className="card progress-card" data-testid={`card-progress-${tone}`}>
      <div className={`progress-symbol ${tone}`}><Icon size={18} strokeWidth={1.8} /></div>
      <div>
        <h2 className="card-title">{label}</h2>
        <p className="card-subtitle">{description}</p>
      </div>
      <div className="progress-value" data-testid={`status-progress-${tone}`}>
        {value}<span> / {goal}</span>
      </div>
      <div className="bar" aria-label={`${percentage}% complete`}>
        <div className={`bar-fill ${tone}`} style={{ width: `${percentage}%` }} />
      </div>
      <button className="progress-action inline-flex items-center gap-1" onClick={onAction} data-testid={`button-log-${tone}`}>
        {actionLabel} <ChevronRight size={13} />
      </button>
    </article>
  );
}

// ─── Desktop mode: dispatch to main process ──────────────────────────────────

function useDesktopDispatch() {
  return useCallback((action: SchedulerAction) => {
    if (desktop?.dispatch) {
      void desktop.dispatch(action);
    }
  }, []);
}

// ─── The App ─────────────────────────────────────────────────────────────────

function App() {
  const isDesktop = Boolean(desktop?.getState);
  const dispatchToMain = useDesktopDispatch();

  const [data, setData] = useState<StoreState>(() => makeDefaultStore());
  const [hydrated, setHydrated] = useState(false);
  const [storePath, setStorePath] = useState<string | null>(null);
  const [view, setView] = useState<'today' | 'settings'>('today');
  const [now, setNow] = useState(() => Date.now());
  const [overlay, setOverlay] = useState<OverlayState | null>(null);
  const [webPermission, setWebPermission] = useState<NotificationPermission | 'unsupported'>(
    () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission),
  );
  const reminderFiredAt = useRef<number | null>(null);
  const sessionFinished = useRef(false);

  const goals = data.settings.goals;
  const notificationChannel: 'desktop' | 'web' | 'unsupported' = desktop?.notificationsSupported
    ? 'desktop'
    : webPermission === 'unsupported'
      ? 'unsupported'
      : 'web';

  const dateLabel = useMemo(
    () => new Date(now).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }),
    [now],
  );
  const greeting = useMemo(() => {
    const hour = new Date(now).getHours();
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  }, [now]);
  const reminderIn = data.nextReminder.dueAt - now;
  const completedCount = data.today.hydration + data.today.movements + data.today.stretches;
  const overallGoal = goals.hydration + goals.movements + goals.stretches;

  // ─── Desktop mode: subscribe to main-process state pushes ────────────────

  useEffect(() => {
    if (!isDesktop) return;

    let cancelled = false;

    // Load initial state from the scheduler
    void desktop!.getState().then((state) => {
      if (cancelled || !state) return;
      setData(state);
      setHydrated(true);

      // Check for pending overlay from main process
      const pending = (state as StoreState & { pendingOverlay?: OverlayState | null }).pendingOverlay;
      if (pending) {
        setOverlay(pending);
      }
    });

    // Subscribe to state pushes
    const unsubscribe = desktop!.onStateUpdate((state) => {
      if (cancelled) return;
      setData(state);

      // Check for pending overlay from main process
      const pending = (state as StoreState & { pendingOverlay?: OverlayState | null }).pendingOverlay;
      if (pending) {
        setOverlay(pending);
      }
    });

    void desktop?.storePath().then((value) => {
      if (!cancelled) setStorePath(value);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isDesktop]);

  // ─── Browser fallback mode: local state management ───────────────────────

  // Load persisted state (browser only)
  useEffect(() => {
    if (isDesktop) return;
    let cancelled = false;
    void loadPersisted(dayKey()).then((saved) => {
      if (cancelled) return;
      setData(mergeStored(saved));
      setHydrated(true);
    });
    return () => { cancelled = true; };
  }, [isDesktop]);

  // Persist state (browser only)
  const persistable = useMemo(
    () => JSON.stringify({
      day: data.day,
      today: data.today,
      nextReminder: data.nextReminder,
      settings: data.settings,
    }),
    [data.day, data.today, data.nextReminder, data.settings],
  );

  useEffect(() => {
    if (isDesktop || !hydrated) return;
    void savePersisted(JSON.parse(persistable) as PersistedState);
  }, [persistable, hydrated, isDesktop]);

  // Tick `now` for display (both modes)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Midnight rollover (browser only — main process handles this in desktop mode)
  useEffect(() => {
    if (isDesktop) return;
    const today = dayKey(new Date(now));
    if (data.day === today) return;
    reminderFiredAt.current = null;
    sessionFinished.current = false;
    setOverlay(null);
    setData((current) => ({
      ...current,
      day: dayKey(),
      today: { ...EMPTY_PROGRESS },
    }));
  }, [now, data.day, isDesktop]);

  // Session timer (browser only)
  useEffect(() => {
    if (isDesktop) return;
    if (!data.session.running || !data.session.startedAt) return undefined;
    const timer = window.setInterval(() => {
      setData((current) => {
        if (!current.session.running || !current.session.startedAt) return current;
        const elapsed = Math.floor((Date.now() - current.session.startedAt) / 1000);
        const remaining = current.session.totalSeconds - elapsed;
        if (remaining <= 0) {
          if (!sessionFinished.current) {
            sessionFinished.current = true;
            setOverlay({ kind: 'movement', source: 'session' });
            if (current.settings.notifications) {
              pushNotification(
                'Focus session complete · Wellness Reminder',
                'Time to step away for a moment.',
              );
            }
          }
          return {
            ...current,
            session: { ...current.session, running: false, remainingSeconds: 0 },
          };
        }
        return { ...current, session: { ...current.session, remainingSeconds: remaining } };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [data.session.running, data.session.startedAt, isDesktop]);

  // Reminder firing (browser only)
  useEffect(() => {
    if (isDesktop) return;
    if (overlay || now < data.nextReminder.dueAt || reminderFiredAt.current === data.nextReminder.dueAt) return;
    // Dropped, not deferred: a reminder due inside quiet hours, or one whose
    // moment passed while the tab was asleep, is skipped without any notice.
    const isQuiet = isQuietTime(now, data.settings.quietStart, data.settings.quietEnd);
    const isOverdue = now - data.nextReminder.dueAt > OVERDUE_GRACE_MS;
    if (isQuiet || isOverdue) {
      setData((current) => ({
        ...current,
        nextReminder: advanceReminder(current.settings, current.nextReminder.kind, now),
      }));
      return;
    }
    reminderFiredAt.current = data.nextReminder.dueAt;
    setOverlay({ kind: data.nextReminder.kind, source: 'reminder' });
    if (data.settings.notifications) {
      pushNotification(
        `${LABELS[data.nextReminder.kind]} · Wellness Reminder`,
        DESCRIPTIONS[data.nextReminder.kind],
      );
    }
  }, [data.nextReminder, data.settings, now, overlay, isDesktop]);

  // ─── Actions ─────────────────────────────────────────────────────────────

  const logProgress = (kind: ReminderKind) => {
    if (isDesktop) {
      dispatchToMain({ type: 'log', kind });
      setOverlay(null);
      return;
    }
    const key: ProgressKey = PROGRESS_KEY_BY_KIND[kind];
    setData((current) => {
      const nextReminder = current.nextReminder.kind === kind
        ? advanceReminder(current.settings, kind, Date.now())
        : current.nextReminder;
      return {
        ...current,
        // The goal caps the displayed count, not the reminders — nudges keep
        // coming for the rest of the day once the target is met.
        today: {
          ...current.today,
          [key]: Math.min(current.settings.goals[key], current.today[key] + 1),
        },
        nextReminder,
      };
    });
    reminderFiredAt.current = null;
    setOverlay(null);
  };

  const skipReminder = () => {
    if (isDesktop) {
      dispatchToMain({ type: 'skip' });
      setOverlay(null);
      return;
    }
    setData((current) => ({
      ...current,
      nextReminder: advanceReminder(current.settings, current.nextReminder.kind, Date.now()),
    }));
    reminderFiredAt.current = null;
    setOverlay(null);
  };

  const snoozeReminder = () => {
    if (isDesktop) {
      dispatchToMain({ type: 'snooze' });
      setOverlay(null);
      return;
    }
    setData((current) => ({
      ...current,
      nextReminder: scheduleAt(
        current.settings,
        current.nextReminder.kind,
        Date.now() + current.settings.snoozeMinutes * 60 * 1000,
      ),
    }));
    reminderFiredAt.current = null;
    setOverlay(null);
  };

  const toggleSession = () => {
    if (isDesktop) {
      dispatchToMain({ type: 'toggle-session' });
      return;
    }
    setData((current) => {
      if (current.session.running && current.session.startedAt) {
        const elapsed = Math.floor((Date.now() - current.session.startedAt) / 1000);
        return {
          ...current,
          session: {
            ...current.session,
            running: false,
            remainingSeconds: Math.max(0, current.session.totalSeconds - elapsed),
          },
        };
      }
      sessionFinished.current = false;
      const remaining = current.session.remainingSeconds || current.session.totalSeconds;
      return {
        ...current,
        session: {
          ...current.session,
          running: true,
          startedAt: Date.now() - (current.session.totalSeconds - remaining) * 1000,
          remainingSeconds: remaining,
        },
      };
    });
  };

  const resetSession = () => {
    if (isDesktop) {
      dispatchToMain({ type: 'reset-session' });
      return;
    }
    sessionFinished.current = false;
    setData((current) => ({
      ...current,
      session: {
        ...current.session,
        running: false,
        remainingSeconds: current.session.totalSeconds,
        startedAt: undefined,
      },
    }));
  };

  const requestNotifications = async () => {
    if (isDesktop) {
      dispatchToMain({ type: 'request-notifications' });
      return;
    }
    if (notificationChannel === 'unsupported') {
      setData((current) => ({ ...current, settings: { ...current.settings, notifications: false } }));
      return;
    }
    if (data.settings.notifications) {
      setData((current) => ({ ...current, settings: { ...current.settings, notifications: false } }));
      return;
    }
    if (notificationChannel === 'desktop') {
      const delivered = await desktop!.notify!({
        title: 'Wellness Reminder',
        body: 'Notifications are on. Your next nudge will arrive here.',
      });
      setData((current) => ({
        ...current,
        settings: { ...current.settings, notifications: delivered },
      }));
      return;
    }
    const permission = Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;
    setWebPermission(permission);
    setData((current) => ({
      ...current,
      settings: { ...current.settings, notifications: permission === 'granted' },
    }));
  };

  const updateSetting = <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => {
    if (isDesktop) {
      dispatchToMain({ type: 'update-setting', key, value });
      return;
    }
    setData((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  };

  const updateInterval = (
    key: 'hydrationInterval' | 'movementInterval' | 'stretchInterval',
    minutes: number,
  ) => {
    if (isDesktop) {
      dispatchToMain({ type: 'update-interval', key, minutes });
      return;
    }
    setData((current) => {
      const settings = { ...current.settings, [key]: minutes };
      const affects: Record<typeof key, ReminderKind> = {
        hydrationInterval: 'hydration',
        movementInterval: 'movement',
        stretchInterval: 'stretch',
      };
      const pending = affects[key] === current.nextReminder.kind
        ? { ...current.nextReminder, dueAt: Date.now() + minutes * 60 * 1000 }
        : current.nextReminder;
      return { ...current, settings, nextReminder: pending };
    });
    reminderFiredAt.current = null;
  };

  const updateSessionMinutes = (minutes: number) => {
    if (isDesktop) {
      dispatchToMain({ type: 'update-session-minutes', minutes });
      return;
    }
    setData((current) => ({
      ...current,
      settings: { ...current.settings, sessionMinutes: minutes },
      session: current.session.running
        ? current.session
        : {
          running: false,
          totalSeconds: minutes * 60,
          remainingSeconds: minutes * 60,
          startedAt: undefined,
        },
    }));
  };

  const updateGoal = (key: ProgressKey, value: number) => {
    if (isDesktop) {
      dispatchToMain({ type: 'update-goal', key, value });
      return;
    }
    setData((current) => ({
      ...current,
      settings: { ...current.settings, goals: { ...current.settings.goals, [key]: value } },
      today: { ...current.today, [key]: Math.min(current.today[key], value) },
    }));
  };

  const progressItems = [
    { icon: Droplets, tone: 'water' as const, label: 'Hydration', description: 'Glasses of water', value: data.today.hydration, goal: goals.hydration, actionLabel: 'Log a glass', kind: 'hydration' as ReminderKind },
    { icon: Footprints, tone: 'movement' as const, label: 'Movement', description: 'Breaks away from your chair', value: data.today.movements, goal: goals.movements, actionLabel: 'Mark a break', kind: 'movement' as ReminderKind },
    { icon: StretchHorizontal, tone: 'stretch' as const, label: 'Stretch', description: 'Small resets for your body', value: data.today.stretches, goal: goals.stretches, actionLabel: 'Mark complete', kind: 'stretch' as ReminderKind },
  ];

  const notificationHint = notificationChannel === 'unsupported'
    ? 'This device cannot show notifications.'
    : notificationChannel === 'desktop'
      ? 'macOS will ask for permission the first time you turn this on.'
      : webPermission === 'denied'
        ? 'Notifications are blocked in browser settings.'
        : 'Only used while this page is open.';

  // A blank frame beats flashing default settings over the saved ones.
  if (!hydrated) return <div className="app-shell is-loading" aria-busy="true" />;

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="sidebar-top">
          <div className="flex items-center gap-3">
            <div className="brand-mark" aria-hidden="true" />
            <div>
              <div className="brand-wordmark">Wellness Reminder</div>
              <div className="brand-kicker">a kinder workday</div>
            </div>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Primary navigation">
          <button
            className={`nav-button ${view === 'today' ? 'is-active' : ''}`}
            onClick={() => setView('today')}
            data-testid="button-nav-today"
          >
            <SunMedium size={17} /><span className="nav-label">Today</span>
          </button>
          <button
            className={`nav-button ${view === 'settings' ? 'is-active' : ''}`}
            onClick={() => setView('settings')}
            data-testid="button-nav-settings"
          >
            <Settings2 size={17} /><span className="nav-label">Settings</span>
          </button>
        </nav>

      </aside>

      <main className="app-main">
        <div className="main-wrap">
          <header className="topbar">
            <div className="mobile-brand">
              <div className="brand-mark" aria-hidden="true" />
              <span className="brand-wordmark">Wellness Reminder</span>
            </div>
            <div>
              <div className="eyebrow" data-testid="text-current-date">{dateLabel}</div>
            </div>
            <div className="topbar-actions">
              <button className="icon-button" onClick={() => setView('settings')} aria-label="Open settings" data-testid="button-open-settings">
                <Settings2 size={17} />
              </button>
            </div>
          </header>

          {view === 'today' ? (
            <>
              <section className="hero-row">
                <div>
                  <h1 data-testid="text-greeting">{greeting}{data.settings.displayName ? <>, <em>{data.settings.displayName}.</em></> : '.'}</h1>
                </div>
              </section>

              <div className="dashboard-grid">
                <div className="stack">
                  <section className="card session-card" data-testid="card-work-session">
                    <div className="session-top">
                      <div className="card-header">
                        <div>
                          <div className="eyebrow"><Clock3 size={12} className="inline mr-1" /> Focus session</div>
                          <h2 className="card-title mt-2 text-[20px]">Make some good progress.</h2>
                          <p className="card-subtitle">{data.session.running ? 'Your next pause is already on its way.' : `A ${data.settings.sessionMinutes} minute container for focused work.`}</p>
                        </div>
                      </div>
                    </div>
                    <div className="session-body">
                      <div>
                        <div className="session-time" data-testid="status-session-countdown">{formatSession(data.session.remainingSeconds)}</div>
                        <div className="session-state">{data.session.running ? 'In progress · stay with it' : data.session.remainingSeconds === data.session.totalSeconds ? 'Ready when you are' : 'Paused · take your time'}</div>
                      </div>
                      <div className="session-actions">
                        <button className="primary-button" onClick={toggleSession} data-testid="button-toggle-session">
                          {data.session.running ? <Pause size={14} /> : <Play size={14} />}
                          {data.session.running ? 'Pause session' : 'Start session'}
                        </button>
                        <button className="ghost-button" onClick={resetSession} aria-label="Reset work session" data-testid="button-reset-session">
                          <RotateCcw size={14} /> Reset
                        </button>
                      </div>
                    </div>
                  </section>

                  <section className="progress-grid" aria-label="Today's progress">
                    {progressItems.map((item) => (
                      <ProgressCard
                        key={item.kind}
                        icon={item.icon}
                        tone={item.tone}
                        label={item.label}
                        description={item.description}
                        value={item.value}
                        goal={item.goal}
                        actionLabel={item.actionLabel}
                        onAction={() => logProgress(item.kind)}
                      />
                    ))}
                  </section>
                </div>

                <div className="stack">
                  <section className="card next-card" data-testid="card-next-reminder">
                    <div className="card-header">
                      <div>
                        <div className="eyebrow">Coming up</div>
                        <h2 className="card-title mt-2">A small nudge, soon.</h2>
                      </div>
                      <Bell size={17} className="reminder-bell" />
                    </div>
                    <div className="next-row">
                      <div className="flex items-center gap-3">
                        <div className="reminder-icon">
                          {data.nextReminder.kind === 'hydration' ? <Droplets size={19} /> : data.nextReminder.kind === 'movement' ? <Footprints size={19} /> : <StretchHorizontal size={19} />}
                        </div>
                        <div>
                          <div className="next-kind" data-testid="text-next-reminder">{LABELS[data.nextReminder.kind]}</div>
                          <div className="next-when">around {formatTime(data.nextReminder.dueAt)}</div>
                        </div>
                      </div>
                      <div className="countdown" data-testid="status-reminder-countdown">{formatUntil(reminderIn)}</div>
                    </div>
                    <hr className="card-divider" />
                    <div className="subtle-actions">
                      <button className="text-button" onClick={snoozeReminder} data-testid="button-snooze-reminder">Snooze {data.settings.snoozeMinutes} min</button>
                      <button className="text-button" onClick={skipReminder} data-testid="button-skip-reminder">Skip <SkipForward size={12} className="inline ml-1" /></button>
                    </div>
                  </section>

                  <section className="card daily-card" data-testid="card-daily-rhythm">
                    <div className="card-header">
                      <div>
                        <div className="eyebrow">Your rhythm</div>
                        <h2 className="card-title mt-2">Keep it kind.</h2>
                      </div>
                      <div className="daily-score" data-testid="status-daily-score">{completedCount} / {overallGoal}</div>
                    </div>
                    <div className="daily-list">
                      {progressItems.map((item) => {
                        const done = item.value >= item.goal;
                        return (
                          <div className="daily-row" key={`daily-${item.kind}`}>
                            <button className={`mini-check ${done ? 'is-done' : ''}`} onClick={() => logProgress(item.kind)} aria-label={`Log ${item.label}`} data-testid={`button-check-${item.kind}`}>
                              {done && <Check size={14} />}
                            </button>
                            <div><strong>{item.label}</strong><small>{done ? 'That one is complete for today.' : `${item.goal - item.value} more to feel the difference.`}</small></div>
                            <span className="daily-score">{item.value}/{item.goal}</span>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                </div>
              </div>
            </>
          ) : (
            <section className="settings-panel">
              <div className="settings-heading">
                <div className="eyebrow">Make it yours</div>
                <h1>Set a rhythm that <em>fits.</em></h1>
                <p>Choose the pace that supports your workday. Wellness Reminder stays quiet when you ask it to.</p>
              </div>

              <section className="card settings-section" data-testid="card-profile-settings">
                <h2>Your name</h2>
                <p>Use the name you would like to see on your daily dashboard.</p>
                <div className="setting-row">
                  <label htmlFor="displayName">Display name<small>This stays on this device.</small></label>
                  <input
                    id="displayName"
                    className="text-control"
                    type="text"
                    value={data.settings.displayName}
                    maxLength={32}
                    onChange={(event) => updateSetting('displayName', event.target.value)}
                    placeholder="Your name"
                    data-testid="input-display-name"
                  />
                </div>
              </section>

              <section className="card settings-section" data-testid="card-reminder-settings">
                <h2>Reminder rhythm</h2>
                <p>How often should each kind of pause come your way?</p>
                {([
                  ['hydrationInterval', 'Hydration', 'A glass of water goes a long way.'],
                  ['movementInterval', 'Movement breaks', 'A change of posture and place.'],
                  ['stretchInterval', 'Stretch resets', 'A little space for your shoulders.'],
                ] as const).map(([key, label, description]) => (
                  <div className="setting-row" key={key}>
                    <label htmlFor={key}>{label}<small>{description}</small></label>
                    <select id={key} className="select-control" value={data.settings[key]} onChange={(event) => updateInterval(key, Number(event.target.value))} data-testid={`select-${key}`}>
                      {INTERVAL_OPTIONS.map((minutes) => <option value={minutes} key={minutes}>{minutes} minutes</option>)}
                    </select>
                  </div>
                ))}
                <div className="setting-row">
                  <label htmlFor="snoozeMinutes">Snooze length<small>How long a nudge waits when you postpone it.</small></label>
                  <select id="snoozeMinutes" className="select-control" value={data.settings.snoozeMinutes} onChange={(event) => updateSetting('snoozeMinutes', Number(event.target.value))} data-testid="select-snooze-minutes">
                    {SNOOZE_OPTIONS.map((minutes) => <option value={minutes} key={minutes}>{minutes} minutes</option>)}
                  </select>
                </div>
              </section>

              <section className="card settings-section" data-testid="card-goal-settings">
                <h2>Today's goals</h2>
                <p>Counts reset on their own each morning, so these are just for today.</p>
                {([
                  ['hydration', 'Glasses of water', 'What a full day of hydration looks like.'],
                  ['movements', 'Movement breaks', 'Times you step away from your chair.'],
                  ['stretches', 'Stretch resets', 'Small resets for your body.'],
                ] as const).map(([key, label, description]) => (
                  <div className="setting-row" key={key}>
                    <label htmlFor={`goal-${key}`}>{label}<small>{description}</small></label>
                    <select id={`goal-${key}`} className="select-control" value={goals[key]} onChange={(event) => updateGoal(key, Number(event.target.value))} data-testid={`select-goal-${key}`}>
                      {GOAL_OPTIONS.map((count) => <option value={count} key={count}>{count} per day</option>)}
                    </select>
                  </div>
                ))}
              </section>

              <section className="card settings-section" data-testid="card-session-settings">
                <h2>Focus session</h2>
                <p>The length of one container of focused work.</p>
                <div className="setting-row">
                  <label htmlFor="sessionMinutes">Session length<small>{data.session.running ? 'Applies once the current session ends.' : 'Applies right away.'}</small></label>
                  <select id="sessionMinutes" className="select-control" value={data.settings.sessionMinutes} onChange={(event) => updateSessionMinutes(Number(event.target.value))} data-testid="select-session-minutes">
                    {SESSION_OPTIONS.map((minutes) => <option value={minutes} key={minutes}>{minutes} minutes</option>)}
                  </select>
                </div>
              </section>

              <section className="card settings-section" data-testid="card-quiet-hours">
                <h2>Quiet hours</h2>
                <p>Keep reminders tucked away while your day is winding down.</p>
                <div className="setting-row">
                  <label>Do not disturb<small>Reminders pause between these times.</small></label>
                  <div className="time-controls">
                    <input className="time-control" type="time" value={data.settings.quietStart} onChange={(event) => updateSetting('quietStart', event.target.value)} aria-label="Quiet hours start" data-testid="input-quiet-start" />
                    <span>to</span>
                    <input className="time-control" type="time" value={data.settings.quietEnd} onChange={(event) => updateSetting('quietEnd', event.target.value)} aria-label="Quiet hours end" data-testid="input-quiet-end" />
                  </div>
                </div>
              </section>

              <section className="card settings-section" data-testid="card-notification-settings">
                <h2>Desktop nudges</h2>
                <p>Allow a gentle system notification when a reminder is ready.</p>
                <div className="setting-row">
                  <label>System notifications<small>{notificationHint}</small></label>
                  <button className={`toggle ${data.settings.notifications ? 'is-on' : ''}`} onClick={requestNotifications} aria-pressed={data.settings.notifications} disabled={notificationChannel === 'unsupported'} data-testid="button-toggle-notifications">
                    <span />
                  </button>
                </div>
                <div className="permission-note">
                  {data.settings.notifications ? <Volume2 size={14} /> : <VolumeX size={14} />}
                  {data.settings.notifications ? 'You will hear from us when a pause is ready.' : 'Notifications are off. Your in-app reminders still work.'}
                </div>
              </section>

              {isDesktop && (
                <section className="card settings-section" data-testid="card-startup-settings">
                  <h2>Startup</h2>
                  <p>Start automatically when you log in to your Mac.</p>
                  <div className="setting-row">
                    <label>Launch at login<small>Wellness Reminder opens quietly in the menu bar.</small></label>
                    <button className={`toggle ${data.settings.launchAtLogin ? 'is-on' : ''}`} onClick={() => updateSetting('launchAtLogin', !data.settings.launchAtLogin)} aria-pressed={data.settings.launchAtLogin} data-testid="button-toggle-launch-at-login">
                      <span />
                    </button>
                  </div>
                  <div className="permission-note">
                    <Power size={14} />
                    {data.settings.launchAtLogin ? 'The app will start when you log in.' : 'You will need to open the app yourself after a restart.'}
                  </div>
                </section>
              )}

              <p className="store-note" data-testid="text-store-location">
                {storePath ? (
                  <>Today&rsquo;s counts and these settings are kept in <code>{storePath}</code>. Nothing leaves this device, and yesterday is never stored.</>
                ) : (
                  <>Today&rsquo;s counts and these settings stay on this device. Yesterday is never stored.</>
                )}
              </p>
            </section>
          )}
        </div>
      </main>

      {overlay && (
        <div className="reminder-overlay" role="dialog" aria-modal="true" aria-labelledby="reminder-title" data-testid="overlay-reminder">
          <div className="overlay-card">
            <div className="overlay-badge">{overlay.source === 'session' ? 'Focus session complete' : 'A gentle reminder'}</div>
            <h2 id="reminder-title">{LABELS[overlay.kind]}</h2>
            <p>{overlay.source === 'session' ? 'You made a little space for focused work. Now give your body the same care.' : DESCRIPTIONS[overlay.kind]}</p>
            <div className="overlay-actions">
              <button className="primary-button" onClick={() => logProgress(overlay.kind)} data-testid="button-complete-reminder"><Check size={14} /> Mark complete</button>
              <button className="soft-button" onClick={snoozeReminder} data-testid="button-snooze-overlay"><Clock3 size={14} /> {data.settings.snoozeMinutes} min later</button>
              <button className="text-button" onClick={skipReminder} data-testid="button-skip-overlay">Not today <X size={13} className="inline ml-1" /></button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
