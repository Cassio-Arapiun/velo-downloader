import { useEffect, useState } from 'react';
import {
  Calendar,
  Clock,
  Eye,
  Film,
  FolderOpen,
  Magnet,
  Music,
  Play,
  Star,
  User,
  X,
  ExternalLink,
} from 'lucide-react';
import type { DownloadTask } from '@shared/types';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatRuntime,
  getTaskThumbnailUrl,
} from '../utils/format';

interface MediaDetailsModalProps {
  task: DownloadTask;
  onClose: () => void;
}

export function MediaDetailsModal({ task, onClose }: MediaDetailsModalProps) {
  const [playLocalPreview, setPlayLocalPreview] = useState(false);
  const [playTrailer, setPlayTrailer] = useState(false);
  const [playerError, setPlayerError] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const thumbUrl = getTaskThumbnailUrl(task);
  const meta = task.metadata;
  const isTorrent = task.kind === 'torrent';
  const isAudioOnly = task.mode === 'audio' && !isTorrent;
  const canPreviewLocal = task.status === 'completed' && Boolean(task.outputPath);
  const localMediaUrl = canPreviewLocal
    ? `velo-media://video/${encodeURIComponent(task.id)}`
    : undefined;

  const displayTitle = meta?.cleanTitle || task.title;
  const durationLabel =
    meta?.mediaType === 'movie' || isTorrent
      ? formatRuntime(meta?.duration)
      : formatDuration(meta?.duration);

  const techBadges = [
    meta?.resolution,
    meta?.sourceTag,
    meta?.videoCodec,
    meta?.audioCodec,
    meta?.seasonEpisode,
    !isTorrent ? task.formatLabel : undefined,
    task.totalBytes ? formatBytes(task.totalBytes) : undefined,
  ].filter(Boolean) as string[];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#111114] border border-white/[0.09] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top bar */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                isTorrent
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-white/[0.07] text-zinc-300'
              }`}
            >
              {isTorrent
                ? meta?.mediaType === 'series'
                  ? 'SÉRIE · TORRENT'
                  : 'FILME · TORRENT'
                : task.domain.toUpperCase()}
            </span>
            <h2 className="text-sm font-semibold text-zinc-100 truncate">Pré-visualização</h2>
          </div>

          <button
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto p-4 sm:p-5 space-y-5">
          {/* Interactive Preview Stage */}
          {playLocalPreview && localMediaUrl && !playerError ? (
            <div className="rounded-xl overflow-hidden bg-black border border-white/[0.08]">
              {isAudioOnly ? (
                <div className="p-6 flex flex-col items-center gap-4 bg-[#0D0D10]">
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={displayTitle}
                      className="w-28 h-28 rounded-xl object-cover shadow-lg"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-xl bg-zinc-900 flex items-center justify-center">
                      <Music className="w-8 h-8 text-zinc-400" />
                    </div>
                  )}
                  <audio
                    src={localMediaUrl}
                    controls
                    autoPlay
                    className="w-full"
                    onError={() => setPlayerError(true)}
                  />
                </div>
              ) : (
                <video
                  src={localMediaUrl}
                  poster={thumbUrl}
                  controls
                  autoPlay
                  playsInline
                  className="w-full max-h-[340px] bg-black"
                  onError={() => setPlayerError(true)}
                />
              )}
            </div>
          ) : playTrailer && meta?.previewVideoUrl ? (
            <div className="rounded-xl overflow-hidden bg-black border border-white/[0.08]">
              <video
                src={meta.previewVideoUrl}
                poster={thumbUrl}
                controls
                autoPlay
                playsInline
                className="w-full max-h-[340px] bg-black"
              />
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              {/* Poster / Thumbnail */}
              <div
                className={`relative rounded-xl overflow-hidden bg-zinc-900 border border-white/[0.08] shrink-0 flex items-center justify-center ${
                  isTorrent
                    ? 'w-32 sm:w-36 aspect-[2/3] mx-auto sm:mx-0'
                    : 'w-full sm:w-56 aspect-video'
                }`}
              >
                {thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={displayTitle}
                    className="w-full h-full object-cover"
                  />
                ) : isTorrent ? (
                  <Magnet className="w-8 h-8 text-emerald-400/70" />
                ) : isAudioOnly ? (
                  <Music className="w-8 h-8 text-zinc-500" />
                ) : (
                  <Film className="w-8 h-8 text-zinc-500" />
                )}

                {canPreviewLocal && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlayerError(false);
                      setPlayLocalPreview(true);
                    }}
                    className="absolute inset-0 bg-black/45 hover:bg-black/30 transition-colors flex items-center justify-center group cursor-pointer"
                    title="Pré-visualizar arquivo"
                  >
                    <span className="w-11 h-11 rounded-full bg-white/95 text-zinc-950 flex items-center justify-center shadow-xl group-hover:scale-105 transition-transform">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </button>
                )}
              </div>

              {/* Main Info */}
              <div className="flex-1 min-w-0 space-y-2.5">
                <div>
                  <h3 className="text-base sm:text-lg font-semibold text-zinc-100 leading-snug break-words">
                    {displayTitle}
                  </h3>
                  {meta?.cleanTitle && meta.cleanTitle !== task.title && (
                    <p className="mt-0.5 text-[11px] text-zinc-500 font-mono break-all line-clamp-2">
                      {task.title}
                    </p>
                  )}
                </div>

                {/* Key metadata pills */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-zinc-400">
                  {meta?.year && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                      {meta.releaseDate || meta.year}
                    </span>
                  )}
                  {durationLabel && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" />
                      {durationLabel}
                    </span>
                  )}
                  {meta?.rating && (
                    <span className="inline-flex items-center gap-1 text-amber-300">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      {meta.rating}
                    </span>
                  )}
                  {meta?.contentRating && (
                    <span className="px-1.5 py-0.5 rounded border border-white/[0.12] text-[10px] text-zinc-300">
                      {meta.contentRating}
                    </span>
                  )}
                  {meta?.viewCount ? (
                    <span className="inline-flex items-center gap-1">
                      <Eye className="w-3.5 h-3.5 text-zinc-500" />
                      {formatCount(meta.viewCount)} visualizações
                    </span>
                  ) : null}
                </div>

                {/* Genres */}
                {meta?.genres && meta.genres.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {meta.genres.map((g) => (
                      <span
                        key={g}
                        className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/[0.07] text-[11px] text-zinc-300"
                      >
                        {g}
                      </span>
                    ))}
                  </div>
                )}

                {/* Director / Channel / Cast */}
                {(meta?.director || meta?.cast) && (
                  <div className="text-xs text-zinc-400 space-y-1">
                    {meta.director && (
                      <p className="inline-flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                        <span>
                          <span className="text-zinc-500">
                            {isTorrent ? 'Direção: ' : 'Canal: '}
                          </span>
                          <span className="text-zinc-300">{meta.director}</span>
                        </span>
                      </p>
                    )}
                    {meta.cast && (
                      <p className="text-[11px] text-zinc-400">
                        <span className="text-zinc-500">Elenco: </span>
                        {meta.cast}
                      </p>
                    )}
                  </div>
                )}

                {/* Action shortcuts inside preview header */}
                <div className="pt-1 flex flex-wrap gap-2">
                  {canPreviewLocal && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlayerError(false);
                        setPlayLocalPreview(true);
                      }}
                      className="h-8 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Pré-visualizar aqui</span>
                    </button>
                  )}
                  {meta?.previewVideoUrl && !canPreviewLocal && (
                    <button
                      type="button"
                      onClick={() => setPlayTrailer(true)}
                      className="h-8 px-3 rounded-lg bg-emerald-400/15 border border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/25 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Assistir trailer</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {playerError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
              <span>
                Este formato/codec não é reproduzido nativamente no player embutido. Use o player do
                sistema para assistir.
              </span>
              {task.outputPath && (
                <button
                  type="button"
                  onClick={() => window.velo.openFile(task.outputPath!)}
                  className="px-2.5 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium cursor-pointer"
                >
                  Abrir no player externo
                </button>
              )}
            </div>
          )}

          {/* Description / Synopsis */}
          {meta?.description && (
            <div className="pt-3 border-t border-white/[0.06]">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 mb-1.5">
                {isTorrent ? 'Sinopse' : 'Descrição'}
              </p>
              <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">
                {meta.description}
              </p>
            </div>
          )}

          {/* Technical Metadata Chips */}
          {techBadges.length > 0 && (
            <div className="pt-3 border-t border-white/[0.06]">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 mb-2">
                Ficha técnica
              </p>
              <div className="flex flex-wrap gap-1.5">
                {techBadges.map((badge) => (
                  <span
                    key={badge}
                    className="px-2.5 py-1 rounded-lg bg-[#0B0B0E] border border-white/[0.07] text-[11px] text-zinc-300 tabular-nums"
                  >
                    {badge}
                  </span>
                ))}
                {task.infoHash && (
                  <span className="px-2.5 py-1 rounded-lg bg-[#0B0B0E] border border-white/[0.07] text-[11px] font-mono text-zinc-400">
                    Hash: {task.infoHash.slice(0, 12)}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-4 sm:px-5 py-3 border-t border-white/[0.06] bg-[#0D0D10] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-zinc-500 truncate max-w-[260px]" title={task.outputPath || task.outputDir}>
            {task.outputPath || task.outputDir}
          </span>

          <div className="flex items-center gap-2 ml-auto">
            {(task.outputPath || task.outputDir) && task.status === 'completed' && (
              <button
                type="button"
                onClick={() =>
                  task.outputPath
                    ? window.velo.showInFolder(task.outputPath)
                    : window.velo.openFile(task.outputDir)
                }
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Abrir pasta</span>
              </button>
            )}
            {task.outputPath && task.status === 'completed' && (
              <button
                type="button"
                onClick={() => window.velo.openFile(task.outputPath!)}
                className="h-8 px-3.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Player externo</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
