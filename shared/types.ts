export type MediaSource = 'yt-dlp' | 'deep-sniffer';

export interface MediaMetadata {
  description?: string;
  year?: number;
  releaseDate?: string;
  genres?: string[];
  director?: string;
  cast?: string;
  rating?: string;
  contentRating?: string;
  mediaType?: 'movie' | 'series' | 'video';
  seasonEpisode?: string;
  resolution?: string;
  videoCodec?: string;
  audioCodec?: string;
  sourceTag?: string;
  duration?: number;
  viewCount?: number;
  likeCount?: number;
  previewVideoUrl?: string;
  posterUrl?: string;
  cleanTitle?: string;
}

export interface MediaFormatOption {
  id: string;
  label: string;
  sublabel: string;
  type: 'video' | 'audio';
  height?: number;
  fps?: number;
  ext: string;
  filesizeApprox?: number;
  formatSpec: string;
  audioFormat?: 'mp3' | 'm4a';
  badge?: string;
}

export interface SniffedStream {
  id: string;
  url: string;
  kind: 'hls' | 'dash' | 'direct' | 'embed';
  mimeType?: string;
  contentLength?: number;
  label: string;
  headers: Record<string, string>;
  score: number;
}

export interface InteractiveCaptureUpdate {
  active: boolean;
  pageUrl: string;
  pageTitle?: string;
  streams: SniffedStream[];
  drmDetected: boolean;
}

export interface AnalyzedMedia {
  url: string;
  source: MediaSource;
  title: string;
  uploader?: string;
  domain: string;
  thumbnail?: string;
  duration?: number;
  isPlaylist: boolean;
  playlistCount?: number;
  hasSubtitles: boolean;
  formats: MediaFormatOption[];
  sniffedStreams?: SniffedStream[];
  requestHeaders?: Record<string, string>;
  metadata?: MediaMetadata;
}

export interface TorrentFileEntry {
  /** 1-based file index matching aria2 select-file convention */
  index: number;
  path: string;
  name: string;
  length: number;
  isVideo: boolean;
  isSubtitle: boolean;
  isSample: boolean;
}

export interface AnalyzedTorrent {
  sourceType: 'magnet' | 'torrent-file' | 'torrent-url';
  uri: string;
  torrentFilePath?: string;
  name: string;
  infoHash?: string;
  totalLength?: number;
  originalTrackersCount: number;
  boostedTrackersCount: number;
  files: TorrentFileEntry[];
  thumbnail?: string;
  metadata?: MediaMetadata;
}

export type DownloadKind = 'video' | 'torrent';

export type DownloadStatus =
  | 'queued'
  | 'starting'
  | 'metadata'
  | 'downloading'
  | 'paused'
  | 'merging'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface DownloadRequest {
  url: string;
  pageUrl: string;
  title: string;
  domain: string;
  thumbnail?: string;
  formatLabel: string;
  formatSpec: string;
  mode: 'video' | 'audio';
  audioFormat?: 'mp3' | 'm4a';
  outputDir?: string;
  headers?: Record<string, string>;
  subtitles?: boolean;
  playlist?: boolean;
  metadata?: MediaMetadata;
}

export interface TorrentDownloadRequest {
  sourceType: 'magnet' | 'torrent-file' | 'torrent-url';
  uri: string;
  torrentFilePath?: string;
  title: string;
  infoHash?: string;
  outputDir?: string;
  selectedFileIndices?: number[];
  prioritizeStreaming?: boolean;
  thumbnail?: string;
  metadata?: MediaMetadata;
}

export interface DownloadTask {
  id: string;
  kind: DownloadKind;
  url: string;
  pageUrl: string;
  title: string;
  domain: string;
  thumbnail?: string;
  localThumbnailPath?: string;
  formatLabel: string;
  formatSpec: string;
  mode: 'video' | 'audio';
  audioFormat?: 'mp3' | 'm4a';
  outputDir: string;
  outputPath?: string;
  status: DownloadStatus;
  progress: number;
  speed?: string;
  uploadSpeed?: string;
  eta?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  seeds?: number;
  peers?: number;
  infoHash?: string;
  aria2Gid?: string;
  torrentFilePath?: string;
  selectedFileIndices?: number[];
  prioritizeStreaming?: boolean;
  metadata?: MediaMetadata;
  error?: string;
  createdAt: number;
  completedAt?: number;
  headers?: Record<string, string>;
  subtitles?: boolean;
  playlist?: boolean;
}

export type CookiesBrowser = 'none' | 'chrome' | 'edge' | 'firefox' | 'brave';

export interface TorrentSettings {
  maxPeersPerTorrent: number;
  maxUploadSpeedKbps: number; // 0 = unlimited
  autoInjectTrackers: boolean;
  enableDhtPexLpd: boolean;
  prioritizeMovieHeadTail: boolean;
  seedMinutesAfterComplete: number; // 0 = stop seeding when done
  customTrackersCount?: number;
  trackersUpdatedAt?: number;
}

export interface AppSettings {
  downloadDir: string;
  maxConcurrent: number;
  defaultQuality: 'best' | '1080' | '720' | 'audio';
  autoDeepSniff: boolean;
  cookiesBrowser: CookiesBrowser;
  embedMetadata: boolean;
  torrent: TorrentSettings;
}

export interface EngineStatus {
  ytdlpReady: boolean;
  ytdlpVersion?: string;
  ytdlpPath?: string;
  ffmpegReady: boolean;
  ffmpegPath?: string;
  aria2Ready: boolean;
  aria2Version?: string;
  aria2Path?: string;
  downloadingEngine?: boolean;
  engineDownloadLabel?: string;
  engineDownloadProgress?: number;
  error?: string;
}

export interface VeloAPI {
  // Window controls
  windowMinimize: () => Promise<void>;
  windowMaximize: () => Promise<void>;
  windowClose: () => Promise<void>;

  // Engine
  getEngineStatus: () => Promise<EngineStatus>;
  ensureEngine: () => Promise<EngineStatus>;
  updateEngine: () => Promise<EngineStatus>;
  onEngineStatus: (cb: (status: EngineStatus) => void) => () => void;

  // Analysis (Video & Torrent)
  analyzeUrl: (url: string, options?: { forceDeepSniff?: boolean }) => Promise<AnalyzedMedia>;
  startInteractiveCapture: (url: string) => Promise<void>;
  finishInteractiveCapture: (selectedStreamId?: string) => Promise<AnalyzedMedia | null>;
  cancelInteractiveCapture: () => Promise<void>;
  clearBrowserSession: () => Promise<void>;
  onInteractiveCaptureUpdate: (cb: (update: InteractiveCaptureUpdate) => void) => () => void;
  analyzeTorrent: (input: { uri?: string; filePath?: string }) => Promise<AnalyzedTorrent>;
  pickTorrentFile: () => Promise<string | null>;
  getDroppedFilePath: (file: File) => string;
  refreshTrackers: () => Promise<{ count: number; updatedAt: number }>;

  // Downloads (Unified Video + Torrent)
  startDownload: (request: DownloadRequest) => Promise<DownloadTask>;
  startTorrentDownload: (request: TorrentDownloadRequest) => Promise<DownloadTask>;
  pauseDownload: (taskId: string) => Promise<void>;
  resumeDownload: (taskId: string) => Promise<void>;
  cancelDownload: (taskId: string) => Promise<void>;
  retryDownload: (taskId: string) => Promise<DownloadTask | null>;
  removeDownload: (taskId: string) => Promise<void>;
  clearCompleted: () => Promise<void>;
  getDownloads: () => Promise<DownloadTask[]>;
  onDownloadsUpdate: (cb: (tasks: DownloadTask[]) => void) => () => void;

  // Settings & System
  getSettings: () => Promise<AppSettings>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  pickDownloadFolder: () => Promise<string | null>;
  openFile: (filePath: string) => Promise<void>;
  showInFolder: (filePath: string) => Promise<void>;
  openExternalLink: (url: string) => Promise<void>;
  getAppVersion: () => Promise<string>;
  readClipboardText: () => Promise<string>;
}
