const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform,
  oauth: { open: (id, value) => ipcRenderer.invoke('desktop:oauth-open', id, value), cancel: id => ipcRenderer.invoke('desktop:oauth-cancel', id) },
  setLanguage: value => ipcRenderer.invoke('desktop:language', value),
  setServer: value => ipcRenderer.invoke('desktop:server', value),
  configuration: () => ipcRenderer.invoke('desktop:configuration'),
  notify: value => ipcRenderer.invoke('desktop:notify', value),
  pages: { look: () => ipcRenderer.invoke('desktop:pages'), show: on => ipcRenderer.invoke('desktop:pages-show', on) },
  apps: {
    keep: value => ipcRenderer.invoke('desktop:apps-keep', value),
    forget: userId => ipcRenderer.invoke('desktop:apps-forget', userId),
    arrival: (app, build) => ipcRenderer.invoke('desktop:apps-arrival', app, build),
    onArrival: listener => {
      const handler = (_event, value) => listener(value)
      ipcRenderer.on('desktop:apps-arrived', handler)
      return () => ipcRenderer.removeListener('desktop:apps-arrived', handler)
    },
  },
  quick: {
    keys: () => ipcRenderer.invoke('desktop:quick-keys'),
    choose: value => ipcRenderer.invoke('desktop:quick-choose', value),
    fit: value => ipcRenderer.invoke('desktop:quick-fit', value),
    hide: () => ipcRenderer.invoke('desktop:quick-hide'),
    open: value => ipcRenderer.invoke('desktop:quick-open', value),
  },
  onCommand: listener => {
    const handler = (_event, value) => listener(value)
    ipcRenderer.on('desktop:command', handler)
    return () => ipcRenderer.removeListener('desktop:command', handler)
  },
})
