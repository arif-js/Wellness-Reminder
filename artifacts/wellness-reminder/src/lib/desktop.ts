import type { PersistedState } from './storage';
import type { SchedulerAction, StoreState } from '@/config';

export interface DesktopBridge {
  isDesktop: true;
  /** Whether the host OS can display notifications at all. */
  notificationsSupported: boolean;

  // ─── New scheduler-based API ───────────────────────────────────────────────
  /** Gets the current state from the main-process scheduler. */
  getState(): Promise<StoreState | null>;
  /** Dispatches an action to the main-process scheduler. Returns updated state. */
  dispatch(action: SchedulerAction): Promise<StoreState>;
  /** Absolute path of settings.json, shown to the user in Settings. */
  storePath(): Promise<string>;
  /** Subscribe to state pushes from the main process. Returns an unsubscribe fn. */
  onStateUpdate(callback: (state: StoreState) => void): () => void;

  // ─── Legacy API (kept for backward compat) ────────────────────────────────
  /** Posts through the main process, which is what prompts macOS for permission. */
  notify?(payload: { title: string; body: string }): Promise<boolean>;
  /** Reads settings.json; resolves to null on a first run or unreadable file. */
  loadState?(): Promise<Partial<PersistedState> | null>;
  saveState?(state: PersistedState): Promise<boolean>;
}

declare global {
  interface Window {
    wellness?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined =
  typeof window === 'undefined' ? undefined : window.wellness;
