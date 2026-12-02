// The only bridge between the UI and the app. The UI gets no Node access.
import { contextBridge, ipcRenderer } from 'electron';
import type { AppState } from './shared/types.js';

contextBridge.exposeInMainWorld('aaf', {
  getState: (): Promise<AppState> => ipcRenderer.invoke('aaf:getState'),
  action: (name: string, ...args: unknown[]) => ipcRenderer.invoke('aaf:action', name, args),
  onState: (cb: (s: AppState) => void) => {
    const fn = (_e: unknown, s: AppState) => cb(s);
    ipcRenderer.on('aaf:state', fn);
    return () => ipcRenderer.removeListener('aaf:state', fn);
  },
});
