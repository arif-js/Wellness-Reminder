export type ReminderKind = 'hydration' | 'movement' | 'stretch';
export type ProgressKey = 'hydration' | 'movements' | 'stretches';

export interface DailyProgress {
  hydration: number;
  movements: number;
  stretches: number;
}

export interface Goals {
  hydration: number;
  movements: number;
  stretches: number;
}

export interface Reminder {
  kind: ReminderKind;
  dueAt: number;
}

export interface SettingsState {
  displayName: string;
  hydrationInterval: number;
  movementInterval: number;
  stretchInterval: number;
  sessionMinutes: number;
  snoozeMinutes: number;
  quietStart: string;
  quietEnd: string;
  notifications: boolean;
  launchAtLogin: boolean;
  goals: Goals;
}

export interface SessionState {
  running: boolean;
  totalSeconds: number;
  remainingSeconds: number;
  startedAt?: number;
}

export interface StoreState {
  day: string;
  today: DailyProgress;
  settings: SettingsState;
  nextReminder: Reminder;
  session: SessionState;
}

/** Only the current day is ever persisted; the key changes when the shape does. */
export const STORE_KEY = 'wellness-reminder-state-v2';

export const REMINDER_ORDER: ReminderKind[] = ['hydration', 'movement', 'stretch'];

export const PROGRESS_KEY_BY_KIND: Record<ReminderKind, ProgressKey> = {
  hydration: 'hydration',
  movement: 'movements',
  stretch: 'stretches',
};

export const LABELS: Record<ReminderKind, string> = {
  hydration: 'Hydration',
  movement: 'Movement break',
  stretch: 'Stretch reset',
};

export const DESCRIPTIONS: Record<ReminderKind, string> = {
  hydration: 'A glass of water, right where you are.',
  movement: 'A few unhurried steps away from your desk.',
  stretch: 'Release your shoulders and soften your focus.',
};

export const INTERVAL_OPTIONS = [20, 30, 45, 60, 75, 90, 120];
export const SESSION_OPTIONS = [15, 20, 25, 30, 45, 50, 60, 90];
export const SNOOZE_OPTIONS = [5, 10, 15, 20, 30];
export const GOAL_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** Every starting value lives here, so nothing is invented inside the app. */
export const DEFAULT_SETTINGS: SettingsState = {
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
  goals: {
    hydration: 8,
    movements: 4,
    stretches: 3,
  },
};

/** A fresh day always starts empty — no seeded progress. */
export const EMPTY_PROGRESS: DailyProgress = {
  hydration: 0,
  movements: 0,
  stretches: 0,
};

/**
 * Every action the renderer can dispatch to the main-process scheduler.
 * In browser-fallback mode the renderer handles these locally.
 */
export type SchedulerAction =
  | { type: 'log'; kind: ReminderKind }
  | { type: 'skip' }
  | { type: 'snooze' }
  | { type: 'toggle-session' }
  | { type: 'reset-session' }
  | { type: 'update-setting'; key: keyof SettingsState; value: SettingsState[keyof SettingsState] }
  | { type: 'update-interval'; key: 'hydrationInterval' | 'movementInterval' | 'stretchInterval'; minutes: number }
  | { type: 'update-goal'; key: ProgressKey; value: number }
  | { type: 'update-session-minutes'; minutes: number }
  | { type: 'request-notifications' }
  | { type: 'dismiss-overlay' };
