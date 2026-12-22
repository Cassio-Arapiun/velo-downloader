import { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  Download,
  Eye,
  Film,
  FolderOpen,
  Globe,
  ListVideo,
  Music,
  Radar,
  Subtitles,
  X,
} from 'lucide-react';
import type {
  AnalyzedMedia,
  AppSettings,
  DownloadRequest,
  MediaFormatOption,
} from '@shared/types';
import { formatCount, formatDuration } from '../utils/format';

interface MediaPreviewCardProps {
  media: AnalyzedMedia;
  settings: AppSettings;
  onDownload: (request: DownloadRequest) => void;
  onDismiss: () => void;
}

function pickInitialFormat(media: AnalyzedMedia, defaultQuality: AppSettings['defaultQuality']): string {
  if (defaultQuality === 'audio') {
    return media.formats.find((f) => f.type === 'audio')?.id ?? media.formats[0]?.id ?? '';
  }
  if (defaultQuality === '1080') {
    return (
      media.formats.find((f) => f.height === 1080)?.id ??
      media.formats[0]?.id ??
      ''
    );
  }
  if (defaultQuality === '720') {
    return (
      media.formats.find((f) => f.height === 720)?.id ??
      media.formats[0]?.id ??
      ''
    );
  }
  return media.formats[0]?.id ?? '';
}

export function MediaPreviewCard({
  media,
  settings,
  onDownload,
  onDismiss,
}: MediaPreviewCardProps) {
  const [selectedFormatId, setSelectedFormatId] = useState<string>(() =>
    pickInitialFormat(media, settings.defaultQuality)
  );
  const [selectedStreamId, setSelectedStreamId] = useState<string>(
    media.sniffedStreams?.[0]?.id ?? ''
  );
  const [includeSubtitles, setIncludeSubtitles] = useState(false);
  const [downloadPlaylist, setDownloadPlaylist] = useState(false);
  const [customDir, setCustomDir] = useState<string | null>(null);

  useEffect(() => {
    setSelectedFormatId(pickInitialFormat(media, settings.defaultQuality));
    setSelectedStreamId(media.sniffedStreams?.[0]?.id ?? '');
    setIncludeSubtitles(false);
    setDownloadPlaylist(false);
    setCustomDir(null);
  }, [media, settings.defaultQuality]);

  const selectedFormat: MediaFormatOption | undefined =
    media.formats.find((f) => f.id === selectedFormatId) ?? media.formats[0];

  const selectedStream = media.sniffedStreams?.find((s) => s.id === selectedStreamId);

  const handlePickFolder = async () => {
    const picked = await window.velo.pickDownloadFolder();
    if (picked) setCustomDir(picked);
  };

  const handleStart = () => {
    if (!selectedFormat) return;
    const targetUrl = selectedStream ? selectedStream.url : media.url;
    const targetHeaders = selectedStream ? selectedStream.headers : media.requestHeaders;

    onDownload({
      url: targetUrl,
      pageUrl: media.url,
      title: media.title,
      domain: media.domain,
      thumbnail: media.thumbnail,
      formatLabel: selectedFormat.label,
      formatSpec: selectedFormat.formatSpec,
      mode: selectedFormat.type,
      audioFormat: selectedFormat.audioFormat,
      outputDir: customDir || settings.downloadDir,
      headers: targetHeaders,
      subtitles: includeSubtitles && selectedFormat.type === 'video',
      playlist: downloadPlaylist && media.isPlaylist,
      metadata: media.metadata,
    });
  };

  const videoFormats = media.formats.filter((f) => f.type === 'video');
  const audioFormats = media.formats.filter((f) => f.type === 'audio');
  const activeDir = customDir || settings.downloadDir;
  const shortDir = activeDir.split(/[\\/]/).slice(-2).join('\\');

  return (
    <div className="rounded-2xl bg-[#111114] border border-white/[0.08] p-4 shadow-xl shadow-black/40">
      {/* Top metadata row */}
      <div className="flex flex-col sm:flex-row gap-3.5 sm:gap-4 items-start">
        <div className="relative w-full sm:w-36 h-40 sm:h-22 rounded-xl overflow-hidden bg-zinc-900 border border-white/[0.06] shrink-0 flex items-center justify-center">
          {media.thumbnail ? (
            <img
              src={media.thumbnail}
              alt={media.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <Film className="w-7 h-7 text-zinc-600" />
          )}
          {media.duration ? (
            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-medium tabular-nums text-zinc-100">
              {formatDuration(media.duration)}
            </span>
          ) : null}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-zinc-100 leading-snug line-clamp-2">
              {media.title}
            </h2>
            <button
              onClick={onDismiss}
              title="Fechar prévia"
              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Globe className="w-3 h-3 text-zinc-500" />
              {media.domain}
            </span>
            {media.uploader && (
              <>
                <span className="text-zinc-600">·</span>
                <span className="truncate max-w-[200px]">{media.uploader}</span>
              </>
            )}
            <span className="text-zinc-600">·</span>
            {media.source === 'deep-sniffer' ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/25 font-medium">
                <Radar className="w-2.5 h-2.5" />
                Deep Sniffer
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-300 font-medium">
                Extração Direta
              </span>
            )}
            {media.metadata?.viewCount ? (
              <span className="inline-flex items-center gap-1">
                <Eye className="w-3 h-3 text-zinc-500" />
                {formatCount(media.metadata.viewCount)}
              </span>
            ) : null}
            {media.metadata?.releaseDate && (
              <span className="inline-flex items-center gap-1">
                <Calendar className="w-3 h-3 text-zinc-500" />
                {media.metadata.releaseDate}
              </span>
            )}
          </div>

          {media.metadata?.description && (
            <p className="mt-2 text-xs text-zinc-400 leading-relaxed line-clamp-2">
              {media.metadata.description}
            </p>
          )}
        </div>
      </div>

      {/* Sniffed streams selector (when Chromium sniffer finds multiple streams) */}
      {media.sniffedStreams && media.sniffedStreams.length > 1 && (
        <div className="mt-4 pt-3.5 border-t border-white/[0.06]">
          <p className="text-[11px] font-medium text-zinc-400 mb-2">
            Streams detectados na página ({media.sniffedStreams.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {media.sniffedStreams.map((stream, index) => {
              const active = stream.id === selectedStreamId;
              return (
                <button
                  key={stream.id}
                  type="button"
                  onClick={() => setSelectedStreamId(stream.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] border transition-all text-left cursor-pointer ${
                    active
                      ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                      : 'bg-zinc-900/70 border-white/[0.06] text-zinc-400 hover:border-white/[0.14] hover:text-zinc-200'
                  }`}
                >
                  <span className="font-medium">#{index + 1}</span> {stream.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Format selection */}
      <div className="mt-4 pt-3.5 border-t border-white/[0.06]">
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
          {videoFormats.map((fmt) => {
            const active = fmt.id === selectedFormatId;
            return (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setSelectedFormatId(fmt.id)}
                className={`relative p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-white/[0.08] border-white/30 text-zinc-50'
                    : 'bg-[#151519] border-white/[0.06] text-zinc-300 hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium flex items-center gap-1.5 truncate">
                    <Film className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    {fmt.label}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-zinc-100 shrink-0" />}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 truncate tabular-nums">
                  {fmt.sublabel}
                </p>
              </button>
            );
          })}

          {audioFormats.map((fmt) => {
            const active = fmt.id === selectedFormatId;
            return (
              <button
                key={fmt.id}
                type="button"
                onClick={() => setSelectedFormatId(fmt.id)}
                className={`relative p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-white/[0.08] border-white/30 text-zinc-50'
                    : 'bg-[#151519] border-white/[0.06] text-zinc-300 hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium flex items-center gap-1.5 truncate">
                    <Music className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    {fmt.label}
                  </span>
                  {active && <Check className="w-3.5 h-3.5 text-zinc-100 shrink-0" />}
                </div>
                <p className="mt-1 text-[11px] text-zinc-500 truncate tabular-nums">
                  {fmt.sublabel}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer options + primary action */}
      <div className="mt-4 pt-3.5 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePickFolder}
            title={activeDir}
            className="h-8 px-2.5 rounded-lg bg-[#16161A] border border-white/[0.07] hover:border-white/[0.16] text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-500" />
            <span className="max-w-[180px] truncate">{shortDir}</span>
          </button>

          {media.hasSubtitles && selectedFormat?.type === 'video' && (
            <button
              type="button"
              onClick={() => setIncludeSubtitles((v) => !v)}
              className={`h-8 px-2.5 rounded-lg border text-[11px] transition-colors flex items-center gap-1.5 cursor-pointer ${
                includeSubtitles
                  ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                  : 'bg-[#16161A] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Subtitles className="w-3.5 h-3.5" />
              <span>Legendas</span>
            </button>
          )}

          {media.isPlaylist && (
            <button
              type="button"
              onClick={() => setDownloadPlaylist((v) => !v)}
              className={`h-8 px-2.5 rounded-lg border text-[11px] transition-colors flex items-center gap-1.5 cursor-pointer ${
                downloadPlaylist
                  ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                  : 'bg-[#16161A] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ListVideo className="w-3.5 h-3.5" />
              <span>Playlist ({media.playlistCount ?? 'todos'})</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={handleStart}
          className="w-full sm:w-auto justify-center h-9 px-5 rounded-xl bg-zinc-100 text-zinc-950 font-semibold text-xs hover:bg-white active:scale-[0.98] transition-all flex items-center gap-2 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 stroke-[2.2]" />
          <span>Baixar agora</span>
        </button>
      </div>
    </div>
  );
}
