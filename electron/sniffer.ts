import { BrowserWindow, session } from 'electron';
import type { AnalyzedMedia, MediaFormatOption } from '../shared/types';
import { isBlockedLocalOrPrivateHost, sanitizeHeaders, validateSafeExternalUrl } from './core/security';
import {
  deduplicateAndRankStreams,
  type InterceptedCandidate,
} from './core/snifferParser';
import { extractDomain } from './core/utils';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

interface DomInspectionResult {
  title: string;
  thumbnail?: string;
  description?: string;
  duration?: number;
  resolution?: string;
  mediaUrls: string[];
}

export async function deepSniffPage(rawUrl: string): Promise<AnalyzedMedia> {
  const url = validateSafeExternalUrl(rawUrl);
  const partitionName = `velo-sniff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const sniffSession = session.fromPartition(partitionName, { cache: false });

  // Harden isolated sniffer session: deny all permissions and block silent file downloads
  sniffSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  sniffSession.on('will-download', (_event, item) => {
    item.cancel();
  });

  // Prevent SSRF from untrusted pages into localhost / private LAN / metadata endpoints
  sniffSession.webRequest.onBeforeRequest((details, callback) => {
    try {
      const parsed = new URL(details.url);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        isBlockedLocalOrPrivateHost(parsed.hostname)
      ) {
        callback({ cancel: true });
        return;
      }
    } catch {
      // Allow non-HTTP internal schemes like data:/blob:
    }
    callback({ cancel: false });
  });

  const requestHeadersMap = new Map<string, Record<string, string>>();
  const candidates: InterceptedCandidate[] = [];

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 720,
    webPreferences: {
      session: sniffSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      plugins: false,
      webgl: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  win.webContents.setAudioMuted(true);
  win.webContents.setUserAgent(DESKTOP_USER_AGENT);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const cleanup = async () => {
    try {
      sniffSession.webRequest.onBeforeRequest(null);
      sniffSession.webRequest.onBeforeSendHeaders(null);
      sniffSession.webRequest.onHeadersReceived(null);
    } catch {
      // Ignore cleanup errors
    }
    if (!win.isDestroyed()) {
      win.destroy();
    }
    try {
      await sniffSession.clearStorageData();
    } catch {
      // Ignore
    }
  };

  sniffSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const cleanHeaders = sanitizeHeaders(details.requestHeaders);
    if (!cleanHeaders['User-Agent']) {
      cleanHeaders['User-Agent'] = DESKTOP_USER_AGENT;
    }
    requestHeadersMap.set(details.url, cleanHeaders);

    // Record candidate immediately in case manifest URL is obvious
    candidates.push({
      url: details.url,
      headers: cleanHeaders,
    });

    callback({ requestHeaders: details.requestHeaders });
  });

  sniffSession.webRequest.onHeadersReceived((details, callback) => {
    const resHeaders = details.responseHeaders || {};
    let mimeType: string | undefined;
    let contentLength: number | undefined;

    for (const [k, values] of Object.entries(resHeaders)) {
      const lower = k.toLowerCase();
      const first = Array.isArray(values) ? values[0] : String(values);
      if (lower === 'content-type') mimeType = first;
      if (lower === 'content-length') {
        const parsed = Number(first);
        if (Number.isFinite(parsed) && parsed > 0) contentLength = parsed;
      }
    }

    const reqHeaders = requestHeadersMap.get(details.url) || {
      Referer: url,
      'User-Agent': DESKTOP_USER_AGENT,
    };

    candidates.push({
      url: details.url,
      mimeType,
      contentLength,
      headers: reqHeaders,
    });

    callback({ responseHeaders: details.responseHeaders });
  });

  let domResult: DomInspectionResult = {
    title: '',
    mediaUrls: [],
  };

  try {
    await Promise.race([
      win.loadURL(url, { userAgent: DESKTOP_USER_AGENT }),
      new Promise<void>((resolve) => setTimeout(resolve, 11_000)),
    ]).catch(() => {
      // Some pages reject loadURL on partial subresource errors while main DOM still loaded
    });

    if (!win.isDestroyed()) {
      try {
        domResult = (await win.webContents.executeJavaScript(`
          (() => {
            const mediaUrls = [];
            const push = (u) => {
              if (typeof u === 'string' && /^https?:\\/\\//i.test(u)) mediaUrls.push(u);
            };
            let duration = undefined;
            let resolution = undefined;
            document.querySelectorAll('video').forEach((v) => {
              v.muted = true;
              push(v.currentSrc);
              push(v.src);
              if (!duration && Number.isFinite(v.duration) && v.duration > 0) {
                duration = Math.round(v.duration);
              }
              if (!resolution && v.videoWidth && v.videoHeight) {
                resolution = v.videoWidth + 'x' + v.videoHeight;
              }
              try { v.play().catch(() => {}); } catch {}
            });
            document.querySelectorAll('video source, source[type*="video"], source[type*="mpegurl"]').forEach((s) => {
              push(s.src);
            });
            const ogVideo = document.querySelector('meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"]');
            if (ogVideo) push(ogVideo.getAttribute('content'));

            const ogImg = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
            const ogTitle = document.querySelector('meta[property="og:title"]');
            const ogDesc = document.querySelector('meta[property="og:description"], meta[name="description"]');

            return {
              title: (ogTitle && ogTitle.getAttribute('content')) || document.title || '',
              thumbnail: (ogImg && ogImg.getAttribute('content')) || undefined,
              description: (ogDesc && ogDesc.getAttribute('content')) || undefined,
              duration,
              resolution,
              mediaUrls
            };
          })();
        `)) as DomInspectionResult;
      } catch {
        // Ignore DOM inspection failure
      }
    }

    // Wait briefly so dynamically triggered players request their HLS/DASH/MP4 stream
    await new Promise<void>((resolve) => setTimeout(resolve, 3500));

    for (const mediaUrl of domResult.mediaUrls) {
      candidates.push({
        url: mediaUrl,
        headers: {
          Referer: url,
          'User-Agent': DESKTOP_USER_AGENT,
        },
      });
    }
  } finally {
    await cleanup();
  }

  const streams = deduplicateAndRankStreams(candidates);
  if (streams.length === 0) {
    throw new Error(
      'Nenhum stream de vídeo foi detectado nesta página. Verifique se o vídeo não exige login ou proteção DRM.'
    );
  }

  const primary = streams[0];
  const formats: MediaFormatOption[] = [
    {
      id: 'sniff-best',
      label: 'Melhor Qualidade (MP4)',
      sublabel: primary.label,
      type: 'video',
      ext: 'mp4',
      formatSpec: 'bestvideo+bestaudio/best',
      badge: primary.kind.toUpperCase(),
    },
    {
      id: 'sniff-mp3',
      label: 'Extrair Áudio MP3',
      sublabel: 'Somente áudio · 320 kbps',
      type: 'audio',
      ext: 'mp3',
      formatSpec: 'bestaudio/best',
      audioFormat: 'mp3',
      badge: 'MP3',
    },
  ];

  return {
    url,
    source: 'deep-sniffer',
    title: domResult.title?.trim() || `Vídeo de ${extractDomain(url)}`,
    domain: extractDomain(url),
    thumbnail: domResult.thumbnail,
    duration: domResult.duration,
    isPlaylist: false,
    hasSubtitles: false,
    formats,
    sniffedStreams: streams,
    requestHeaders: primary.headers,
    metadata: {
      mediaType: 'video',
      description: domResult.description?.trim().slice(0, 600) || undefined,
      duration: domResult.duration,
      resolution: domResult.resolution,
      sourceTag: primary.kind.toUpperCase(),
      posterUrl: domResult.thumbnail,
    },
  };
}
