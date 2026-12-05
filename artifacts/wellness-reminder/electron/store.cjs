const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const STORE_VERSION = 1;
const STORE_FILE = 'settings.json';

function storePath() {
  return path.join(app.getPath('userData'), STORE_FILE);
}

/** Local calendar date, so the day turns over at the user's midnight. */
function localDayKey(date = new Date()) {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Only four things are ever written: the day stamp, today's counts, the pending
 * reminder and the settings. Anything else the renderer sends is discarded, so
 * the file cannot grow into a history.
 */
function shape(state) {
  return {
    version: STORE_VERSION,
    day: typeof state.day === 'string' ? state.day : localDayKey(),
    today: isPlainObject(state.today) ? state.today : {},
    nextReminder: isPlainObject(state.nextReminder) ? state.nextReminder : null,
    settings: isPlainObject(state.settings) ? state.settings : {},
  };
}

function read() {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    if (!isPlainObject(parsed)) return null;
    // A previous day never reaches the renderer: the counts are dropped here and
    // only the settings survive.
    if (parsed.day !== localDayKey()) {
      return { version: STORE_VERSION, day: null, today: null, nextReminder: null, settings: parsed.settings ?? null };
    }
    return shape(parsed);
  } catch {
    return null;
  }
}

function write(state) {
  if (!isPlainObject(state)) return false;
  const file = storePath();
  const temporary = `${file}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write-then-rename, so a crash mid-write cannot leave a truncated file.
    fs.writeFileSync(temporary, `${JSON.stringify(shape(state), null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, file);
    return true;
  } catch {
    try {
      fs.rmSync(temporary, { force: true });
    } catch {
      /* nothing else to do */
    }
    return false;
  }
}

module.exports = { read, write, storePath, localDayKey };
