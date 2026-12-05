const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wellness', {
  isDesktop: true,
  notificationsSupported: process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux',

  // New scheduler-based API
  getState: () => ipcRenderer.invoke('wellness:get-state'),
  dispatch: (action) => ipcRenderer.invoke('wellness:dispatch', action),
  storePath: () => ipcRenderer.invoke('wellness:store-path'),

  /**
   * Subscribe to state pushes from the main process.
   * Returns an unsubscribe function.
   */
  onStateUpdate: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('wellness:state', handler);
    return () => ipcRenderer.removeListener('wellness:state', handler);
  },

  // Legacy API — kept for backward compatibility during browser-dev fallback
  notify: (payload) => ipcRenderer.invoke('wellness:notify', payload),
  loadState: () => ipcRenderer.invoke('wellness:load'),
  saveState: (state) => ipcRenderer.invoke('wellness:save', state),
});
