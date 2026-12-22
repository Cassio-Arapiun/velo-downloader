import { spawn, execFile, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { DownloadTask, TorrentDownloadRequest } from '../../shared/types';
import { BinaryManager } from './binaryManager';
import { mergeProbedMetadata, probeAndGenerateThumbnail } from './mediaProbe';
import { enrichTorrentMetadata } from './movieMetadata';
import { validateSafeExternalUrl } from './security';
import { AppStore } from './store';
import { enrichMagnetWithTrackers, isMagnetLink } from './torrentParser';
import { TrackerService } from './trackers';
import { formatDuration, formatSpeed } from './utils';

interface Aria2FileStatus {
  index?: string;
  path?: string;
  length?: string;
  completedLength?: string;
  selected?: string;
}

interface Aria2StatusResponse {
  gid: string;
  status: 'active' | 'waiting' | 'paused' | 'error' | 'complete' | 'removed';
  totalLength?: string;
  completedLength?: string;
  downloadSpeed?: string;
  uploadSpeed?: string;
  connections?: string;
  numSeeders?: string;
  errorMessage?: string;
  followedBy?: string[];
  bittorrent?: {
    info?: {
      name?: string;
    };
  };
  files?: Aria2FileStatus[];
}

const VIDEO_EXTS = new Set(['.mkv', '.mp4', '.avi', '.mov', '.wmv', '.m4v', '.webm', '.ts']);

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error('Não foi possível alocar porta local para o motor Torrent.')));
      }
    });
  });
}

function killProcessTree(proc: ChildProcess): void {
  if (!proc.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {
      // Ignore
    });
  } else {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore
    }
  }
}

export function pickPrimaryMediaOutputPath(files: Aria2FileStatus[] | undefined): string | undefined {
  if (!Array.isArray(files) || files.length === 0) return undefined;
  const selected = files.filter((f) => f.selected !== 'false' && f.path);
  const candidates = selected.length > 0 ? selected : files.filter((f) => f.path);
  if (candidates.length === 0) return undefined;

  // Prefer the largest non-sample video file so clicking Play opens the actual movie
  const videos = candidates
    .filter((f) => {
      const p = f.path ?? '';
      return VIDEO_EXTS.has(path.extname(p).toLowerCase()) && !/sample/i.test(path.basename(p));
    })
    .sort((a, b) => Number(b.length ?? 0) - Number(a.length ?? 0));

  if (videos[0]?.path) return videos[0].path;

  // Fallback to largest file overall
  const largest = [...candidates].sort((a, b) => Number(b.length ?? 0) - Number(a.length ?? 0));
  return largest[0]?.path;
}

export class TorrentManager {
  private tasks: DownloadTask[] = [];
  private daemonProc: ChildProcess | null = null;
  private rpcPort: number | null = null;
  private rpcSecret: string = crypto.randomBytes(16).toString('hex');
  private startingDaemon: Promise<void> | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly aria2DataDir: string;
  private readonly thumbnailsDir: string;
  private enrichedTaskIds = new Set<string>();

  constructor(
    private readonly binaryManager: BinaryManager,
    private readonly store: AppStore,
    private readonly trackerService: TrackerService,
    userDataDir: string,
    private readonly onUpdate: () => void
  ) {
    this.aria2DataDir = path.join(userDataDir, 'aria2');
    this.thumbnailsDir = path.join(userDataDir, 'thumbnails');
    this.tasks = this.store.getDownloads().filter((t) => t.kind === 'torrent');
  }

  getTasks(): DownloadTask[] {
    return this.tasks.map((t) => ({ ...t }));
  }

  hasTask(taskId: string): boolean {
    return this.tasks.some((t) => t.id === taskId);
  }

  private async rpcCall<T>(method: string, params: unknown[] = []): Promise<T> {
    if (!this.rpcPort) {
      throw new Error('Daemon aria2c não inicializado.');
    }

    const res = await fetch(`http://127.0.0.1:${this.rpcPort}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: crypto.randomUUID(),
        method,
        params: [`token:${this.rpcSecret}`, ...params],
      }),
      signal: AbortSignal.timeout(8_000),
    });

    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) {
      throw new Error(json.error.message || `Erro RPC aria2 (${method})`);
    }
    return json.result as T;
  }

  private async ensureDaemon(): Promise<void> {
    if (this.daemonProc && !this.daemonProc.killed && this.rpcPort) {
      try {
        await this.rpcCall('aria2.getVersion');
        return;
      } catch {
        // Restart cleanly below
      }
    }

    if (this.startingDaemon) {
      return this.startingDaemon;
    }

    this.startingDaemon = (async () => {
      if (!this.binaryManager.isAria2Installed()) {
        await this.binaryManager.ensureAria2();
      }
      if (!this.binaryManager.isAria2Installed()) {
        throw new Error('Motor Torrent (aria2c) não pôde ser instalado.');
      }

      fs.mkdirSync(this.aria2DataDir, { recursive: true });
      const port = await findFreePort();
      this.rpcPort = port;
      this.rpcSecret = crypto.randomBytes(16).toString('hex');

      const settings = this.store.getSettings();
      const tCfg = settings.torrent;
      const trackers = tCfg.autoInjectTrackers ? this.trackerService.getTrackers() : [];

      const dhtPath = path.join(this.aria2DataDir, 'dht.dat');
      const dht6Path = path.join(this.aria2DataDir, 'dht6.dat');
      const rpcConfPath = path.join(this.aria2DataDir, 'rpc.conf');

      // Keep RPC secret in a restricted config file rather than exposing it in process arguments
      fs.writeFileSync(rpcConfPath, `rpc-secret=${this.rpcSecret}\n`, {
        encoding: 'utf-8',
        mode: 0o600,
      });

      const args: string[] = [
        `--conf-path=${rpcConfPath}`,
        '--enable-rpc=true',
        '--rpc-listen-all=false',
        `--rpc-listen-port=${port}`,
        '--rpc-allow-origin-all=false',
        '--continue=true',
        '--allow-overwrite=false',
        '--auto-file-renaming=false',
        '--file-allocation=trunc',
        '--disk-cache=64M',
        '--max-connection-per-server=16',
        '--split=16',
        '--min-split-size=1M',
        `--max-concurrent-downloads=${settings.maxConcurrent}`,
        // High-speed & high-peer BitTorrent tuning
        `--enable-dht=${tCfg.enableDhtPexLpd ? 'true' : 'false'}`,
        `--enable-dht6=${tCfg.enableDhtPexLpd ? 'true' : 'false'}`,
        `--dht-file-path=${dhtPath}`,
        `--dht-file-path6=${dht6Path}`,
        '--dht-entry-point=router.bittorrent.com:6881',
        '--dht-entry-point6=router.bittorrent.com:6881',
        `--enable-peer-exchange=${tCfg.enableDhtPexLpd ? 'true' : 'false'}`,
        `--bt-enable-lpd=${tCfg.enableDhtPexLpd ? 'true' : 'false'}`,
        `--bt-max-peers=${tCfg.maxPeersPerTorrent}`,
        '--bt-request-peer-speed-limit=20M',
        '--bt-max-open-files=200',
        '--bt-min-crypto-level=plain',
        '--bt-require-crypto=false',
        '--bt-force-encryption=false',
        '--bt-detach-seed-only=true',
        '--bt-save-metadata=true',
        '--bt-load-saved-metadata=true',
        '--bt-hash-check-seed=true',
        '--follow-torrent=true',
        `--seed-time=${tCfg.seedMinutesAfterComplete}`,
        `--max-overall-upload-limit=${tCfg.maxUploadSpeedKbps > 0 ? `${tCfg.maxUploadSpeedKbps}K` : '0'}`,
        '--listen-port=6881-6999',
        '--dht-listen-port=6881-6999',
        '--peer-agent=qBittorrent/4.6.5',
        '--peer-id-prefix=-qB4650-',
      ];

      if (tCfg.prioritizeMovieHeadTail) {
        args.push('--bt-prioritize-piece=head=32M,tail=32M');
      }

      if (trackers.length > 0) {
        args.push(`--bt-tracker=${trackers.join(',')}`);
      }

      const proc = spawn(this.binaryManager.getAria2Path(), args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore'],
      });

      this.daemonProc = proc;
      proc.on('exit', () => {
        if (this.daemonProc === proc) {
          this.daemonProc = null;
          this.rpcPort = null;
        }
      });

      // Wait for RPC readiness (up to 6s)
      const deadline = Date.now() + 6_000;
      while (Date.now() < deadline) {
        try {
          await this.rpcCall('aria2.getVersion');
          return;
        } catch {
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      throw new Error('Tempo esgotado ao iniciar o motor Torrent (aria2c).');
    })();

    try {
      await this.startingDaemon;
    } finally {
      this.startingDaemon = null;
    }
  }

  async applyRuntimeSettings(): Promise<void> {
    if (!this.daemonProc || !this.rpcPort) return;
    const settings = this.store.getSettings();
    const tCfg = settings.torrent;
    const trackers = tCfg.autoInjectTrackers ? this.trackerService.getTrackers() : [];

    const options: Record<string, string> = {
      'max-concurrent-downloads': String(settings.maxConcurrent),
      'bt-max-peers': String(tCfg.maxPeersPerTorrent),
      'max-overall-upload-limit':
        tCfg.maxUploadSpeedKbps > 0 ? `${tCfg.maxUploadSpeedKbps}K` : '0',
    };

    if (trackers.length > 0) {
      options['bt-tracker'] = trackers.join(',');
    }

    try {
      await this.rpcCall('aria2.changeGlobalOption', [options]);
    } catch {
      // Applied on next daemon start
    }
  }

  async startTorrent(req: TorrentDownloadRequest): Promise<DownloadTask> {
    await this.ensureDaemon();

    const settings = this.store.getSettings();
    const tCfg = settings.torrent;
    const outputDir = req.outputDir?.trim() || path.join(settings.downloadDir, 'Torrents');
    fs.mkdirSync(outputDir, { recursive: true });

    const task: DownloadTask = {
      id: crypto.randomUUID(),
      kind: 'torrent',
      url: req.uri,
      pageUrl: req.uri,
      title: req.title || 'Torrent',
      domain: 'BitTorrent',
      thumbnail: req.thumbnail,
      formatLabel: 'Torrent',
      formatSpec: 'torrent',
      mode: 'video',
      outputDir,
      status: req.sourceType === 'magnet' ? 'metadata' : 'starting',
      progress: 0,
      infoHash: req.infoHash,
      torrentFilePath: req.torrentFilePath,
      selectedFileIndices: req.selectedFileIndices,
      prioritizeStreaming: req.prioritizeStreaming ?? tCfg.prioritizeMovieHeadTail,
      metadata: req.metadata,
      createdAt: Date.now(),
    };

    if (req.thumbnail) {
      this.enrichedTaskIds.add(task.id);
    }

    this.tasks.unshift(task);
    this.onUpdate();

    try {
      const gid = await this.submitToAria2(task, req.sourceType);
      task.aria2Gid = gid;
      this.onUpdate();
      this.ensurePolling();
      return { ...task };
    } catch (err) {
      task.status = 'error';
      task.error = err instanceof Error ? err.message : 'Falha ao iniciar download Torrent.';
      this.onUpdate();
      return { ...task };
    }
  }

  private async submitToAria2(
    task: DownloadTask,
    sourceType: 'magnet' | 'torrent-file' | 'torrent-url'
  ): Promise<string> {
    const settings = this.store.getSettings();
    const tCfg = settings.torrent;
    const trackers = tCfg.autoInjectTrackers ? this.trackerService.getTrackers() : [];

    const options: Record<string, string> = {
      dir: task.outputDir,
      'bt-max-peers': String(tCfg.maxPeersPerTorrent),
      'bt-request-peer-speed-limit': '20M',
      'seed-time': String(tCfg.seedMinutesAfterComplete),
      'bt-prioritize-piece':
        task.prioritizeStreaming ?? tCfg.prioritizeMovieHeadTail ? 'head=32M,tail=32M' : '',
    };

    if (!options['bt-prioritize-piece']) {
      delete options['bt-prioritize-piece'];
    }

    if (trackers.length > 0) {
      options['bt-tracker'] = trackers.join(',');
    }

    if (task.selectedFileIndices && task.selectedFileIndices.length > 0) {
      options['select-file'] = task.selectedFileIndices.join(',');
    }

    if (sourceType === 'torrent-file' && task.torrentFilePath && fs.existsSync(task.torrentFilePath)) {
      const base64 = fs.readFileSync(task.torrentFilePath).toString('base64');
      return this.rpcCall<string>('aria2.addTorrent', [base64, [], options]);
    }

    const targetUri = isMagnetLink(task.url)
      ? enrichMagnetWithTrackers(task.url, trackers)
      : validateSafeExternalUrl(task.url);

    return this.rpcCall<string>('aria2.addUri', [[targetUri], options]);
  }

  async pause(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task || !task.aria2Gid) return;
    try {
      await this.rpcCall('aria2.forcePause', [task.aria2Gid]);
      task.status = 'paused';
      task.speed = undefined;
      task.uploadSpeed = undefined;
      task.eta = undefined;
      this.onUpdate();
    } catch {
      // Ignore if already stopped
    }
  }

  async resume(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;
    if (!task.aria2Gid) {
      await this.retry(taskId);
      return;
    }
    try {
      await this.rpcCall('aria2.unpause', [task.aria2Gid]);
      task.status = 'downloading';
      this.onUpdate();
      this.ensurePolling();
    } catch {
      await this.retry(taskId);
    }
  }

  async cancel(taskId: string): Promise<void> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;

    if (task.aria2Gid && this.rpcPort) {
      try {
        await this.rpcCall('aria2.forceRemove', [task.aria2Gid]);
      } catch {
        // Already removed or stopped
      }
      try {
        await this.rpcCall('aria2.removeDownloadResult', [task.aria2Gid]);
      } catch {
        // Ignore
      }
    }

    if (task.status !== 'completed') {
      task.status = 'cancelled';
      task.speed = undefined;
      task.uploadSpeed = undefined;
      task.eta = undefined;
      task.seeds = undefined;
      task.peers = undefined;
      task.aria2Gid = undefined;
      this.onUpdate();
    }
  }

  async retry(taskId: string): Promise<DownloadTask | null> {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    await this.ensureDaemon();

    const sourceType: 'magnet' | 'torrent-file' | 'torrent-url' = task.torrentFilePath
      ? 'torrent-file'
      : isMagnetLink(task.url)
        ? 'magnet'
        : 'torrent-url';

    task.status = sourceType === 'magnet' ? 'metadata' : 'starting';
    task.error = undefined;
    task.completedAt = undefined;
    this.onUpdate();

    try {
      task.aria2Gid = await this.submitToAria2(task, sourceType);
      this.onUpdate();
      this.ensurePolling();
      return { ...task };
    } catch (err) {
      task.status = 'error';
      task.error = err instanceof Error ? err.message : 'Falha ao reiniciar Torrent.';
      this.onUpdate();
      return { ...task };
    }
  }

  async remove(taskId: string): Promise<void> {
    await this.cancel(taskId);
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    this.onUpdate();
  }

  clearCompleted(): void {
    this.tasks = this.tasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'cancelled' && t.status !== 'error'
    );
    this.onUpdate();
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      this.pollActiveTasks().catch(() => {
        // Ignore transient poll errors
      });
    }, 900);
  }

  private async pollActiveTasks(): Promise<void> {
    const tracked = this.tasks.filter(
      (t) =>
        t.aria2Gid &&
        (t.status === 'queued' ||
          t.status === 'starting' ||
          t.status === 'metadata' ||
          t.status === 'downloading' ||
          t.status === 'paused')
    );

    if (tracked.length === 0) {
      if (this.pollTimer) {
        clearInterval(this.pollTimer);
        this.pollTimer = null;
      }
      return;
    }

    let changed = false;

    for (const task of tracked) {
      if (!task.aria2Gid) continue;
      try {
        const st = await this.rpcCall<Aria2StatusResponse>('aria2.tellStatus', [task.aria2Gid]);

        // Seamless Magnet metadata -> actual movie download handoff
        if (st.followedBy && st.followedBy.length > 0) {
          task.aria2Gid = st.followedBy[0];
          task.status = 'downloading';
          changed = true;
          continue;
        }

        const btName = st.bittorrent?.info?.name?.trim();
        if (btName && btName !== task.title) {
          task.title = btName;
          changed = true;
          if (!task.thumbnail && !this.enrichedTaskIds.has(task.id)) {
            this.enrichedTaskIds.add(task.id);
            enrichTorrentMetadata(btName)
              .then((info) => {
                if (info.thumbnail && !task.thumbnail) task.thumbnail = info.thumbnail;
                task.metadata = { ...task.metadata, ...info.metadata };
                this.onUpdate();
              })
              .catch(() => {});
          }
        }

        const total = Number(st.totalLength ?? 0);
        const completed = Number(st.completedLength ?? 0);
        const dlSpeed = Number(st.downloadSpeed ?? 0);
        const ulSpeed = Number(st.uploadSpeed ?? 0);
        const peers = Number(st.connections ?? 0);
        const seeds = Number(st.numSeeders ?? 0);

        const isMetadataOnly = !st.bittorrent?.info && total <= 0 && st.status === 'active';

        if (st.status === 'active') {
          task.status = isMetadataOnly ? 'metadata' : 'downloading';
          task.totalBytes = total > 0 ? total : task.totalBytes;
          task.downloadedBytes = completed > 0 ? completed : task.downloadedBytes;
          task.progress =
            total > 0 ? Math.min(99.9, Number(((completed / total) * 100).toFixed(1))) : 0;
          task.speed = dlSpeed > 0 ? formatSpeed(dlSpeed) : undefined;
          task.uploadSpeed = ulSpeed > 0 ? formatSpeed(ulSpeed) : undefined;
          task.peers = peers;
          task.seeds = seeds;
          if (dlSpeed > 0 && total > completed) {
            task.eta = formatDuration((total - completed) / dlSpeed);
          } else {
            task.eta = undefined;
          }
          const primaryPath = pickPrimaryMediaOutputPath(st.files);
          if (primaryPath) task.outputPath = primaryPath;
          changed = true;
        } else if (st.status === 'waiting') {
          task.status = 'queued';
          task.speed = undefined;
          task.uploadSpeed = undefined;
          task.eta = undefined;
          changed = true;
        } else if (st.status === 'paused') {
          task.status = 'paused';
          task.speed = undefined;
          task.uploadSpeed = undefined;
          task.eta = undefined;
          changed = true;
        } else if (st.status === 'complete') {
          // If it was a metadata GID without followedBy yet, give one cycle; otherwise mark completed
          if (st.bittorrent?.info || total > 0) {
            task.status = 'completed';
            task.progress = 100;
            task.totalBytes = total > 0 ? total : task.totalBytes;
            task.downloadedBytes = total > 0 ? total : task.downloadedBytes;
            task.speed = undefined;
            task.uploadSpeed = undefined;
            task.eta = undefined;
            task.completedAt = Date.now();
            const primaryPath = pickPrimaryMediaOutputPath(st.files);
            if (primaryPath) {
              task.outputPath = primaryPath;
              const needThumb = !task.thumbnail && !task.localThumbnailPath;
              probeAndGenerateThumbnail(
                primaryPath,
                task.id,
                this.thumbnailsDir,
                this.binaryManager,
                needThumb
              )
                .then((probed) => {
                  task.metadata = mergeProbedMetadata(task.metadata, probed);
                  if (probed.thumbnailPath) {
                    task.localThumbnailPath = probed.thumbnailPath;
                  }
                  this.onUpdate();
                })
                .catch(() => {});
            }
            task.aria2Gid = undefined;
            changed = true;
          }
        } else if (st.status === 'error') {
          task.status = 'error';
          task.error = st.errorMessage || 'Erro no download Torrent.';
          task.speed = undefined;
          task.uploadSpeed = undefined;
          task.eta = undefined;
          task.aria2Gid = undefined;
          changed = true;
        } else if (st.status === 'removed') {
          if (task.status !== 'cancelled') {
            task.status = 'cancelled';
            task.speed = undefined;
            task.uploadSpeed = undefined;
            task.eta = undefined;
            task.aria2Gid = undefined;
            changed = true;
          }
        }
      } catch {
        // Ignore single poll glitch
      }
    }

    if (changed) {
      this.onUpdate();
    }
  }

  shutdown(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.daemonProc) {
      const proc = this.daemonProc;
      this.daemonProc = null;
      if (this.rpcPort) {
        this.rpcCall('aria2.forceShutdown').catch(() => {});
      }
      setTimeout(() => killProcessTree(proc), 150);
    }

    try {
      const rpcConfPath = path.join(this.aria2DataDir, 'rpc.conf');
      if (fs.existsSync(rpcConfPath)) fs.unlinkSync(rpcConfPath);
    } catch {
      // Best-effort secret cleanup
    }
  }
}
