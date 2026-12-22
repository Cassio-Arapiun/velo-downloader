import type { AnalyzedMedia, MediaFormatOption, MediaMetadata } from '../../shared/types';
import { extractDomain, formatBytes } from './utils';

export interface RawYtDlpFormat {
  format_id?: string;
  ext?: string;
  height?: number | null;
  width?: number | null;
  fps?: number | null;
  vcodec?: string | null;
  acodec?: string | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  tbr?: number | null;
  abr?: number | null;
  vbr?: number | null;
  format_note?: string | null;
}

export interface RawYtDlpInfo {
  id?: string;
  title?: string;
  fulltitle?: string;
  uploader?: string;
  channel?: string;
  webpage_url?: string;
  original_url?: string;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
  duration?: number;
  description?: string;
  upload_date?: string;
  view_count?: number;
  like_count?: number;
  categories?: string[];
  width?: number;
  vcodec?: string;
  acodec?: string;
  _type?: string;
  entries?: unknown[];
  playlist_count?: number;
  subtitles?: Record<string, unknown>;
  automatic_captions?: Record<string, unknown>;
  formats?: RawYtDlpFormat[];
  ext?: string;
  height?: number;
  filesize?: number;
  filesize_approx?: number;
}

function getHeightLabel(height: number): { label: string; badge?: string } {
  if (height >= 2160) return { label: `4K · ${height}p`, badge: '4K' };
  if (height >= 1440) return { label: `2K · ${height}p`, badge: '2K' };
  if (height >= 1080) return { label: `Full HD · ${height}p`, badge: 'HD' };
  if (height >= 720) return { label: `HD · ${height}p`, badge: 'HD' };
  return { label: `${height}p` };
}

function estimateSize(fmt: RawYtDlpFormat, duration?: number): number | undefined {
  if (fmt.filesize && fmt.filesize > 0) return fmt.filesize;
  if (fmt.filesize_approx && fmt.filesize_approx > 0) return fmt.filesize_approx;
  if (fmt.tbr && fmt.tbr > 0 && duration && duration > 0) {
    return Math.round((fmt.tbr * 1000 * duration) / 8);
  }
  return undefined;
}

export function buildFormatOptions(info: RawYtDlpInfo): MediaFormatOption[] {
  const formats = Array.isArray(info.formats) ? info.formats : [];
  const duration = info.duration;

  // Estimate best audio size for adding to video-only streams
  const audioStreams = formats.filter(
    (f) => f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none')
  );
  const bestAudio = audioStreams.sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0];
  const bestAudioSize = bestAudio ? estimateSize(bestAudio, duration) ?? 0 : 0;

  // Group video streams by standard height buckets
  const videoStreams = formats.filter(
    (f) => (f.vcodec && f.vcodec !== 'none') || (typeof f.height === 'number' && f.height > 0)
  );

  const heightMap = new Map<
    number,
    { height: number; fps: number; size?: number; ext: string }
  >();

  for (const fmt of videoStreams) {
    const height = fmt.height ?? 0;
    if (height < 144) continue;

    // Normalize minor height variations (e.g., 1088 -> 1080, 718 -> 720)
    let bucket = height;
    const standardHeights = [2160, 1440, 1080, 720, 480, 360, 240];
    for (const std of standardHeights) {
      if (Math.abs(height - std) <= 24) {
        bucket = std;
        break;
      }
    }

    const isVideoOnly = !fmt.acodec || fmt.acodec === 'none';
    const rawSize = estimateSize(fmt, duration);
    const totalSize = rawSize ? rawSize + (isVideoOnly ? bestAudioSize : 0) : undefined;
    const fps = Math.round(fmt.fps ?? 0);

    const existing = heightMap.get(bucket);
    if (!existing) {
      heightMap.set(bucket, { height: bucket, fps, size: totalSize, ext: 'mp4' });
    } else {
      if (fps > existing.fps) existing.fps = fps;
      if (totalSize && (!existing.size || (fmt.ext === 'mp4' && totalSize < existing.size * 1.5))) {
        existing.size = totalSize;
      }
    }
  }

  const sortedHeights = Array.from(heightMap.values()).sort((a, b) => b.height - a.height);
  const options: MediaFormatOption[] = [];

  // Always offer "Melhor Qualidade" first
  const topHeight = sortedHeights[0];
  const bestSubParts = ['MP4'];
  if (topHeight) {
    bestSubParts.unshift(`${topHeight.height}p`);
    if (topHeight.fps >= 50) bestSubParts.push(`${topHeight.fps}fps`);
    if (topHeight.size) bestSubParts.push(`~${formatBytes(topHeight.size)}`);
  } else {
    bestSubParts.push('Melhor stream disponível');
  }

  options.push({
    id: 'video-best',
    label: 'Melhor Qualidade',
    sublabel: bestSubParts.join(' · '),
    type: 'video',
    height: topHeight?.height,
    fps: topHeight?.fps,
    ext: 'mp4',
    filesizeApprox: topHeight?.size,
    formatSpec: 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best',
    badge: topHeight ? getHeightLabel(topHeight.height).badge ?? 'AUTO' : 'AUTO',
  });

  // Add distinct resolution choices (skip duplicating if only 1 height exists)
  if (sortedHeights.length > 1) {
    for (const entry of sortedHeights.slice(0, 6)) {
      const { label, badge } = getHeightLabel(entry.height);
      const parts = ['MP4'];
      if (entry.fps >= 50) parts.push(`${entry.fps}fps`);
      if (entry.size) parts.push(`~${formatBytes(entry.size)}`);

      options.push({
        id: `video-${entry.height}`,
        label,
        sublabel: parts.join(' · '),
        type: 'video',
        height: entry.height,
        fps: entry.fps,
        ext: 'mp4',
        filesizeApprox: entry.size,
        formatSpec: `bestvideo[height<=${entry.height}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${entry.height}]+bestaudio/best[height<=${entry.height}]/best`,
        badge,
      });
    }
  }

  // Audio options
  const audioSizeText = bestAudioSize > 0 ? `~${formatBytes(bestAudioSize)}` : '320 kbps';
  options.push({
    id: 'audio-mp3',
    label: 'Áudio MP3',
    sublabel: `Somente áudio · ${audioSizeText}`,
    type: 'audio',
    ext: 'mp3',
    filesizeApprox: bestAudioSize || undefined,
    formatSpec: 'bestaudio/best',
    audioFormat: 'mp3',
    badge: 'MP3',
  });

  options.push({
    id: 'audio-m4a',
    label: 'Áudio M4A',
    sublabel: `Qualidade original · ${audioSizeText}`,
    type: 'audio',
    ext: 'm4a',
    filesizeApprox: bestAudioSize || undefined,
    formatSpec: 'bestaudio[ext=m4a]/bestaudio/best',
    audioFormat: 'm4a',
    badge: 'M4A',
  });

  return options;
}

function formatUploadDate(rawDate?: string): string | undefined {
  if (!rawDate || !/^\d{8}$/.test(rawDate)) return undefined;
  return `${rawDate.slice(6, 8)}/${rawDate.slice(4, 6)}/${rawDate.slice(0, 4)}`;
}

export function parseYtDlpInfo(raw: RawYtDlpInfo, originalUrl: string): AnalyzedMedia {
  const isPlaylist = raw._type === 'playlist' && Array.isArray(raw.entries) && raw.entries.length > 1;
  const webpageUrl = raw.webpage_url || raw.original_url || originalUrl;
  const thumbnail =
    raw.thumbnail ||
    (Array.isArray(raw.thumbnails) && raw.thumbnails.length > 0
      ? raw.thumbnails[raw.thumbnails.length - 1]?.url
      : undefined);

  const hasSubtitles =
    (raw.subtitles && Object.keys(raw.subtitles).length > 0) ||
    (raw.automatic_captions && Object.keys(raw.automatic_captions).length > 0) ||
    false;

  const formats = buildFormatOptions(raw);
  const topVideo = formats.find((f) => f.type === 'video' && f.height);
  const releaseDate = formatUploadDate(raw.upload_date);
  const year = raw.upload_date && /^\d{8}$/.test(raw.upload_date) ? Number(raw.upload_date.slice(0, 4)) : undefined;

  const metadata: MediaMetadata = {
    mediaType: 'video',
    description: raw.description?.trim().slice(0, 600) || undefined,
    year,
    releaseDate,
    genres: Array.isArray(raw.categories) && raw.categories.length > 0 ? raw.categories.slice(0, 3) : undefined,
    director: raw.uploader || raw.channel || undefined,
    duration: typeof raw.duration === 'number' ? raw.duration : undefined,
    viewCount: typeof raw.view_count === 'number' ? raw.view_count : undefined,
    likeCount: typeof raw.like_count === 'number' ? raw.like_count : undefined,
    resolution: topVideo?.height
      ? `${topVideo.height}p${topVideo.fps && topVideo.fps >= 50 ? ` ${topVideo.fps}fps` : ''}`
      : raw.width && raw.height
        ? `${raw.width}x${raw.height}`
        : undefined,
    videoCodec: raw.vcodec && raw.vcodec !== 'none' ? raw.vcodec.split('.')[0].toUpperCase() : undefined,
    audioCodec: raw.acodec && raw.acodec !== 'none' ? raw.acodec.split('.')[0].toUpperCase() : undefined,
    posterUrl: thumbnail,
  };

  return {
    url: webpageUrl,
    source: 'yt-dlp',
    title: raw.title || raw.fulltitle || 'Vídeo sem título',
    uploader: raw.uploader || raw.channel || undefined,
    domain: extractDomain(webpageUrl),
    thumbnail,
    duration: typeof raw.duration === 'number' ? raw.duration : undefined,
    isPlaylist,
    playlistCount: isPlaylist ? raw.playlist_count ?? raw.entries?.length : undefined,
    hasSubtitles,
    formats,
    metadata,
  };
}
