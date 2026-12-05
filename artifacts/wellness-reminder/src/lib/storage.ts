import { STORE_KEY, type DailyProgress, type Reminder, type SettingsState } from '@/config';
import { desktop } from './desktop';

/**
 * The whole of what is kept between launches: today's counts, the pending
 * reminder and the settings. No history, and no focus-session timer — that
 * starts fresh each launch.
 */
export interface PersistedState {
  day: string;
  today: DailyProgress;
  nextReminder: Reminder;
  settings: SettingsState;
}

export async function loadPersisted(
  todayKey: string,
): Promise<Partial<PersistedState> | null> {
  if (desktop?.loadState) {
    try {
      return await desktop.loadState();
    } catch {
      return null;
    }
  }
  // Browser fallback for `pnpm dev`, where there is no main process.
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (parsed.day !== todayKey) return { settings: parsed.settings };
    return parsed;
  } catch {
    return null;
  }
}

export async function savePersisted(state: PersistedState): Promise<void> {
  if (desktop?.saveState) {
    try {
      await desktop.saveState(state);
    } catch {
      /* a failed write is not worth interrupting the user over */
    }
    return;
  }
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    /* storage may be unavailable in a private window */
  }
}
