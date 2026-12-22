import { BrowserWindow, session } from 'electron';
import type {
  AnalyzedMedia,
  InteractiveCaptureUpdate,
  MediaFormatOption,
  SniffedStream,
} from '../shared/types';
import {
  isBlockedLocalOrPrivateHost,
  sanitizeHeaders,
  validateSafeExternalUrl,
} from './core/security';
import {
  deduplicateAndRankStreams,
  isDrmLicenseRequest,
  type InterceptedCandidate,
} from './core/snifferParser';
import { extractDomain } from './core/utils';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

export const INTERACTIVE_SESSION_PARTITION = 'persist:velo-interactive';
const MAX_INTERCEPTED_CANDIDATES = 600;

function pushBoundedCandidate(list: InterceptedCandidate[], item: InterceptedCandidate): void {
  if (list.length >= MAX_INTERCEPTED_CANDIDATES) {
    list.shift();
  }
  list.push(item);
}

interface DomInspectionResult {
  title: string;
  thumbnail?: string;
  description?: string;
  duration?: number;
  resolution?: string;
  mediaUrls: string[];
}

const FRAME_INSPECT_SCRIPT = `
  (() => {
    const mediaUrls = [];
    const push = (u) => {
      if (typeof u === 'string' && /^https?:\\/\\//i.test(u)) mediaUrls.push(u);
    };
    let duration = undefined;
    let resolution = undefined;
    document.querySelectorAll('video').forEach((v) => {
      push(v.currentSrc);
      push(v.src);
      if (!duration && Number.isFinite(v.duration) && v.duration > 0) {
        duration = Math.round(v.duration);
      }
      if (!resolution && v.videoWidth && v.videoHeight) {
        resolution = v.videoWidth + 'x' + v.videoHeight;
      }
    });
    document.querySelectorAll('video source, source[type*="video"], source[type*="mpegurl"]').forEach((s) => {
      push(s.src);
    });
    document.querySelectorAll('iframe[src]').forEach((f) => {
      push(f.src);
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
`;

async function inspectAllFrames(
  win: BrowserWindow,
  autoPlayMuted: boolean
): Promise<DomInspectionResult> {
  const aggregate: DomInspectionResult = {
    title: '',
    mediaUrls: [],
  };

  if (win.isDestroyed()) return aggregate;

  const frames = [win.webContents.mainFrame, ...win.webContents.mainFrame.framesInSubtree];
  const visited = new Set<number>();

  for (const frame of frames) {
    if (!frame || visited.has(frame.routingId)) continue;
    visited.add(frame.routingId);

    const frameUrl = frame.url;
    if (frameUrl && /^https?:\/\//i.test(frameUrl) && frame !== win.webContents.mainFrame) {
      aggregate.mediaUrls.push(frameUrl);
    }

    try {
      if (autoPlayMuted) {
        await frame.executeJavaScript(
          `document.querySelectorAll('video').forEach(v => { v.muted = true; try { v.play().catch(() => {}); } catch {} });`
        );
      }
      const res = (await frame.executeJavaScript(FRAME_INSPECT_SCRIPT)) as DomInspectionResult;
      if (frame === win.webContents.mainFrame) {
        aggregate.title = res.title || aggregate.title;
        aggregate.thumbnail = res.thumbnail || aggregate.thumbnail;
        aggregate.description = res.description || aggregate.description;
      }
      if (!aggregate.duration && res.duration) aggregate.duration = res.duration;
      if (!aggregate.resolution && res.resolution) aggregate.resolution = res.resolution;
      if (Array.isArray(res.mediaUrls)) {
        aggregate.mediaUrls.push(...res.mediaUrls);
      }
    } catch {
      // Cross-origin or detached frame — network interception still captures its requests
    }
  }

  return aggregate;
}

function configureSnifferSessionSecurity(targetSession: Electron.Session): void {
  targetSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  targetSession.removeAllListeners('will-download');
  targetSession.on('will-download', (_event, item) => {
    item.cancel();
  });
}

function buildSniffedAnalyzedMedia(
  pageUrl: string,
  domResult: DomInspectionResult,
  streams: SniffedStream[],
  preferredStreamId?: string
): AnalyzedMedia {
  const primary =
    (preferredStreamId ? streams.find((s) => s.id === preferredStreamId) : undefined) ?? streams[0];

  const orderedStreams = [primary, ...streams.filter((s) => s.id !== primary.id)];

  const formats: MediaFormatOption[] = [
    {
      id: 'sniff-best',
      label: 'Melhor Qualidade (MP4)',
      sublabel: primary.label,
      type: 'video',
      ext: 'mp4',
      formatSpec: 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best',
      badge: primary.kind.toUpperCase(),
    },
    {
      id: 'sniff-1080',
      label: 'Full HD · 1080p',
      sublabel: 'MP4 · Até 1080p',
      type: 'video',
      height: 1080,
      ext: 'mp4',
      formatSpec:
        'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best',
      badge: 'HD',
    },
    {
      id: 'sniff-720',
      label: 'HD · 720p',
      sublabel: 'MP4 · Até 720p',
      type: 'video',
      height: 720,
      ext: 'mp4',
      formatSpec:
        'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best',
      badge: 'HD',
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
    url: pageUrl,
    source: 'deep-sniffer',
    title: domResult.title?.trim() || `Vídeo de ${extractDomain(pageUrl)}`,
    domain: extractDomain(pageUrl),
    thumbnail: domResult.thumbnail,
    duration: domResult.duration,
    isPlaylist: false,
    hasSubtitles: false,
    formats,
    sniffedStreams: orderedStreams,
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

/**
 * Automatic background deep sniffer.
 * Reuses the persistent interactive browser session so sites the user already signed into work seamlessly.
 */
export async function deepSniffPage(rawUrl: string): Promise<AnalyzedMedia> {
  const url = validateSafeExternalUrl(rawUrl);
  const sniffSession = session.fromPartition(INTERACTIVE_SESSION_PARTITION);

  configureSnifferSessionSecurity(sniffSession);

  let drmDetected = false;
  const requestHeadersMap = new Map<string, Record<string, string>>();
  const candidates: InterceptedCandidate[] = [];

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
      // Allow non-HTTP schemes
    }
    if (isDrmLicenseRequest(details.url)) {
      drmDetected = true;
    }
    callback({ cancel: false });
  });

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

  const cleanup = () => {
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
  };

  sniffSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const cleanHeaders = sanitizeHeaders(details.requestHeaders);
    if (!cleanHeaders['User-Agent']) {
      cleanHeaders['User-Agent'] = DESKTOP_USER_AGENT;
    }
    if (!cleanHeaders['Referer']) {
      cleanHeaders['Referer'] = url;
    }
    requestHeadersMap.set(details.url, cleanHeaders);

    pushBoundedCandidate(candidates, {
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

    if (isDrmLicenseRequest(details.url, mimeType)) {
      drmDetected = true;
    }

    const reqHeaders = requestHeadersMap.get(details.url) || {
      Referer: url,
      'User-Agent': DESKTOP_USER_AGENT,
    };

    pushBoundedCandidate(candidates, {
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
      // Subresource errors shouldn't abort inspection if main DOM loaded
    });

    domResult = await inspectAllFrames(win, true);

    // Wait briefly for dynamically triggered players to fetch manifests
    await new Promise<void>((resolve) => setTimeout(resolve, 3500));

    // Re-inspect frames in case iframes finished mounting after initial load
    const secondPass = await inspectAllFrames(win, true);
    domResult.mediaUrls.push(...secondPass.mediaUrls);
    if (!domResult.title && secondPass.title) domResult.title = secondPass.title;
    if (!domResult.thumbnail && secondPass.thumbnail) domResult.thumbnail = secondPass.thumbnail;
    if (!domResult.duration && secondPass.duration) domResult.duration = secondPass.duration;
    if (!domResult.resolution && secondPass.resolution) domResult.resolution = secondPass.resolution;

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
    cleanup();
  }

  const streams = deduplicateAndRankStreams(candidates);
  if (streams.length === 0) {
    if (drmDetected) {
      throw new Error(
        'Este vídeo utiliza proteção DRM (criptografia do provedor) e não pode ser baixado.'
      );
    }
    throw new Error(
      'Nenhum stream detectado automaticamente. Se a página exige login ou clique no Play, use o Modo Interativo.'
    );
  }

  return buildSniffedAnalyzedMedia(url, domResult, streams);
}

/**
 * Interactive Browser Capture Manager:
 * Opens a visible, secure, persistent Chromium window so the user can log into their own account
 * and click Play on any course/portal video while Velo passively detects standard unencrypted streams.
 */
export class InteractiveCaptureManager {
  private win: BrowserWindow | null = null;
  private candidates: InterceptedCandidate[] = [];
  private requestHeadersMap = new Map<string, Record<string, string>>();
  private currentUrl = '';
  private currentTitle = '';
  private drmDetected = false;
  private lastEmit = 0;
  private domPollTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly onUpdate: (update: InteractiveCaptureUpdate) => void,
    private readonly iconPath?: string
  ) {}

  private getStreams(): SniffedStream[] {
    return deduplicateAndRankStreams(this.candidates);
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 350) return;
    this.lastEmit = now;

    const streams = this.getStreams();
    if (this.win && !this.win.isDestroyed()) {
      const countText =
        streams.length > 0
          ? `${streams.length} stream${streams.length > 1 ? 's' : ''} detectado${streams.length > 1 ? 's' : ''} — Volte ao Velo para baixar`
          : 'Faça login (se necessário) e dê Play no vídeo';
      this.win.setTitle(`Velo Captura · ${countText}`);
    }

    this.onUpdate({
      active: Boolean(this.win && !this.win.isDestroyed()),
      pageUrl: this.currentUrl,
      pageTitle: this.currentTitle,
      streams,
      drmDetected: this.drmDetected,
    });
  }

  async start(rawUrl: string): Promise<void> {
    const url = validateSafeExternalUrl(rawUrl);
    await this.cancel();

    this.candidates = [];
    this.requestHeadersMap.clear();
    this.currentUrl = url;
    this.currentTitle = extractDomain(url);
    this.drmDetected = false;

    const captureSession = session.fromPartition(INTERACTIVE_SESSION_PARTITION);
    configureSnifferSessionSecurity(captureSession);

    captureSession.webRequest.onBeforeRequest((details, callback) => {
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
        // Ignore non-HTTP schemes
      }
      if (isDrmLicenseRequest(details.url)) {
        this.drmDetected = true;
        this.emit();
      }
      callback({ cancel: false });
    });

    captureSession.webRequest.onBeforeSendHeaders((details, callback) => {
      const cleanHeaders = sanitizeHeaders(details.requestHeaders);
      if (!cleanHeaders['User-Agent']) {
        cleanHeaders['User-Agent'] = DESKTOP_USER_AGENT;
      }
      if (!cleanHeaders['Referer'] && this.currentUrl) {
        cleanHeaders['Referer'] = this.currentUrl;
      }
      this.requestHeadersMap.set(details.url, cleanHeaders);

      pushBoundedCandidate(this.candidates, {
        url: details.url,
        headers: cleanHeaders,
      });
      this.emit();

      callback({ requestHeaders: details.requestHeaders });
    });

    captureSession.webRequest.onHeadersReceived((details, callback) => {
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

      if (isDrmLicenseRequest(details.url, mimeType)) {
        this.drmDetected = true;
      }

      const reqHeaders = this.requestHeadersMap.get(details.url) || {
        Referer: this.currentUrl || url,
        'User-Agent': DESKTOP_USER_AGENT,
      };

      pushBoundedCandidate(this.candidates, {
        url: details.url,
        mimeType,
        contentLength,
        headers: reqHeaders,
      });

      this.emit();
      callback({ responseHeaders: details.responseHeaders });
    });

    const win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 640,
      minHeight: 480,
      icon: this.iconPath,
      title: 'Velo Captura · Faça login (se necessário) e dê Play no vídeo',
      autoHideMenuBar: true,
      backgroundColor: '#09090B',
      webPreferences: {
        session: captureSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });

    this.win = win;
    win.webContents.setUserAgent(DESKTOP_USER_AGENT);

    // Keep login OAuth/redirects inside the same window securely
    win.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      try {
        const safePopup = validateSafeExternalUrl(popupUrl);
        win.loadURL(safePopup).catch(() => {});
      } catch {
        // Deny invalid or private popup targets
      }
      return { action: 'deny' };
    });

    win.webContents.on('did-navigate', (_event, navUrl) => {
      if (/^https?:\/\//i.test(navUrl)) {
        this.currentUrl = navUrl;
        this.emit();
      }
    });

    win.webContents.on('page-title-updated', (_event, title) => {
      if (title?.trim()) {
        this.currentTitle = title.trim();
        this.emit();
      }
    });

    win.on('closed', () => {
      this.cleanupListeners();
      this.win = null;
      this.onUpdate({
        active: false,
        pageUrl: this.currentUrl,
        pageTitle: this.currentTitle,
        streams: this.getStreams(),
        drmDetected: this.drmDetected,
      });
    });

    // Periodically scan DOM & nested iframes for embedded video players (Vimeo, Wistia, <video>)
    this.domPollTimer = setInterval(() => {
      if (!this.win || this.win.isDestroyed()) return;
      inspectAllFrames(this.win, false)
        .then((dom) => {
          if (dom.title) this.currentTitle = dom.title;
          for (const mediaUrl of dom.mediaUrls) {
            this.candidates.push({
              url: mediaUrl,
              headers: {
                Referer: this.currentUrl || url,
                'User-Agent': DESKTOP_USER_AGENT,
              },
            });
          }
          this.emit();
        })
        .catch(() => {});
    }, 2000);

    this.emit(true);
    await win.loadURL(url, { userAgent: DESKTOP_USER_AGENT }).catch(() => {});
  }

  private cleanupListeners(): void {
    if (this.domPollTimer) {
      clearInterval(this.domPollTimer);
      this.domPollTimer = null;
    }
    try {
      const captureSession = session.fromPartition(INTERACTIVE_SESSION_PARTITION);
      captureSession.webRequest.onBeforeRequest(null);
      captureSession.webRequest.onBeforeSendHeaders(null);
      captureSession.webRequest.onHeadersReceived(null);
    } catch {
      // Ignore
    }
  }

  async finish(selectedStreamId?: string): Promise<AnalyzedMedia | null> {
    let domResult: DomInspectionResult = {
      title: this.currentTitle,
      mediaUrls: [],
    };

    if (this.win && !this.win.isDestroyed()) {
      domResult = await inspectAllFrames(this.win, false);
      if (!domResult.title) domResult.title = this.currentTitle;
      for (const mediaUrl of domResult.mediaUrls) {
        this.candidates.push({
          url: mediaUrl,
          headers: {
            Referer: this.currentUrl,
            'User-Agent': DESKTOP_USER_AGENT,
          },
        });
      }
      this.cleanupListeners();
      this.win.close();
      this.win = null;
    } else {
      this.cleanupListeners();
    }

    const streams = this.getStreams();
    this.onUpdate({
      active: false,
      pageUrl: this.currentUrl,
      pageTitle: domResult.title,
      streams,
      drmDetected: this.drmDetected,
    });

    if (streams.length === 0) {
      if (this.drmDetected) {
        throw new Error(
          'Este vídeo utiliza proteção DRM (criptografia do provedor) e não pode ser baixado.'
        );
      }
      return null;
    }

    return buildSniffedAnalyzedMedia(this.currentUrl, domResult, streams, selectedStreamId);
  }

  async cancel(): Promise<void> {
    this.cleanupListeners();
    if (this.win && !this.win.isDestroyed()) {
      this.win.close();
      this.win = null;
    }
    this.onUpdate({
      active: false,
      pageUrl: '',
      streams: [],
      drmDetected: false,
    });
  }

  static async clearSession(): Promise<void> {
    const captureSession = session.fromPartition(INTERACTIVE_SESSION_PARTITION);
    await captureSession.clearStorageData();
    await captureSession.clearCache();
  }
}
