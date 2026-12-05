// @ts-nocheck
const { app, Menu, Tray, BrowserWindow, nativeImage } = require('electron');
const path = require('node:path');
const scheduler = require('./scheduler.cjs');

const LABELS = {
  hydration: 'Hydration',
  movement: 'Movement break',
  stretch: 'Stretch reset',
};

const LOG_LABELS = {
  hydration: 'Log a glass of water',
  movement: 'Mark a movement break',
  stretch: 'Mark a stretch',
};

const REMINDER_ORDER = ['hydration', 'movement', 'stretch'];

/** @type {Tray | null} */
let tray = null;
/** @type {ReturnType<typeof setInterval> | null} */
let trayInterval = null;

function formatUntil(ms) {
  if (ms <= 30_000) return 'now';
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rem = minutes % 60;
  return rem ? `in ${hours}h ${rem}m` : `in ${hours}h`;
}

/**
 * Create a 16×16 template-style tray icon (a small droplet shape).
 * macOS requires template images (black on transparent) and tints them
 * for light/dark mode automatically.
 */
function createTrayIcon() {
  // Check for bundled asset first
  const assetPath = path.join(__dirname, 'assets', 'trayTemplate.png');
  try {
    const img = nativeImage.createFromPath(assetPath);
    if (!img.isEmpty()) {
      img.setTemplateImage(true);
      return img;
    }
  } catch {
    /* fall through to generated icon */
  }

  // Programmatic fallback: a small 32×32 droplet via raw RGBA buffer
  // We'll use a simple 16×16 canvas via nativeImage.createEmpty
  // Since we can't draw with canvas in the main process, use a pre-encoded
  // tiny PNG. This is a 16×16 black circle (template image).
  const size = 16;
  const buffer = Buffer.alloc(size * size * 4, 0); // transparent
  // Draw a simple filled circle in black
  const cx = 7.5, cy = 7.5, r = 5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= r) {
        const offset = (y * size + x) * 4;
        buffer[offset] = 0;     // R
        buffer[offset + 1] = 0; // G
        buffer[offset + 2] = 0; // B
        // Anti-alias at the edge
        const alpha = dist > r - 1 ? Math.max(0, Math.round((r - dist) * 255)) : 255;
        buffer[offset + 3] = alpha;
      }
    }
  }

  const img = nativeImage.createFromBuffer(buffer, { width: size, height: size, scaleFactor: 1.0 });
  img.setTemplateImage(true);
  return img;
}

function createOrShowWindow() {
  const windows = BrowserWindow.getAllWindows();
  if (windows.length > 0) {
    const win = windows[0];
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  } else {
    // Re-create by emitting activate (main.cjs listens for this)
    app.emit('activate');
  }
}

function buildContextMenu() {
  const state = scheduler.getState();
  if (!state) return Menu.buildFromTemplate([{ label: 'Quit', click: () => app.quit() }]);

  const { nextReminder, settings, today } = state;
  const countdown = formatUntil(nextReminder.dueAt - Date.now());
  const goals = settings.goals;

  const template = [
    {
      label: `Next: ${LABELS[nextReminder.kind]} ${countdown}`,
      enabled: false,
    },
    { type: 'separator' },
    ...REMINDER_ORDER.map((kind) => ({
      label: `${LOG_LABELS[kind]}  (${today[kind === 'hydration' ? 'hydration' : kind === 'movement' ? 'movements' : 'stretches']}/${goals[kind === 'hydration' ? 'hydration' : kind === 'movement' ? 'movements' : 'stretches']})`,
      click: () => scheduler.dispatch({ type: 'log', kind }),
    })),
    { type: 'separator' },
    {
      label: `Snooze ${settings.snoozeMinutes} min`,
      click: () => scheduler.dispatch({ type: 'snooze' }),
    },
    { type: 'separator' },
    {
      label: 'Open Wellness Reminder',
      click: createOrShowWindow,
    },
    {
      label: 'Launch at Login',
      type: 'checkbox',
      checked: settings.launchAtLogin,
      click: () => scheduler.dispatch({
        type: 'update-setting',
        key: 'launchAtLogin',
        value: !settings.launchAtLogin,
      }),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => app.quit(),
    },
  ];

  return Menu.buildFromTemplate(template);
}

function updateTray() {
  if (!tray) return;
  const state = scheduler.getState();
  if (!state) return;

  const countdown = formatUntil(state.nextReminder.dueAt - Date.now());
  tray.setToolTip(`Next: ${LABELS[state.nextReminder.kind]} ${countdown}`);
  tray.setContextMenu(buildContextMenu());
}

function create() {
  const icon = createTrayIcon();
  tray = new Tray(icon);
  tray.setToolTip('Wellness Reminder');
  tray.setContextMenu(buildContextMenu());

  // On macOS, clicking the tray icon shows the context menu by default.
  // We also handle double-click to open the window.
  tray.on('double-click', createOrShowWindow);

  // Update the tray every 60 seconds for countdown refresh
  trayInterval = setInterval(updateTray, 60_000);

  return tray;
}

function destroy() {
  if (trayInterval) {
    clearInterval(trayInterval);
    trayInterval = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
}

module.exports = { create, destroy, updateTray };
