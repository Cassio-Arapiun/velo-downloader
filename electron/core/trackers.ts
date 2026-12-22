import fs from 'node:fs';
import path from 'node:path';

/**
 * Curated high-availability public BitTorrent trackers (UDP + HTTP + HTTPS)
 * selected for fast peer/seed discovery and low latency.
 */
export const DEFAULT_BEST_TRACKERS: string[] = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://opentracker.io:6969/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker-udp.gbitt.info:80/announce',
  'udp://p4p.arenabg.com:1337/announce',
  'udp://tracker.tryhackx.org:6969/announce',
  'udp://ttk2.nbaonlineservice.com:6969/announce',
  'udp://retracker01-msk-virt.corbina.net:80/announce',
  'udp://wepzone.net:6969/announce',
  'udp://tracker.fnix.xyz:6969/announce',
  'udp://evan.im:6969/announce',
  'udp://bandito.byterunner.io:6969/announce',
  'udp://martin-gebhardt.eu:25/announce',
  'udp://d40969.acod.regrucolo.ru:6969/announce',
  'udp://1c.premierzal.ru:6969/announce',
  'https://tracker.opentrackr.org:443/announce',
  'https://tracker.tamersunion.org:443/announce',
  'https://tracker.gbitt.info:443/announce',
  'https://tracker.lilithraws.org:443/announce',
  'http://tracker.opentrackr.org:1337/announce',
  'http://tracker.gbitt.info:80/announce',
  'http://open.acgnxtracker.com:80/announce',
  'http://tracker.dler.org:6969/announce',
  'http://tracker.mywaifu.best:6969/announce',
];

const LIVE_TRACKER_SOURCES = [
  'https://raw.githubusercontent.com/ngosang/trackerslist/master/trackers_best.txt',
  'https://cdn.jsdelivr.net/gh/ngosang/trackerslist@master/trackers_best.txt',
];

interface CachedTrackersFile {
  updatedAt: number;
  trackers: string[];
}

export function sanitizeTrackerList(lines: string[]): string[] {
  const unique = new Set<string>();
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(udp|https?):\/\/[^\s]+$/i.test(trimmed)) {
      unique.add(trimmed);
    }
  }
  return Array.from(unique);
}

export class TrackerService {
  private readonly cachePath: string;
  private trackers: string[] = [...DEFAULT_BEST_TRACKERS];
  private updatedAt = 0;

  constructor(dataDir: string) {
    this.cachePath = path.join(dataDir, 'trackers-cache.json');
    this.loadCache();
  }

  private loadCache(): void {
    try {
      if (!fs.existsSync(this.cachePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf-8')) as CachedTrackersFile;
      if (Array.isArray(parsed.trackers) && parsed.trackers.length > 0) {
        this.trackers = sanitizeTrackerList([...parsed.trackers, ...DEFAULT_BEST_TRACKERS]);
        this.updatedAt = Number(parsed.updatedAt) || 0;
      }
    } catch {
      // Fall back to curated defaults
    }
  }

  private saveCache(): void {
    try {
      fs.mkdirSync(path.dirname(this.cachePath), { recursive: true });
      fs.writeFileSync(
        this.cachePath,
        JSON.stringify({ updatedAt: this.updatedAt, trackers: this.trackers }, null, 2),
        'utf-8'
      );
    } catch {
      // Best-effort
    }
  }

  getTrackers(): string[] {
    return [...this.trackers];
  }

  getUpdatedAt(): number {
    return this.updatedAt;
  }

  isStale(maxAgeMs = 24 * 60 * 60 * 1000): boolean {
    return !this.updatedAt || Date.now() - this.updatedAt > maxAgeMs;
  }

  async refreshFromInternet(): Promise<{ count: number; updatedAt: number }> {
    for (const sourceUrl of LIVE_TRACKER_SOURCES) {
      try {
        const res = await fetch(sourceUrl, {
          headers: { 'User-Agent': 'Velo-Downloader/1.0' },
          signal: AbortSignal.timeout(12_000),
        });
        if (!res.ok) continue;
        const text = await res.text();
        const fetched = sanitizeTrackerList(text.split(/\r?\n/));
        if (fetched.length >= 10) {
          this.trackers = sanitizeTrackerList([...fetched, ...DEFAULT_BEST_TRACKERS]).slice(0, 60);
          this.updatedAt = Date.now();
          this.saveCache();
          return { count: this.trackers.length, updatedAt: this.updatedAt };
        }
      } catch {
        // Try next mirror
      }
    }

    return { count: this.trackers.length, updatedAt: this.updatedAt };
  }
}
