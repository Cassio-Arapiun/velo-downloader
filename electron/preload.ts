import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AppSettings,
  DownloadRequest,
  DownloadTask,
  EngineStatus,
  InteractiveCaptureUpdate,
  TorrentDownloadRequest,
  VeloAPI,
} from '../shared/types';

const api: VeloAPI = {
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximize: () => ipcRenderer.invoke('window:maximize'),
  windowClose: () => ipcRenderer.invoke('window:close'),

  getEngineStatus: () => ipcRenderer.invoke('engine:status'),
  ensureEngine: () => ipcRenderer.invoke('engine:ensure'),
  updateEngine: () => ipcRenderer.invoke('engine:update'),
  onEngineStatus: (cb: (status: EngineStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: EngineStatus) => cb(status);
    ipcRenderer.on('engine:status-changed', listener);
    return () => ipcRenderer.removeListener('engine:status-changed', listener);
  },

  analyzeUrl: (url: string, options?: { forceDeepSniff?: boolean }) =>
    ipcRenderer.invoke('media:analyze', url, options),
  startInteractiveCapture: (url: string) => ipcRenderer.invoke('interactive:start', url),
  finishInteractiveCapture: (selectedStreamId?: string) =>
    ipcRenderer.invoke('interactive:finish', selectedStreamId),
  cancelInteractiveCapture: () => ipcRenderer.invoke('interactive:cancel'),
  clearBrowserSession: () => ipcRenderer.invoke('interactive:clear-session'),
  onInteractiveCaptureUpdate: (cb: (update: InteractiveCaptureUpdate) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, update: InteractiveCaptureUpdate) =>
      cb(update);
    ipcRenderer.on('interactive:updated', listener);
    return () => ipcRenderer.removeListener('interactive:updated', listener);
  },
  analyzeTorrent: (input: { uri?: string; filePath?: string }) =>
    ipcRenderer.invoke('torrent:analyze', input),
  pickTorrentFile: () => ipcRenderer.invoke('dialog:pick-torrent-file'),
  getDroppedFilePath: (file: File) => webUtils.getPathForFile(file),
  refreshTrackers: () => ipcRenderer.invoke('torrent:refresh-trackers'),

  startDownload: (request: DownloadRequest) => ipcRenderer.invoke('downloads:start', request),
  startTorrentDownload: (request: TorrentDownloadRequest) =>
    ipcRenderer.invoke('downloads:start-torrent', request),
  pauseDownload: (taskId: string) => ipcRenderer.invoke('downloads:pause', taskId),
  resumeDownload: (taskId: string) => ipcRenderer.invoke('downloads:resume', taskId),
  cancelDownload: (taskId: string) => ipcRenderer.invoke('downloads:cancel', taskId),
  retryDownload: (taskId: string) => ipcRenderer.invoke('downloads:retry', taskId),
  removeDownload: (taskId: string) => ipcRenderer.invoke('downloads:remove', taskId),
  clearCompleted: () => ipcRenderer.invoke('downloads:clear-completed'),
  getDownloads: () => ipcRenderer.invoke('downloads:list'),
  onDownloadsUpdate: (cb: (tasks: DownloadTask[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tasks: DownloadTask[]) => cb(tasks);
    ipcRenderer.on('downloads:updated', listener);
    return () => ipcRenderer.removeListener('downloads:updated', listener);
  },

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', partial),
  pickDownloadFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  openFile: (filePath: string) => ipcRenderer.invoke('shell:open-file', filePath),
  showInFolder: (filePath: string) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openExternalLink: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
};

contextBridge.exposeInMainWorld('velo', api);
