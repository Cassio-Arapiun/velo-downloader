import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  normalizeUrl,
  extractDomain,
  formatBytes,
  formatDuration,
  sanitizeFilename,
} from '../electron/core/utils';
import { parseYtDlpInfo, type RawYtDlpInfo } from '../electron/core/formatParser';
import { parseYtDlpLine } from '../electron/core/progressParser';
import {
  classifyMediaCandidate,
  deduplicateAndRankStreams,
  isDrmLicenseRequest,
} from '../electron/core/snifferParser';
import { AppStore } from '../electron/core/store';
import {
  enrichMagnetWithTrackers,
  getRecommendedMovieFileIndices,
  isMagnetLink,
  parseMagnetUri,
  parseTorrentFileBuffer,
} from '../electron/core/torrentParser';
import { DEFAULT_BEST_TRACKERS, sanitizeTrackerList } from '../electron/core/trackers';
import { pickPrimaryMediaOutputPath } from '../electron/core/torrentManager';
import {
  isBlockedLocalOrPrivateHost,
  isDangerousExecutable,
  isPathWithinDirectories,
  sanitizeHeaders,
  validateAudioFormat,
  validateCookiesBrowser,
  validateFormatSpec,
  validateSafeExternalUrl,
  validateTrustedExternalLink,
} from '../electron/core/security';
import { BinaryManager } from '../electron/core/binaryManager';
import { DownloadManager } from '../electron/core/downloadManager';
import { decodeTorrentBuffer } from '../electron/core/bencode';
import { parseReleaseName } from '../electron/core/movieMetadata';
import { parseFfmpegProbeOutput } from '../electron/core/mediaProbe';

describe('utils', () => {
  it('normalizes valid URLs and rejects invalid ones', () => {
    expect(normalizeUrl('youtube.com/watch?v=abc')).toBe('https://youtube.com/watch?v=abc');
    expect(normalizeUrl('  https://vimeo.com/12345  ')).toBe('https://vimeo.com/12345');
    expect(() => normalizeUrl('')).toThrow();
    expect(() => normalizeUrl('ftp://example.com/file.mp4')).toThrow();
    expect(() => normalizeUrl('not-a-domain')).toThrow();
  });

  it('extracts clean domain names', () => {
    expect(extractDomain('https://www.youtube.com/watch?v=123')).toBe('youtube.com');
    expect(extractDomain('https://player.vimeo.com/video/123')).toBe('player.vimeo.com');
  });

  it('formats bytes, durations, and filenames cleanly', () => {
    expect(formatBytes(1024 * 1024 * 12.5)).toBe('12.5 MB');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(sanitizeFilename('Meu Vídeo: Teste/2026? *Final*')).toBe('Meu Vídeo Teste2026 Final');
  });
});

describe('formatParser', () => {
  it('builds deduplicated video resolutions and audio options from yt-dlp info', () => {
    const mockInfo: RawYtDlpInfo = {
      title: 'Demo 4K Video',
      uploader: 'Test Channel',
      webpage_url: 'https://www.youtube.com/watch?v=demo',
      duration: 120,
      thumbnail: 'https://img.example.com/thumb.jpg',
      subtitles: { pt: [{}] },
      formats: [
        { format_id: '251', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 128, filesize: 2_000_000 },
        { format_id: '137', ext: 'mp4', height: 1080, fps: 60, vcodec: 'avc1', acodec: 'none', filesize: 40_000_000 },
        { format_id: '313', ext: 'webm', height: 2160, fps: 60, vcodec: 'vp9', acodec: 'none', filesize: 120_000_000 },
        { format_id: '22', ext: 'mp4', height: 720, fps: 30, vcodec: 'avc1', acodec: 'mp4a', filesize: 18_000_000 },
      ],
    };

    const parsed = parseYtDlpInfo(mockInfo, 'https://youtube.com/watch?v=demo');

    expect(parsed.title).toBe('Demo 4K Video');
    expect(parsed.domain).toBe('youtube.com');
    expect(parsed.hasSubtitles).toBe(true);
    expect(parsed.formats[0].id).toBe('video-best');
    expect(parsed.formats.some((f) => f.id === 'video-2160' && f.badge === '4K')).toBe(true);
    expect(parsed.formats.some((f) => f.id === 'video-1080' && f.fps === 60)).toBe(true);
    expect(parsed.formats.some((f) => f.id === 'video-720')).toBe(true);
    expect(parsed.formats.some((f) => f.id === 'audio-mp3' && f.audioFormat === 'mp3')).toBe(true);
    expect(parsed.formats.some((f) => f.id === 'audio-m4a' && f.audioFormat === 'm4a')).toBe(true);
  });
});

describe('progressParser', () => {
  it('parses structured download progress, postprocessing, and final path lines', () => {
    const prog = parseYtDlpLine('VELO_PROG|downloading| 45.3%|4530000|10000000|NA|2097152|3');
    expect(prog).toMatchObject({
      type: 'progress',
      status: 'downloading',
      percent: 45.3,
      downloadedBytes: 4530000,
      totalBytes: 10000000,
      speed: '2.00 MB/s',
      eta: '0:03',
    });

    const post = parseYtDlpLine('VELO_POST|started');
    expect(post).toEqual({ type: 'postprocess', status: 'merging', percent: 99 });

    const finalPath = parseYtDlpLine('VELO_FINAL|C:\\Users\\demo\\Downloads\\Velo\\video.mp4');
    expect(finalPath).toEqual({
      type: 'final_path',
      filePath: 'C:\\Users\\demo\\Downloads\\Velo\\video.mp4',
    });
  });
});

describe('snifferParser', () => {
  it('detects HLS, DASH, and direct MP4 while filtering segments, ads, and tiny videos', () => {
    const ranked = deduplicateAndRankStreams([
      {
        url: 'https://cdn.example.com/hls/seg_001.ts',
        mimeType: 'video/mp2t',
        headers: {},
      },
      {
        url: 'https://doubleclick.net/ads/video.mp4',
        mimeType: 'video/mp4',
        contentLength: 5_000_000,
        headers: {},
      },
      {
        url: 'https://cdn.example.com/tiny-spinner.mp4',
        mimeType: 'video/mp4',
        contentLength: 50_000,
        headers: {},
      },
      {
        url: 'https://cdn.example.com/video/clip.mp4',
        mimeType: 'video/mp4',
        contentLength: 15_000_000,
        headers: { Referer: 'https://example.com/' },
      },
      {
        url: 'https://cdn.example.com/hls/master.m3u8?token=xyz',
        mimeType: 'application/vnd.apple.mpegurl',
        headers: { Referer: 'https://example.com/' },
      },
      {
        url: 'https://cdn.example.com/dash/manifest.mpd',
        mimeType: 'application/dash+xml',
        headers: { Referer: 'https://example.com/' },
      },
    ]);

    expect(ranked).toHaveLength(3);
    expect(ranked[0].kind).toBe('hls');
    expect(ranked[1].kind).toBe('dash');
    expect(ranked[2].kind).toBe('direct');
  });

  it('rejects non-http protocols', () => {
    expect(
      classifyMediaCandidate({ url: 'blob:https://example.com/123', headers: {} })
    ).toBeNull();
  });

  it('detects embedded Vimeo/Wistia players and flags DRM license requests without classifying them as video', () => {
    expect(isDrmLicenseRequest('https://license.widevine.example.com/license')).toBe(true);
    expect(
      classifyMediaCandidate({
        url: 'https://license.widevine.example.com/license',
        mimeType: 'application/octet-stream',
        headers: {},
      })
    ).toBeNull();

    const ranked = deduplicateAndRankStreams([
      {
        url: 'https://player.vimeo.com/video/987654321?h=abcdef',
        headers: { Referer: 'https://portal.example.com/aula/1' },
      },
      {
        url: 'https://cdn.example.com/hls/master.m3u8',
        mimeType: 'application/vnd.apple.mpegurl',
        headers: {},
      },
    ]);
    expect(ranked[0].kind).toBe('embed');
    expect(ranked[0].label).toContain('Vimeo');
    expect(ranked[1].kind).toBe('hls');
  });
});

describe('torrentParser & trackers', () => {
  it('parses magnet links and enriches them with deduplicated top trackers', () => {
    const hash = '0123456789abcdef0123456789abcdef01234567';
    const magnet = `magnet:?xt=urn:btih:${hash}&dn=Interstellar+2014+1080p&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce`;
    expect(isMagnetLink(magnet)).toBe(true);

    const parsed = parseMagnetUri(magnet, DEFAULT_BEST_TRACKERS);
    expect(parsed.name).toBe('Interstellar 2014 1080p');
    expect(parsed.infoHash).toBe(hash);
    expect(parsed.originalTrackersCount).toBe(1);
    expect(parsed.boostedTrackersCount).toBe(DEFAULT_BEST_TRACKERS.length);

    const enriched = enrichMagnetWithTrackers(magnet, [
      'udp://tracker.opentrackr.org:1337/announce',
      'udp://open.stealth.si:80/announce',
    ]);
    // Should not duplicate opentrackr, should add open.stealth.si
    const trList = new URLSearchParams(enriched.slice('magnet:?'.length)).getAll('tr');
    expect(trList).toHaveLength(2);
    expect(trList).toContain('udp://open.stealth.si:80/announce');
  });

  it('decodes multi-file .torrent bencode buffers and recommends movie + subtitle files', () => {
    // Build a valid bencoded multi-file .torrent buffer
    const bencodeStr = (s: string) => `${Buffer.byteLength(s)}:${s}`;
    const infoDict =
      'd' +
      bencodeStr('files') +
      'l' +
      `d${bencodeStr('length')}i4500000000e${bencodeStr('path')}l${bencodeStr('Movie.1080p.mkv')}ee` +
      `d${bencodeStr('length')}i15000000e${bencodeStr('path')}l${bencodeStr('Sample')}${bencodeStr('sample.mkv')}ee` +
      `d${bencodeStr('length')}i85000e${bencodeStr('path')}l${bencodeStr('Movie.pt-BR.srt')}ee` +
      `d${bencodeStr('length')}i2048e${bencodeStr('path')}l${bencodeStr('README.txt')}ee` +
      'e' +
      bencodeStr('name') +
      bencodeStr('Movie.2026.1080p') +
      'e';
    const torrentBuf = Buffer.from(
      `d${bencodeStr('announce')}${bencodeStr('udp://tracker.opentrackr.org:1337/announce')}${bencodeStr('info')}${infoDict}e`,
      'utf-8'
    );

    const parsed = parseTorrentFileBuffer(
      torrentBuf,
      'C:\\Downloads\\movie.torrent',
      'torrent-file',
      DEFAULT_BEST_TRACKERS
    );

    expect(parsed.name).toBe('Movie.2026.1080p');
    expect(parsed.infoHash).toMatch(/^[a-f0-9]{40}$/);
    expect(parsed.files).toHaveLength(4);
    expect(parsed.totalLength).toBe(4500000000 + 15000000 + 85000 + 2048);

    // Smart recommendation should pick main movie (#1) + subtitle (#3), excluding sample (#2) and README (#4)
    expect(getRecommendedMovieFileIndices(parsed.files)).toEqual([1, 3]);
  });

  it('sanitizes tracker lists and picks primary movie file for playback', () => {
    const cleaned = sanitizeTrackerList([
      'udp://tracker.opentrackr.org:1337/announce',
      '  ',
      'invalid-tracker',
      'udp://tracker.opentrackr.org:1337/announce',
      'https://tracker.tamersunion.org:443/announce',
    ]);
    expect(cleaned).toEqual([
      'udp://tracker.opentrackr.org:1337/announce',
      'https://tracker.tamersunion.org:443/announce',
    ]);

    const mainMovie = pickPrimaryMediaOutputPath([
      { path: 'C:\\Torrents\\Movie\\sample.mkv', length: '15000000', selected: 'true' },
      { path: 'C:\\Torrents\\Movie\\readme.txt', length: '1024', selected: 'true' },
      { path: 'C:\\Torrents\\Movie\\Dune.2160p.mkv', length: '8500000000', selected: 'true' },
    ]);
    expect(mainMovie).toBe('C:\\Torrents\\Movie\\Dune.2160p.mkv');
  });
});

describe('AppStore', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-store-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('provides high-speed torrent defaults and recovers interrupted downloads on reload', () => {
    const store1 = new AppStore(tmpDir, 'C:\\Downloads\\Velo');
    const defaults = store1.getSettings();
    expect(defaults.torrent.maxPeersPerTorrent).toBe(200);
    expect(defaults.torrent.autoInjectTrackers).toBe(true);
    expect(defaults.torrent.enableDhtPexLpd).toBe(true);
    expect(defaults.torrent.prioritizeMovieHeadTail).toBe(true);

    store1.updateSettings({ maxConcurrent: 4, defaultQuality: '1080' });
    store1.setDownloads([
      {
        id: '1',
        kind: 'video',
        url: 'https://example.com/v.mp4',
        pageUrl: 'https://example.com',
        title: 'Interrupted',
        domain: 'example.com',
        formatLabel: '1080p',
        formatSpec: 'best',
        mode: 'video',
        outputDir: 'C:\\Downloads\\Velo',
        status: 'downloading',
        progress: 50,
        createdAt: Date.now(),
      },
    ]);

    const store2 = new AppStore(tmpDir, 'C:\\Downloads\\Velo');
    expect(store2.getSettings().maxConcurrent).toBe(4);
    expect(store2.getSettings().defaultQuality).toBe('1080');
    expect(store2.getDownloads()[0].status).toBe('cancelled');
  });
});

describe('security hardening', () => {
  it('blocks SSRF targets (localhost, loopback, private LAN, cloud metadata, credentials)', () => {
    expect(isBlockedLocalOrPrivateHost('localhost')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('127.0.0.1')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('192.168.1.10')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('10.0.0.5')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('169.254.169.254')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('::1')).toBe(true);
    expect(isBlockedLocalOrPrivateHost('youtube.com')).toBe(false);

    expect(() => validateSafeExternalUrl('http://127.0.0.1:6800/jsonrpc')).toThrow();
    expect(() => validateSafeExternalUrl('http://user:pass@example.com/v.mp4')).toThrow();
    expect(validateSafeExternalUrl('https://vimeo.com/12345')).toBe('https://vimeo.com/12345');
  });

  it('detects dangerous executable extensions and validates allowed file paths', () => {
    expect(isDangerousExecutable('C:\\Downloads\\Movie.exe')).toBe(true);
    expect(isDangerousExecutable('C:\\Downloads\\script.ps1')).toBe(true);
    expect(isDangerousExecutable('C:\\Downloads\\setup.bat')).toBe(true);
    expect(isDangerousExecutable('C:\\Downloads\\Movie.1080p.mkv')).toBe(false);
    expect(isDangerousExecutable('C:\\Downloads\\Movie.mp4')).toBe(false);

    expect(
      isPathWithinDirectories('C:\\Downloads\\Velo\\movie.mp4', ['C:\\Downloads\\Velo'])
    ).toBe(true);
    expect(
      isPathWithinDirectories('C:\\Windows\\System32\\cmd.exe', ['C:\\Downloads\\Velo'])
    ).toBe(false);
  });

  it('strips CRLF injection in headers and enforces allowlists on yt-dlp args', () => {
    const clean = sanitizeHeaders({
      Referer: "https://example.com/\r\nX-Injected: evil",
      'X-Evil-Header': 'blocked',
    });
    expect(clean.Referer).toBe('https://example.com/X-Injected: evil');
    expect(clean['X-Evil-Header']).toBeUndefined();

    expect(validateCookiesBrowser('chrome')).toBe('chrome');
    expect(validateCookiesBrowser('chrome; rm -rf /')).toBe('none');
    expect(validateAudioFormat('m4a')).toBe('m4a');
    expect(validateAudioFormat('mp3 --exec calc')).toBe('mp3');
    expect(validateFormatSpec('bestvideo[height<=1080]+bestaudio/best')).toBe(
      'bestvideo[height<=1080]+bestaudio/best'
    );
    expect(validateFormatSpec('best --exec calc.exe')).not.toContain('--exec');
  });

  it('rejects excessively nested bencode payloads to prevent stack overflow', () => {
    const nested = Buffer.from('l'.repeat(80) + 'e'.repeat(80), 'ascii');
    expect(() => decodeTorrentBuffer(nested)).toThrow(/profundidade/i);
  });

  it('restricts external credit links to trusted HTTPS domains', () => {
    expect(validateTrustedExternalLink('https://github.com/Cassio-Arapiun/velo-downloader')).toBe(
      'https://github.com/Cassio-Arapiun/velo-downloader'
    );
    expect(() => validateTrustedExternalLink('http://github.com/Cassio-Arapiun')).toThrow();
    expect(() => validateTrustedExternalLink('file:///C:/Windows/System32/cmd.exe')).toThrow();
    expect(() => validateTrustedExternalLink('https://evil.example.com/phish')).toThrow();
  });

  it('sanitizes tampered or corrupted persisted settings cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-corrupt-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'velo-state.json'),
        JSON.stringify({
          settings: {
            downloadDir: '   ',
            maxConcurrent: 999,
            defaultQuality: 'hacked',
            cookiesBrowser: 'chrome --evil',
          },
          downloads: [],
        })
      );
      const store = new AppStore(tmpDir, 'C:\\Safe\\Velo');
      const s = store.getSettings();
      expect(s.downloadDir).toBe('C:\\Safe\\Velo');
      expect(s.maxConcurrent).toBe(5);
      expect(s.defaultQuality).toBe('best');
      expect(s.cookiesBrowser).toBe('none');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('DownloadManager & packaging assets', () => {
  it('enforces SSRF checks on enqueue and manages task cancellation/cleanup', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-dm-'));
    try {
      const bm = new BinaryManager(tmpDir);
      const store = new AppStore(tmpDir, path.join(tmpDir, 'dl'));
      const dm = new DownloadManager(bm, store, tmpDir, () => {});

      expect(() =>
        dm.enqueue({
          url: 'http://127.0.0.1:8080/secret.mp4',
          pageUrl: 'http://127.0.0.1:8080/',
          title: 'Local',
          domain: '127.0.0.1',
          formatLabel: 'MP4',
          formatSpec: 'best',
          mode: 'video',
        })
      ).toThrow();

      // Enqueue valid external URL when yt-dlp is not installed -> fails gracefully with status=error
      const task = dm.enqueue({
        url: 'https://example.com/video.mp4',
        pageUrl: 'https://example.com',
        title: 'Test Video',
        domain: 'example.com',
        formatLabel: 'MP4',
        formatSpec: 'best',
        mode: 'video',
      });
      expect(dm.hasTask(task.id)).toBe(true);
      dm.clearCompleted();
      expect(dm.getTasks()).toHaveLength(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ships valid app icon assets and splash screen', () => {
    const icoPath = path.resolve('build/icon.ico');
    const pngPath = path.resolve('build/icon.png');
    const splashPath = path.resolve('electron/splash.html');

    expect(fs.existsSync(icoPath)).toBe(true);
    expect(fs.existsSync(pngPath)).toBe(true);
    expect(fs.existsSync(splashPath)).toBe(true);

    const icoHeader = fs.readFileSync(icoPath).subarray(0, 4);
    expect(Array.from(icoHeader)).toEqual([0, 0, 1, 0]);

    const pngHeader = fs.readFileSync(pngPath).subarray(0, 4);
    expect(Array.from(pngHeader)).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
});

describe('movieMetadata & mediaProbe', () => {
  it('parses movie and series release names into clean titles and technical specs', () => {
    const movie = parseReleaseName(
      'Dune.Part.Two.2024.2160p.WEB-DL.DDP5.1.Atmos.HDR.H265.Dual.Audio-FLUX.mkv'
    );
    expect(movie.cleanTitle).toBe('Dune Part Two');
    expect(movie.year).toBe(2024);
    expect(movie.mediaType).toBe('movie');
    expect(movie.resolution).toBe('4K (2160p)');
    expect(movie.sourceTag).toBe('WEB-DL');
    expect(movie.videoCodec).toContain('H.265');
    expect(movie.videoCodec).toContain('HDR');
    expect(movie.audioCodec).toContain('Dolby Atmos');
    expect(movie.audioCodec).toContain('Dual Áudio');

    const series = parseReleaseName('Breaking.Bad.S01E01.1080p.BluRay.x264-GROUP');
    expect(series.cleanTitle).toBe('Breaking Bad');
    expect(series.mediaType).toBe('series');
    expect(series.seasonEpisode).toBe('S01E01');
    expect(series.sourceTag).toBe('Blu-ray');
  });

  it('extracts duration, resolution, and codecs from FFmpeg probe stderr', () => {
    const sampleStderr = `
      Duration: 02:49:04.12, start: 0.000000, bitrate: 8500 kb/s
      Stream #0:0(eng): Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 23.98 fps
      Stream #0:1(por): Audio: aac (LC), 48000 Hz, 5.1, fltp
    `;
    const probed = parseFfmpegProbeOutput(sampleStderr);
    expect(probed.duration).toBe(2 * 3600 + 49 * 60 + 4);
    expect(probed.resolution).toBe('1920x1080');
    expect(probed.videoCodec).toBe('H264');
    expect(probed.audioCodec).toBe('AAC');
  });
});
