import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, DownloadTask, TorrentSettings } from '../../shared/types';
import { validateCookiesBrowser } from './security';

const ALLOWED_DEFAULT_QUALITIES = new Set(['best', '1080', '720', 'audio']);

interface PersistedState {
  settings: AppSettings;
  downloads: DownloadTask[];
}

export const DEFAULT_TORRENT_SETTINGS: TorrentSettings = {
  maxPeersPerTorrent: 200,
  maxUploadSpeedKbps: 512,
  autoInjectTrackers: true,
  enableDhtPexLpd: true,
  prioritizeMovieHeadTail: true,
  seedMinutesAfterComplete: 0,
};

export class AppStore {
  private readonly filePath: string;
  private state: PersistedState;

  constructor(dataDir: string, defaultDownloadDir: string) {
    this.filePath = path.join(dataDir, 'velo-state.json');
    const defaults: AppSettings = {
      downloadDir: defaultDownloadDir,
      maxConcurrent: 2,
      defaultQuality: 'best',
      autoDeepSniff: true,
      cookiesBrowser: 'none',
      embedMetadata: true,
      torrent: { ...DEFAULT_TORRENT_SETTINGS },
    };

    this.state = {
      settings: defaults,
      downloads: [],
    };

    this.load(defaults);
  }

  private load(defaults: AppSettings): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;

      if (parsed.settings) {
        const safeQuality = ALLOWED_DEFAULT_QUALITIES.has(parsed.settings.defaultQuality)
          ? parsed.settings.defaultQuality
          : defaults.defaultQuality;
        this.state.settings = {
          ...defaults,
          ...parsed.settings,
          downloadDir:
            typeof parsed.settings.downloadDir === 'string' && parsed.settings.downloadDir.trim()
              ? parsed.settings.downloadDir.trim()
              : defaults.downloadDir,
          defaultQuality: safeQuality,
          cookiesBrowser: validateCookiesBrowser(parsed.settings.cookiesBrowser),
          maxConcurrent: Math.min(5, Math.max(1, Number(parsed.settings.maxConcurrent) || 2)),
          torrent: {
            ...DEFAULT_TORRENT_SETTINGS,
            ...(parsed.settings.torrent ?? {}),
            maxPeersPerTorrent: Math.min(
              500,
              Math.max(
                20,
                Number(parsed.settings.torrent?.maxPeersPerTorrent) ||
                  DEFAULT_TORRENT_SETTINGS.maxPeersPerTorrent
              )
            ),
            maxUploadSpeedKbps: Math.max(
              0,
              Number(
                parsed.settings.torrent?.maxUploadSpeedKbps ??
                  DEFAULT_TORRENT_SETTINGS.maxUploadSpeedKbps
              ) || 0
            ),
          },
        };
      }

      if (Array.isArray(parsed.downloads)) {
        this.state.downloads = parsed.downloads.map((rawTask) => {
          const task: DownloadTask = {
            ...rawTask,
            kind: rawTask.kind ?? 'video',
          };
          if (
            task.status === 'downloading' ||
            task.status === 'starting' ||
            task.status === 'metadata' ||
            task.status === 'merging' ||
            task.status === 'queued' ||
            task.status === 'paused'
          ) {
            return {
              ...task,
              status: 'cancelled' as const,
              speed: undefined,
              uploadSpeed: undefined,
              eta: undefined,
              seeds: undefined,
              peers: undefined,
            };
          }
          return task;
        });
      }
    } catch {
      // Ignore corrupt file and fall back to defaults
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8');
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Best-effort persistence
    }
  }

  getSettings(): AppSettings {
    return {
      ...this.state.settings,
      torrent: { ...this.state.settings.torrent },
    };
  }

  updateSettings(partial: Partial<AppSettings>): AppSettings {
    const mergedTorrent: TorrentSettings = {
      ...this.state.settings.torrent,
      ...(partial.torrent ?? {}),
    };

    mergedTorrent.maxPeersPerTorrent = Math.min(
      500,
      Math.max(20, Number(mergedTorrent.maxPeersPerTorrent) || DEFAULT_TORRENT_SETTINGS.maxPeersPerTorrent)
    );
    mergedTorrent.maxUploadSpeedKbps = Math.max(0, Number(mergedTorrent.maxUploadSpeedKbps) || 0);
    mergedTorrent.seedMinutesAfterComplete = Math.max(
      0,
      Number(mergedTorrent.seedMinutesAfterComplete) || 0
    );

    this.state.settings = {
      ...this.state.settings,
      ...partial,
      maxConcurrent: Math.min(
        5,
        Math.max(1, Number(partial.maxConcurrent ?? this.state.settings.maxConcurrent) || 2)
      ),
      torrent: mergedTorrent,
    };
    this.save();
    return this.getSettings();
  }

  getDownloads(): DownloadTask[] {
    return this.state.downloads.map((t) => ({ ...t }));
  }

  setDownloads(tasks: DownloadTask[]): void {
    this.state.downloads = tasks.slice(0, 200);
    this.save();
  }
}
