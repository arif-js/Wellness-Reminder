const { app, BrowserWindow, ipcMain, nativeTheme, shell } = require('electron');
const path = require('node:path');

const store = require('./store.cjs');
const scheduler = require('./scheduler.cjs');
const tray = require('./tray.cjs');

const APP_NAME = 'Wellness Reminder';
const APP_ID = 'com.wellnessreminder.app';
const isDevelopment = Boolean(process.env.ELECTRON_START_URL);

// Pinned before the app is ready, and before anything reads userData. Without
// this the location depends on how the app was launched: `electron
// electron/main.cjs` finds no package.json beside the entry script and falls
// back to a generic "Electron" profile, while the packaged build uses
// productName. Setting it here keeps dev and packaged runs on one store.
app.setName(APP_NAME);
app.setAppUserModelId(APP_ID);
app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));

function createWindow() {
  nativeTheme.themeSource = 'light';

  const window = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 900,
    minHeight: 640,
    title: APP_NAME,
    backgroundColor: '#f5f1e8',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const { protocol } = new URL(url);
      if (protocol === 'https:' || protocol === 'http:') {
        void shell.openExternal(url);
      }
    } catch {
      /* ignore malformed URLs */
    }
    return { action: 'deny' };
  });

  // Push the current scheduler state to the renderer once it's ready
  window.webContents.once('did-finish-load', () => {
    const state = scheduler.getState();
    if (state) {
      window.webContents.send('wellness:state', state);
    }
  });

  if (isDevelopment) {
    void window.loadURL(process.env.ELECTRON_START_URL);
  } else {
    void window.loadFile(path.join(__dirname, '..', 'dist', 'public', 'index.html'));
  }

  return window;
}

// ─── IPC handlers ────────────────────────────────────────────────────────────

// Get current state from the main-process scheduler
ipcMain.handle('wellness:get-state', () => scheduler.getState());

// Dispatch an action to the scheduler and return updated state
ipcMain.handle('wellness:dispatch', (_event, action) => scheduler.dispatch(action));

// Store path for the settings panel display
ipcMain.handle('wellness:store-path', () => store.storePath());

// Keep legacy handlers for backward compatibility during dev
ipcMain.handle('wellness:load', () => store.read());
ipcMain.handle('wellness:save', (_event, state) => store.write(state));
ipcMain.handle('wellness:notify', (_event, payload) => {
  const { Notification } = require('electron');
  if (!Notification.isSupported()) return false;
  const notification = new Notification({
    title: String(payload?.title ?? APP_NAME),
    body: String(payload?.body ?? ''),
    silent: false,
  });
  notification.show();
  return true;
});

// ─── App lifecycle ───────────────────────────────────────────────────────────

app.whenReady().then(() => {
  // Initialize the scheduler (loads state, starts timers)
  scheduler.init({ onTrayUpdate: () => tray.updateTray() });

  // Create the tray menu-bar item
  tray.create();
  tray.updateTray();

  // Create the first window
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  // On macOS, keep the app alive in the Dock + tray even with no windows.
  // The scheduler and tray keep firing reminders.
  if (process.platform !== 'darwin') app.quit();
});

// Export createWindow so the scheduler's notification click handler can use it
module.exports = { createWindow };
