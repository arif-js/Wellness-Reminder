// @ts-nocheck
const { app, BrowserWindow, Notification, powerMonitor } = require('electron');
const store = require('./store.cjs');

const APP_NAME = 'Wellness Reminder';

// How late a reminder may fire and still count as "on time". A timer that
// overshoots by more than this did not merely drift — the machine was asleep,
// shut down, or the app was closed, and the user was not at the desk to be
// reminded. That reminder is dropped rather than delivered stale.
const OVERDUE_GRACE_MS = 2 * 60 * 1000;

// ─── Defaults (mirrors src/config.ts) ────────────────────────────────────────

const REMINDER_ORDER = ['hydration', 'movement', 'stretch'];

const PROGRESS_KEY_BY_KIND = {
  hydration: 'hydration',
  movement: 'movements',
  stretch: 'stretches',
};

const LABELS = {
  hydration: 'Hydration',
  movement: 'Movement break',
  stretch: 'Stretch reset',
};

const DESCRIPTIONS = {
  hydration: 'A glass of water, right where you are.',
  movement: 'A few unhurried steps away from your desk.',
  stretch: 'Release your shoulders and soften your focus.',
};

const DEFAULT_SETTINGS = {
  displayName: '',
  hydrationInterval: 45,
  movementInterval: 60,
  stretchInterval: 90,
  sessionMinutes: 45,
  snoozeMinutes: 10,
  quietStart: '20:30',
  quietEnd: '08:00',
  notifications: false,
  launchAtLogin: false,
  goals: { hydration: 8, movements: 4, stretches: 3 },
};

const EMPTY_PROGRESS = { hydration: 0, movements: 0, stretches: 0 };

// ─── Pure helpers ────────────────────────────────────────────────────────────

function dayKey(date = new Date()) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function intervalFor(settings, kind) {
  const minutes =
    kind === 'hydration'
      ? settings.hydrationInterval
      : kind === 'movement'
        ? settings.movementInterval
        : settings.stretchInterval;
  return minutes * 60 * 1000;
}

function nextKind(kind) {
  return REMINDER_ORDER[(REMINDER_ORDER.indexOf(kind) + 1) % REMINDER_ORDER.length];
}

function timeInMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function minutesOfDay(timestamp) {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
}

function isQuietTime(timestamp, start, end) {
  const current = minutesOfDay(timestamp);
  const quietStart = timeInMinutes(start);
  const quietEnd = timeInMinutes(end);
  return quietStart < quietEnd
    ? current >= quietStart && current < quietEnd
    : current >= quietStart || current < quietEnd;
}

/**
 * A reminder is never held and replayed later. One that comes due inside quiet
 * hours is dropped outright and the cycle moves on, so nothing queues up
 * overnight and fires in a burst the moment quiet hours end.
 *
 * Walks forward one interval at a time until a slot lands outside quiet hours,
 * rotating through the reminder kinds as it goes — the slot that survives is
 * the one that gets shown. The guard is a safety net for a pathological
 * settings combination (a quiet window that swallows the whole day).
 */
function advanceReminder(settings, firedKind, from) {
  let kind = nextKind(firedKind);
  let dueAt = from + intervalFor(settings, kind);

  for (let guard = 0; guard < 500; guard += 1) {
    if (!isQuietTime(dueAt, settings.quietStart, settings.quietEnd)) break;
    kind = nextKind(kind);
    dueAt += intervalFor(settings, kind);
  }

  return { kind, dueAt };
}

/**
 * Pins `kind` to `dueAt`, unless that lands inside quiet hours — in which case
 * the occurrence is dropped like any other and the cycle moves on. Used where
 * a specific time was chosen rather than counted off an interval: a snooze, or
 * an interval the user just edited.
 */
function scheduleAt(settings, kind, dueAt) {
  if (!isQuietTime(dueAt, settings.quietStart, settings.quietEnd)) return { kind, dueAt };
  return advanceReminder(settings, kind, dueAt);
}

function msUntilLocalMidnight() {
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return midnight.getTime() - now.getTime();
}

function makeDefaultStore(settings = DEFAULT_SETTINGS) {
  const sessionSeconds = settings.sessionMinutes * 60;
  const firstKind = REMINDER_ORDER[0];
  return {
    day: dayKey(),
    today: { ...EMPTY_PROGRESS },
    settings,
    nextReminder: scheduleAt(
      settings,
      firstKind,
      Date.now() + intervalFor(settings, firstKind),
    ),
    session: {
      running: false,
      totalSeconds: sessionSeconds,
      remainingSeconds: sessionSeconds,
    },
  };
}

function mergeStored(saved) {
  const settings = {
    ...DEFAULT_SETTINGS,
    ...saved?.settings,
    goals: { ...DEFAULT_SETTINGS.goals, ...saved?.settings?.goals },
  };
  const fresh = makeDefaultStore(settings);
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

// ─── Scheduler ───────────────────────────────────────────────────────────────

/** @type {{ state: any, reminderTimer: any, midnightTimer: any, sessionTimer: any, trayRef: any, onTrayUpdate: (() => void) | null }} */
const scheduler = {
  state: null,
  reminderTimer: null,
  midnightTimer: null,
  sessionTimer: null,
  trayRef: null,
  onTrayUpdate: null,
};

function persist() {
  const { day, today, nextReminder, settings } = scheduler.state;
  store.write({ day, today, nextReminder, settings });
}

function pushToRenderer() {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      win.webContents.send('wellness:state', scheduler.state);
    } catch {
      /* window may be destroyed */
    }
  }
}

function broadcast() {
  persist();
  pushToRenderer();
  if (scheduler.onTrayUpdate) scheduler.onTrayUpdate();
}

function postNotification(title, body) {
  if (!scheduler.state.settings.notifications) return;
  if (!Notification.isSupported()) return;

  const notification = new Notification({
    title: String(title),
    body: String(body),
    silent: false,
  });

  notification.on('click', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } else {
      // Re-create window if none exists
      const { createWindow } = require('./main.cjs');
      if (typeof createWindow === 'function') createWindow();
    }
  });

  notification.show();
}

// ─── Reminder timer ──────────────────────────────────────────────────────────

function scheduleReminder() {
  if (scheduler.reminderTimer) {
    clearTimeout(scheduler.reminderTimer);
    scheduler.reminderTimer = null;
  }

  const delay = Math.max(0, scheduler.state.nextReminder.dueAt - Date.now());

  scheduler.reminderTimer = setTimeout(() => {
    const now = Date.now();
    // Read through to current state rather than the values captured when this
    // timer was armed — settings may have been edited while it was pending.
    const { nextReminder, settings } = scheduler.state;

    // Two ways a reminder is dropped instead of shown, both silent: it came due
    // inside quiet hours, or it came due while the machine was asleep or off
    // and is only firing now because the timer overshot. Neither posts a
    // desktop notification and neither raises the in-app overlay — a reminder
    // to stand up is worthless once the moment it belonged to has passed.
    const isQuiet = isQuietTime(now, settings.quietStart, settings.quietEnd);
    const isOverdue = now - nextReminder.dueAt > OVERDUE_GRACE_MS;

    if (isQuiet || isOverdue) {
      scheduler.state = {
        ...scheduler.state,
        nextReminder: advanceReminder(settings, nextReminder.kind, now),
        pendingOverlay: null,
      };
      broadcast();
      scheduleReminder();
      return;
    }

    // Fire notification
    postNotification(
      `${LABELS[nextReminder.kind]} · ${APP_NAME}`,
      DESCRIPTIONS[nextReminder.kind],
    );

    scheduler.state = {
      ...scheduler.state,
      // The renderer shows the overlay when this is present. `at` lets a stale
      // one be discarded on wake instead of ambushing the user hours later.
      pendingOverlay: { kind: nextReminder.kind, source: 'reminder', at: now },
      nextReminder: advanceReminder(settings, nextReminder.kind, now),
    };

    broadcast();
    scheduleReminder();
  }, delay);
}

// ─── Midnight timer ──────────────────────────────────────────────────────────

function scheduleMidnight() {
  if (scheduler.midnightTimer) {
    clearTimeout(scheduler.midnightTimer);
    scheduler.midnightTimer = null;
  }

  scheduler.midnightTimer = setTimeout(() => {
    scheduler.state = {
      ...scheduler.state,
      day: dayKey(),
      today: { ...EMPTY_PROGRESS },
      pendingOverlay: null,
    };
    broadcast();
    scheduleMidnight();
  }, msUntilLocalMidnight() + 500); // +500ms to ensure we're past midnight
}

// ─── Session timer ───────────────────────────────────────────────────────────

function startSessionTimer() {
  stopSessionTimer();
  scheduler.sessionTimer = setInterval(() => {
    const { session } = scheduler.state;
    if (!session.running || !session.startedAt) {
      stopSessionTimer();
      return;
    }
    const elapsed = Math.floor((Date.now() - session.startedAt) / 1000);
    const remaining = session.totalSeconds - elapsed;
    if (remaining <= 0) {
      scheduler.state = {
        ...scheduler.state,
        session: { ...session, running: false, remainingSeconds: 0 },
        pendingOverlay: { kind: 'movement', source: 'session' },
      };
      postNotification(
        `Focus session complete · ${APP_NAME}`,
        'Time to step away for a moment.',
      );
      stopSessionTimer();
      broadcast();
    } else {
      scheduler.state = {
        ...scheduler.state,
        session: { ...session, remainingSeconds: remaining },
      };
      // Only push to renderer (no persist for tick)
      pushToRenderer();
    }
  }, 1000);
}

function stopSessionTimer() {
  if (scheduler.sessionTimer) {
    clearInterval(scheduler.sessionTimer);
    scheduler.sessionTimer = null;
  }
}

// ─── Action dispatcher ───────────────────────────────────────────────────────

function dispatch(action) {
  const s = scheduler.state;
  switch (action.type) {
    case 'log': {
      const key = PROGRESS_KEY_BY_KIND[action.kind];
      const nextReminder = s.nextReminder.kind === action.kind
        ? advanceReminder(s.settings, action.kind, Date.now())
        : s.nextReminder;
      scheduler.state = {
        ...s,
        // The daily goal caps the count that is displayed, not the reminders:
        // hitting the target does not stop the nudges for the rest of the day.
        today: {
          ...s.today,
          [key]: Math.min(s.settings.goals[key], s.today[key] + 1),
        },
        nextReminder,
        pendingOverlay: null,
      };
      broadcast();
      scheduleReminder();
      break;
    }

    case 'skip': {
      scheduler.state = {
        ...s,
        nextReminder: advanceReminder(s.settings, s.nextReminder.kind, Date.now()),
        pendingOverlay: null,
      };
      broadcast();
      scheduleReminder();
      break;
    }

    case 'snooze': {
      // A snooze that would land inside quiet hours is not held until quiet
      // hours end — it is dropped like any other quiet-hours reminder.
      const snoozedUntil = Date.now() + s.settings.snoozeMinutes * 60 * 1000;
      scheduler.state = {
        ...s,
        nextReminder: scheduleAt(s.settings, s.nextReminder.kind, snoozedUntil),
        pendingOverlay: null,
      };
      broadcast();
      scheduleReminder();
      break;
    }

    case 'dismiss-overlay': {
      scheduler.state = { ...s, pendingOverlay: null };
      broadcast();
      break;
    }

    case 'toggle-session': {
      if (s.session.running && s.session.startedAt) {
        const elapsed = Math.floor((Date.now() - s.session.startedAt) / 1000);
        scheduler.state = {
          ...s,
          session: {
            ...s.session,
            running: false,
            remainingSeconds: Math.max(0, s.session.totalSeconds - elapsed),
          },
        };
        stopSessionTimer();
      } else {
        const remaining = s.session.remainingSeconds || s.session.totalSeconds;
        scheduler.state = {
          ...s,
          session: {
            ...s.session,
            running: true,
            startedAt: Date.now() - (s.session.totalSeconds - remaining) * 1000,
            remainingSeconds: remaining,
          },
        };
        startSessionTimer();
      }
      broadcast();
      break;
    }

    case 'reset-session': {
      stopSessionTimer();
      scheduler.state = {
        ...s,
        session: {
          ...s.session,
          running: false,
          remainingSeconds: s.session.totalSeconds,
          startedAt: undefined,
        },
      };
      broadcast();
      break;
    }

    case 'update-setting': {
      const settings = { ...s.settings, [action.key]: action.value };
      scheduler.state = { ...s, settings };

      // Moving the quiet window can pull the pending reminder inside it, which
      // must drop that reminder rather than leave it armed for a quiet slot.
      if (action.key === 'quietStart' || action.key === 'quietEnd') {
        scheduler.state = {
          ...scheduler.state,
          nextReminder: scheduleAt(settings, s.nextReminder.kind, s.nextReminder.dueAt),
        };
        broadcast();
        scheduleReminder();
        break;
      }

      // Handle launch at login
      if (action.key === 'launchAtLogin') {
        try {
          app.setLoginItemSettings({ openAtLogin: Boolean(action.value) });
        } catch {
          /* non-fatal */
        }
      }

      broadcast();
      break;
    }

    case 'update-interval': {
      const settings = { ...s.settings, [action.key]: action.minutes };
      const affects = {
        hydrationInterval: 'hydration',
        movementInterval: 'movement',
        stretchInterval: 'stretch',
      };
      const pending = affects[action.key] === s.nextReminder.kind
        ? scheduleAt(settings, s.nextReminder.kind, Date.now() + action.minutes * 60 * 1000)
        : s.nextReminder;
      scheduler.state = { ...s, settings, nextReminder: pending };
      broadcast();
      scheduleReminder();
      break;
    }

    case 'update-goal': {
      scheduler.state = {
        ...s,
        settings: { ...s.settings, goals: { ...s.settings.goals, [action.key]: action.value } },
        today: { ...s.today, [action.key]: Math.min(s.today[action.key], action.value) },
      };
      broadcast();
      break;
    }

    case 'update-session-minutes': {
      const totalSeconds = action.minutes * 60;
      scheduler.state = {
        ...s,
        settings: { ...s.settings, sessionMinutes: action.minutes },
        session: s.session.running
          ? s.session
          : {
              running: false,
              totalSeconds,
              remainingSeconds: totalSeconds,
              startedAt: undefined,
            },
      };
      broadcast();
      break;
    }

    case 'request-notifications': {
      if (s.settings.notifications) {
        // Toggle off
        scheduler.state = {
          ...s,
          settings: { ...s.settings, notifications: false },
        };
      } else {
        // Toggle on — send a test notification to trigger macOS permission
        const delivered = Notification.isSupported();
        if (delivered) {
          const notification = new Notification({
            title: APP_NAME,
            body: 'Notifications are on. Your next nudge will arrive here.',
            silent: false,
          });
          notification.show();
        }
        scheduler.state = {
          ...s,
          settings: { ...s.settings, notifications: delivered },
        };
      }
      broadcast();
      break;
    }

    default:
      break;
  }

  return scheduler.state;
}

// ─── Init / Getters ──────────────────────────────────────────────────────────

function init({ onTrayUpdate } = {}) {
  const saved = store.read();
  scheduler.state = mergeStored(saved);
  scheduler.onTrayUpdate = onTrayUpdate || null;

  // Sync launch-at-login setting with the OS
  try {
    const loginSettings = app.getLoginItemSettings();
    if (scheduler.state.settings.launchAtLogin !== loginSettings.openAtLogin) {
      app.setLoginItemSettings({ openAtLogin: scheduler.state.settings.launchAtLogin });
    }
  } catch {
    /* non-fatal */
  }

  // Start timers for the session if it was running
  if (scheduler.state.session.running && scheduler.state.session.startedAt) {
    startSessionTimer();
  }

  scheduleReminder();
  scheduleMidnight();
  watchPower();
}

/**
 * Sleeping the lid must not bank reminders. On resume the pending timer has
 * already overshot, so `scheduleReminder` drops it through the overdue path —
 * this just makes that happen at once, rolls the day over if the machine slept
 * through midnight, and clears an overlay left on screen from before the sleep.
 */
function watchPower() {
  try {
    powerMonitor.on('resume', () => {
      const now = Date.now();
      const { pendingOverlay } = scheduler.state;
      const staleOverlay = pendingOverlay && now - (pendingOverlay.at ?? 0) > OVERDUE_GRACE_MS;

      scheduler.state = {
        ...scheduler.state,
        pendingOverlay: staleOverlay ? null : pendingOverlay,
      };

      if (scheduler.state.day !== dayKey()) {
        scheduler.state = {
          ...scheduler.state,
          day: dayKey(),
          today: { ...EMPTY_PROGRESS },
          pendingOverlay: null,
        };
        scheduleMidnight();
      }

      broadcast();
      scheduleReminder();
    });
  } catch {
    /* powerMonitor is unavailable before the app is ready on some platforms */
  }
}

function getState() {
  return scheduler.state;
}

module.exports = { init, getState, dispatch };
