import type { SniffedStream } from '../../shared/types';
import { formatBytes } from './utils';

export interface InterceptedCandidate {
  url: string;
  mimeType?: string;
  contentLength?: number;
  headers: Record<string, string>;
}

const IGNORED_EXTENSIONS = [
  '.ts',
  '.m4s',
  '.m4a',
  '.aac',
  '.vtt',
  '.srt',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.svg',
  '.css',
  '.js',
  '.json',
  '.woff',
  '.woff2',
  '.ico',
];

const AD_OR_TRACKER_PATTERNS = [
  /doubleclick\.net/i,
  /googlesyndication\.com/i,
  /google-analytics\.com/i,
  /googletagmanager\.com/i,
  /imasdk\.googleapis\.com/i,
  /adservice\./i,
  /\/ads?\//i,
  /pixel\./i,
  /beacon/i,
  /telemetry/i,
  /preview.*thumb/i,
  /storyboard/i,
];

const DRM_SIGNAL_PATTERNS = [
  /widevine/i,
  /playready/i,
  /fairplay/i,
  /\/license(\?|$|\/)/i,
  /drm[-_.]?license/i,
  /cwip-shaka-proxy/i,
  /vudrm/i,
  /ezdrm/i,
  /pallycon/i,
  /axinom/i,
  /drmtoday/i,
];

const EMBED_PLAYER_PATTERNS: Array<{ rx: RegExp; label: string; score: number }> = [
  { rx: /^https?:\/\/player\.vimeo\.com\/video\/\d+/i, label: 'Player Vimeo Embutido', score: 140 },
  { rx: /^https?:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/[a-zA-Z0-9_-]{6,}/i, label: 'Player YouTube Embutido', score: 138 },
  { rx: /^https?:\/\/fast\.wistia\.(?:net|com)\/embed\/(?:iframe|medias)\/[a-zA-Z0-9]+/i, label: 'Player Wistia Embutido', score: 136 },
  { rx: /^https?:\/\/iframe\.mediadelivery\.net\/(?:embed|play)\//i, label: 'Player Bunny Stream', score: 134 },
  { rx: /^https?:\/\/(?:www\.)?loom\.com\/embed\/[a-zA-Z0-9]+/i, label: 'Player Loom Embutido', score: 134 },
  { rx: /^https?:\/\/(?:www\.)?dailymotion\.com\/embed\/video\/[a-zA-Z0-9]+/i, label: 'Player Dailymotion', score: 130 },
];

export function isDrmLicenseRequest(url: string, mimeType = ''): boolean {
  const lowerMime = mimeType.toLowerCase();
  if (lowerMime.includes('application/octet-stream') && /license|drm|widevine|fairplay/i.test(url)) {
    return true;
  }
  return DRM_SIGNAL_PATTERNS.some((rx) => rx.test(url));
}

function getPathWithoutQuery(url: string): string {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return url.toLowerCase().split('?')[0];
  }
}

export function classifyMediaCandidate(
  candidate: InterceptedCandidate
): Omit<SniffedStream, 'id'> | null {
  const { url, mimeType = '', contentLength, headers } = candidate;
  if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
    return null;
  }

  if (AD_OR_TRACKER_PATTERNS.some((rx) => rx.test(url)) || isDrmLicenseRequest(url, mimeType)) {
    return null;
  }

  // 0. Known embedded video player iframes (e.g. private Vimeo / Wistia / YouTube inside courses)
  for (const embed of EMBED_PLAYER_PATTERNS) {
    if (embed.rx.test(url)) {
      return {
        url,
        kind: 'embed',
        mimeType: 'text/html',
        label: embed.label,
        headers,
        score: embed.score,
      };
    }
  }

  const pathname = getPathWithoutQuery(url);
  const lowerUrl = url.toLowerCase();
  const lowerMime = mimeType.toLowerCase().split(';')[0].trim();

  // Reject individual media segments and non-video static assets
  if (IGNORED_EXTENSIONS.some((ext) => pathname.endsWith(ext))) {
    return null;
  }

  // 1. HLS Manifest (.m3u8)
  const isHls =
    pathname.endsWith('.m3u8') ||
    lowerUrl.includes('.m3u8?') ||
    lowerMime === 'application/vnd.apple.mpegurl' ||
    lowerMime === 'application/x-mpegurl' ||
    lowerMime === 'audio/mpegurl';

  if (isHls) {
    let score = 110;
    if (/master|playlist|index|manifest/i.test(pathname)) score += 25;
    if (/1080|2160|4k|uhd|hd/i.test(lowerUrl)) score += 10;
    if (/audio|sub|caption/i.test(pathname)) score -= 40;

    return {
      url,
      kind: 'hls',
      mimeType: lowerMime || 'application/vnd.apple.mpegurl',
      contentLength,
      label: /master/i.test(pathname) ? 'Stream HLS Master (Adaptativo)' : 'Stream HLS (.m3u8)',
      headers,
      score,
    };
  }

  // 2. DASH Manifest (.mpd)
  const isDash =
    pathname.endsWith('.mpd') ||
    lowerUrl.includes('.mpd?') ||
    lowerMime === 'application/dash+xml';

  if (isDash) {
    return {
      url,
      kind: 'dash',
      mimeType: lowerMime || 'application/dash+xml',
      contentLength,
      label: 'Stream DASH (.mpd)',
      headers,
      score: 105,
    };
  }

  // 3. Direct video file (.mp4, .webm, .mov, .m4v, video/*)
  const isDirectExt =
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.webm') ||
    pathname.endsWith('.mov') ||
    pathname.endsWith('.m4v') ||
    pathname.endsWith('.mkv');

  const isVideoMime =
    lowerMime.startsWith('video/') &&
    lowerMime !== 'video/mp2t' &&
    lowerMime !== 'video/iso.segment';

  if (isDirectExt || isVideoMime) {
    // Filter out tiny animations / placeholder videos under 200KB when content-length is known
    if (contentLength !== undefined && contentLength > 0 && contentLength < 200_000) {
      return null;
    }

    let score = 70;
    if (contentLength && contentLength > 5_000_000) score += 20;
    else if (contentLength && contentLength > 1_000_000) score += 10;
    if (pathname.endsWith('.mp4') || lowerMime === 'video/mp4') score += 8;
    if (/1080|720|hd/i.test(lowerUrl)) score += 5;

    const extLabel = pathname.endsWith('.webm')
      ? 'WebM'
      : pathname.endsWith('.mov')
        ? 'MOV'
        : 'MP4';
    const sizeStr = contentLength ? ` · ${formatBytes(contentLength)}` : '';

    return {
      url,
      kind: 'direct',
      mimeType: lowerMime || 'video/mp4',
      contentLength,
      label: `Vídeo Direto (${extLabel}${sizeStr})`,
      headers,
      score,
    };
  }

  return null;
}

export function deduplicateAndRankStreams(candidates: InterceptedCandidate[]): SniffedStream[] {
  const byUrl = new Map<string, Omit<SniffedStream, 'id'>>();

  for (const candidate of candidates) {
    const classified = classifyMediaCandidate(candidate);
    if (!classified) continue;

    const existing = byUrl.get(classified.url);
    if (!existing || classified.score > existing.score) {
      byUrl.set(classified.url, classified);
    }
  }

  return Array.from(byUrl.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map((item, idx) => ({
      ...item,
      id: `stream-${idx + 1}`,
    }));
}
