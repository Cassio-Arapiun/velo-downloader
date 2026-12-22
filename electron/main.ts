import { app, BrowserWindow, clipboard, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AppSettings,
  DownloadRequest,
  DownloadTask,
  EngineStatus,
  TorrentDownloadRequest,
} from '../shared/types';
import { BinaryManager } from './core/binaryManager';
import { DownloadManager } from './core/downloadManager';
import {
  isDangerousExecutable,
  isPathWithinDirectories,
  validateSafeExternalUrl,
} from './core/security';
import { AppStore } from './core/store';
import { TorrentManager } from './core/torrentManager';
import {
  isMagnetLink,
  isTorrentUrl,
  parseMagnetUri,
  parseTorrentFileBuffer,
  parseTorrentFileFromDisk,
} from './core/torrentParser';
import { TrackerService } from './core/trackers';
import { YtDlpService } from './core/ytdlpService';
import { deepSniffPage } from './sniffer';

let mainWindow: BrowserWindow | null = null;
let binaryManager: BinaryManager;
let store: AppStore;
let trackerService: TrackerService;
let ytdlpService: YtDlpService;
let downloadManager: DownloadManager;
let torrentManager: TorrentManager;

function getUnifiedTasks(): DownloadTask[] {
  const combined = [...downloadManager.getTasks(), ...torrentManager.getTasks()];
  return combined.sort((a, b) => b.createdAt - a.createdAt);
}

function broadcastDownloads(): void {
  const unified = getUnifiedTasks();
  store.setDownloads(unified);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('downloads:updated', unified);
  }
}

function broadcastEngineStatus(status: EngineStatus): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('engine:status-changed', status);
  }
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1000,
    height: 740,
    minWidth: 460,
    minHeight: 520,
    backgroundColor: '#09090B',
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Security hardening: deny popups and external navigation in the main app shell
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isAllowedDev = devUrl && targetUrl.startsWith(devUrl);
    const isLocalFile = targetUrl.startsWith('file://');
    if (!isAllowedDev && !isLocalFile) {
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  // Window controls
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  });
  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  // Engine management (yt-dlp + FFmpeg + aria2c)
  ipcMain.handle('engine:status', () => binaryManager.getStatus());
  ipcMain.handle('engine:ensure', () => binaryManager.ensureAllEngines(broadcastEngineStatus));
  ipcMain.handle('engine:update', () => binaryManager.updateAllEngines(broadcastEngineStatus));

  // Media analysis: Stage 1 (yt-dlp) -> Stage 2 (Universal Chromium Deep Sniffer)
  ipcMain.handle(
    'media:analyze',
    async (_event, rawUrl: string, options?: { forceDeepSniff?: boolean }) => {
      const settings = store.getSettings();

      if (options?.forceDeepSniff) {
        return deepSniffPage(rawUrl);
      }

      if (!binaryManager.isYtDlpInstalled()) {
        await binaryManager.ensureYtDlp(broadcastEngineStatus);
      }

      try {
        return await ytdlpService.analyze(rawUrl, settings);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);

        if (/exige login/i.test(message)) {
          throw err;
        }

        if (settings.autoDeepSniff) {
          try {
            return await deepSniffPage(rawUrl);
          } catch (sniffErr) {
            if (message === 'UNSUPPORTED_URL') {
              throw sniffErr;
            }
            throw new Error(
              sniffErr instanceof Error
                ? sniffErr.message
                : 'Não foi possível encontrar vídeo nesta página.'
            );
          }
        }

        throw new Error(
          message === 'UNSUPPORTED_URL'
            ? 'Site não suportado diretamente. Ative o Modo Profundo para detectar streams na página.'
            : message
        );
      }
    }
  );

  // Torrent analysis (magnet link, local .torrent file, or remote .torrent URL)
  ipcMain.handle('torrent:analyze', async (_event, input: { uri?: string; filePath?: string }) => {
    if (!input || typeof input !== 'object') {
      throw new Error('Parâmetros inválidos para análise de Torrent.');
    }

    const settings = store.getSettings();
    const boostedTrackers = settings.torrent.autoInjectTrackers
      ? trackerService.getTrackers()
      : [];

    if (typeof input.filePath === 'string' && input.filePath.trim()) {
      const resolved = path.resolve(input.filePath);
      if (path.extname(resolved).toLowerCase() !== '.torrent') {
        throw new Error('Apenas arquivos com extensão .torrent são suportados.');
      }
      return parseTorrentFileFromDisk(resolved, boostedTrackers);
    }

    const uri = typeof input.uri === 'string' ? input.uri.trim() : '';
    if (!uri) {
      throw new Error('Informe um link Magnet ou selecione um arquivo .torrent.');
    }

    if (isMagnetLink(uri)) {
      return parseMagnetUri(uri, boostedTrackers);
    }

    if (isTorrentUrl(uri)) {
      const safeTorrentUrl = validateSafeExternalUrl(uri);
      const res = await fetch(safeTorrentUrl, {
        headers: { 'User-Agent': 'Velo-Downloader/1.0' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw new Error(`Não foi possível baixar o arquivo .torrent (HTTP ${res.status}).`);
      }
      const contentLength = Number(res.headers.get('content-length') ?? 0);
      if (contentLength > 15 * 1024 * 1024) {
        throw new Error('Arquivo .torrent remoto excede o limite de 15 MB.');
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength > 15 * 1024 * 1024) {
        throw new Error('Arquivo .torrent remoto excede o limite de 15 MB.');
      }
      return parseTorrentFileBuffer(buffer, safeTorrentUrl, 'torrent-url', boostedTrackers);
    }

    throw new Error('Formato Torrent não reconhecido. Use um link magnet:? ou arquivo .torrent.');
  });

  ipcMain.handle('dialog:pick-torrent-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecionar arquivo .torrent',
      filters: [{ name: 'Arquivos Torrent', extensions: ['torrent'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('torrent:refresh-trackers', async () => {
    const res = await trackerService.refreshFromInternet();
    store.updateSettings({
      torrent: {
        ...store.getSettings().torrent,
        customTrackersCount: res.count,
        trackersUpdatedAt: res.updatedAt,
      },
    });
    await torrentManager.applyRuntimeSettings();
    return res;
  });

  // Downloads (Unified Video + Torrent)
  ipcMain.handle('downloads:start', (_event, request: DownloadRequest) =>
    downloadManager.enqueue(request)
  );
  ipcMain.handle('downloads:start-torrent', async (_event, request: TorrentDownloadRequest) => {
    if (!binaryManager.isAria2Installed()) {
      await binaryManager.ensureAria2(broadcastEngineStatus);
    }
    return torrentManager.startTorrent(request);
  });
  ipcMain.handle('downloads:pause', async (_event, taskId: string) => {
    if (torrentManager.hasTask(taskId)) {
      await torrentManager.pause(taskId);
    }
  });
  ipcMain.handle('downloads:resume', async (_event, taskId: string) => {
    if (torrentManager.hasTask(taskId)) {
      await torrentManager.resume(taskId);
    }
  });
  ipcMain.handle('downloads:cancel', async (_event, taskId: string) => {
    if (torrentManager.hasTask(taskId)) {
      await torrentManager.cancel(taskId);
    } else {
      downloadManager.cancel(taskId);
    }
  });
  ipcMain.handle('downloads:retry', async (_event, taskId: string) => {
    if (torrentManager.hasTask(taskId)) {
      return torrentManager.retry(taskId);
    }
    return downloadManager.retry(taskId);
  });
  ipcMain.handle('downloads:remove', async (_event, taskId: string) => {
    if (torrentManager.hasTask(taskId)) {
      await torrentManager.remove(taskId);
    } else {
      downloadManager.remove(taskId);
    }
  });
  ipcMain.handle('downloads:clear-completed', () => {
    downloadManager.clearCompleted();
    torrentManager.clearCompleted();
    broadcastDownloads();
  });
  ipcMain.handle('downloads:list', () => getUnifiedTasks());

  // Settings & system
  ipcMain.handle('settings:get', () => {
    const current = store.getSettings();
    return {
      ...current,
      torrent: {
        ...current.torrent,
        customTrackersCount: trackerService.getTrackers().length,
        trackersUpdatedAt: trackerService.getUpdatedAt() || current.torrent.trackersUpdatedAt,
      },
    };
  });
  ipcMain.handle('settings:update', async (_event, partial: Partial<AppSettings>) => {
    const updated = store.updateSettings(partial);
    await torrentManager.applyRuntimeSettings();
    return {
      ...updated,
      torrent: {
        ...updated.torrent,
        customTrackersCount: trackerService.getTrackers().length,
        trackersUpdatedAt: trackerService.getUpdatedAt() || updated.torrent.trackersUpdatedAt,
      },
    };
  });
  ipcMain.handle('dialog:pick-folder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Escolher pasta de downloads',
      defaultPath: store.getSettings().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });
  const getAllowedFileRoots = (): string[] => {
    const roots = new Set<string>([store.getSettings().downloadDir]);
    for (const task of getUnifiedTasks()) {
      if (task.outputDir) roots.add(task.outputDir);
      if (task.outputPath) roots.add(path.dirname(task.outputPath));
    }
    return Array.from(roots);
  };

  ipcMain.handle('shell:open-file', async (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) return;
    const resolved = path.resolve(filePath);
    if (!isPathWithinDirectories(resolved, getAllowedFileRoots()) || !fs.existsSync(resolved)) {
      return;
    }
    // Security: never auto-execute potentially dangerous binaries/scripts downloaded via torrents
    if (isDangerousExecutable(resolved)) {
      shell.showItemInFolder(resolved);
      return;
    }
    await shell.openPath(resolved);
  });
  ipcMain.handle('shell:show-in-folder', (_event, filePath: string) => {
    if (typeof filePath !== 'string' || !filePath.trim()) return;
    const resolved = path.resolve(filePath);
    if (!isPathWithinDirectories(resolved, getAllowedFileRoots()) || !fs.existsSync(resolved)) {
      return;
    }
    shell.showItemInFolder(resolved);
  });
  ipcMain.handle('clipboard:read-text', () => clipboard.readText());
}

app.whenReady().then(() => {
  // Deny browser permissions (camera, mic, geolocation, notifications) by default
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  const userDataDir = app.getPath('userData');
  const defaultDownloadDir = path.join(app.getPath('downloads'), 'Velo');

  binaryManager = new BinaryManager(userDataDir);
  store = new AppStore(userDataDir, defaultDownloadDir);
  trackerService = new TrackerService(userDataDir);
  ytdlpService = new YtDlpService(binaryManager);
  downloadManager = new DownloadManager(binaryManager, store, broadcastDownloads);
  torrentManager = new TorrentManager(
    binaryManager,
    store,
    trackerService,
    userDataDir,
    broadcastDownloads
  );

  registerIpcHandlers();
  createWindow();

  // Warm up yt-dlp + aria2c engines and fresh public trackers in background
  binaryManager.ensureAllEngines(broadcastEngineStatus).catch(() => {
    // Handled via status broadcast
  });

  if (trackerService.isStale()) {
    trackerService.refreshFromInternet().catch(() => {
      // Uses curated built-in trackers seamlessly
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  downloadManager?.shutdown();
  torrentManager?.shutdown();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
