import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  AnalyzedMedia,
  AppSettings,
  DownloadRequest,
  DownloadTask,
  EngineStatus,
  InteractiveCaptureUpdate,
  TorrentDownloadRequest,
} from '../shared/types';
import { BinaryManager } from './core/binaryManager';
import { DownloadManager } from './core/downloadManager';
import { enrichTorrentMetadata } from './core/movieMetadata';
import {
  isDangerousExecutable,
  isPathWithinDirectories,
  validateSafeExternalUrl,
  validateTrustedExternalLink,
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
import { deepSniffPage, InteractiveCaptureManager } from './sniffer';

let mainWindow: BrowserWindow | null = null;
let splashWindow: BrowserWindow | null = null;
let binaryManager: BinaryManager;
let store: AppStore;
let trackerService: TrackerService;
let ytdlpService: YtDlpService;
let downloadManager: DownloadManager;
let torrentManager: TorrentManager;
let interactiveCapture: InteractiveCaptureManager;

function resolveAppIconPath(): string | undefined {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(__dirname, '../build/icon.ico'),
          path.join(__dirname, '../build/icon.png'),
          path.join(__dirname, '../dist/icon.png'),
        ]
      : [
          path.join(__dirname, '../build/icon.png'),
          path.join(__dirname, '../dist/icon.png'),
        ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

// Register privileged custom protocol for safe local preview & generated thumbnails
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'velo-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

const MEDIA_MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function createLocalMediaResponse(filePath: string, request: Request): Response {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MEDIA_MIME_MAP[ext] || 'application/octet-stream';
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;
      if (start >= fileSize || end < start) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${fileSize}` },
        });
      }
      const chunkSize = end - start + 1;
      const nodeStream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(chunkSize),
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
        },
      });
    }
  }

  const nodeStream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(fileSize),
      'Accept-Ranges': 'bytes',
    },
  });
}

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

function broadcastInteractiveUpdate(update: InteractiveCaptureUpdate): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('interactive:updated', update);
  }
}

async function refineSniffedMedia(sniffed: AnalyzedMedia): Promise<AnalyzedMedia> {
  const primary = sniffed.sniffedStreams?.[0];
  if (!primary) return sniffed;

  // If the sniffer captured an embedded player (e.g. private Vimeo/Wistia) or HLS master,
  // try probing it with yt-dlp using the exact captured Referer/Cookie headers to unlock all resolutions + metadata!
  if (primary.kind === 'embed' || primary.kind === 'hls' || primary.kind === 'dash') {
    try {
      const settings = store.getSettings();
      if (binaryManager.isYtDlpInstalled()) {
        const probed = await ytdlpService.analyze(primary.url, settings, primary.headers);
        return {
          ...probed,
          url: primary.url,
          title: probed.title && probed.title !== 'Vídeo sem título' ? probed.title : sniffed.title,
          thumbnail: probed.thumbnail || sniffed.thumbnail,
          source: 'deep-sniffer',
          sniffedStreams: sniffed.sniffedStreams,
          requestHeaders: primary.headers,
        };
      }
    } catch {
      // Fall back seamlessly to direct sniffed formats + captured headers
    }
  }

  return sniffed;
}

function createSplashWindow(iconPath?: string): void {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 280,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    show: false,
    icon: iconPath,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  splashWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splashWindow.once('ready-to-show', () => {
    splashWindow?.show();
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html')).catch(() => {});
  splashWindow.on('closed', () => {
    splashWindow = null;
  });
}

function createWindow(iconPath?: string): void {
  const splashShownAt = Date.now();

  mainWindow = new BrowserWindow({
    width: 1020,
    height: 740,
    minWidth: 460,
    minHeight: 520,
    backgroundColor: '#09090B',
    frame: false,
    titleBarStyle: 'hidden',
    show: false,
    icon: iconPath,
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
    const elapsed = Date.now() - splashShownAt;
    const remaining = Math.max(0, 850 - elapsed);
    setTimeout(() => {
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.close();
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    }, remaining);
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
        const sniffed = await deepSniffPage(rawUrl);
        return refineSniffedMedia(sniffed);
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
            const sniffed = await deepSniffPage(rawUrl);
            return refineSniffedMedia(sniffed);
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
            ? 'Site não suportado diretamente. Use o Modo Profundo ou Modo Interativo (com login).'
            : message
        );
      }
    }
  );

  // Interactive browser capture (for sites requiring user login or clicking Play inside iframes)
  ipcMain.handle('interactive:start', async (_event, rawUrl: string) => {
    await interactiveCapture.start(rawUrl);
  });
  ipcMain.handle('interactive:finish', async (_event, selectedStreamId?: string) => {
    const result = await interactiveCapture.finish(selectedStreamId);
    if (!result) return null;
    return refineSniffedMedia(result);
  });
  ipcMain.handle('interactive:cancel', async () => {
    await interactiveCapture.cancel();
  });
  ipcMain.handle('interactive:clear-session', async () => {
    await InteractiveCaptureManager.clearSession();
  });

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
      const parsed = parseTorrentFileFromDisk(resolved, boostedTrackers);
      const enriched = await enrichTorrentMetadata(parsed.name);
      return {
        ...parsed,
        thumbnail: enriched.thumbnail,
        metadata: enriched.metadata,
      };
    }

    const uri = typeof input.uri === 'string' ? input.uri.trim() : '';
    if (!uri) {
      throw new Error('Informe um link Magnet ou selecione um arquivo .torrent.');
    }

    if (isMagnetLink(uri)) {
      const parsed = parseMagnetUri(uri, boostedTrackers);
      const enriched = await enrichTorrentMetadata(parsed.name);
      return {
        ...parsed,
        thumbnail: enriched.thumbnail,
        metadata: enriched.metadata,
      };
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
      const parsed = parseTorrentFileBuffer(buffer, safeTorrentUrl, 'torrent-url', boostedTrackers);
      const enriched = await enrichTorrentMetadata(parsed.name);
      return {
        ...parsed,
        thumbnail: enriched.thumbnail,
        metadata: enriched.metadata,
      };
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
  ipcMain.handle('downloads:start', (_event, request: DownloadRequest) => {
    if (!request || typeof request !== 'object' || typeof request.url !== 'string') {
      throw new Error('Solicitação de download inválida.');
    }
    return downloadManager.enqueue(request);
  });
  ipcMain.handle('downloads:start-torrent', async (_event, request: TorrentDownloadRequest) => {
    if (!request || typeof request !== 'object' || typeof request.uri !== 'string') {
      throw new Error('Solicitação de download Torrent inválida.');
    }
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
  ipcMain.handle('shell:open-external', async (_event, rawUrl: string) => {
    const safeUrl = validateTrustedExternalLink(rawUrl);
    await shell.openExternal(safeUrl);
  });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('clipboard:read-text', () => clipboard.readText());
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;

  const iconPath = resolveAppIconPath();
  createSplashWindow(iconPath);

  // Deny browser permissions (camera, mic, geolocation, notifications) by default
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  const userDataDir = app.getPath('userData');
  const thumbnailsDir = path.join(userDataDir, 'thumbnails');
  const defaultDownloadDir = path.join(app.getPath('downloads'), 'Velo');

  binaryManager = new BinaryManager(userDataDir);
  store = new AppStore(userDataDir, defaultDownloadDir);
  trackerService = new TrackerService(userDataDir);
  ytdlpService = new YtDlpService(binaryManager);
  downloadManager = new DownloadManager(binaryManager, store, userDataDir, broadcastDownloads);
  torrentManager = new TorrentManager(
    binaryManager,
    store,
    trackerService,
    userDataDir,
    broadcastDownloads
  );
  interactiveCapture = new InteractiveCaptureManager(broadcastInteractiveUpdate, iconPath);

  // Serve strictly scoped local thumbnails & downloaded media for in-app preview
  protocol.handle('velo-media', (request) => {
    try {
      const parsed = new URL(request.url);
      const resourceType = parsed.hostname; // 'thumb' | 'video'
      const rawId = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      if (!rawId || rawId.includes('/') || rawId.includes('\\') || rawId.includes('..')) {
        return new Response('Forbidden', { status: 403 });
      }

      if (resourceType === 'thumb') {
        const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
        const thumbPath = path.join(thumbnailsDir, `${safeId}.jpg`);
        if (!isPathWithinDirectories(thumbPath, [thumbnailsDir]) || !fs.existsSync(thumbPath)) {
          return new Response('Not Found', { status: 404 });
        }
        return createLocalMediaResponse(thumbPath, request);
      }

      if (resourceType === 'video') {
        const task = getUnifiedTasks().find((t) => t.id === rawId);
        if (!task?.outputPath || !fs.existsSync(task.outputPath) || isDangerousExecutable(task.outputPath)) {
          return new Response('Not Found', { status: 404 });
        }
        const resolved = path.resolve(task.outputPath);
        if (!isPathWithinDirectories(resolved, [store.getSettings().downloadDir, task.outputDir])) {
          return new Response('Forbidden', { status: 403 });
        }
        return createLocalMediaResponse(resolved, request);
      }

      return new Response('Bad Request', { status: 400 });
    } catch {
      return new Response('Internal Error', { status: 500 });
    }
  });

  registerIpcHandlers();
  createWindow(iconPath);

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
  interactiveCapture?.cancel().catch(() => {});
  downloadManager?.shutdown();
  torrentManager?.shutdown();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
