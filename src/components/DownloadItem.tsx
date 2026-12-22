import {
  CheckCircle2,
  Eye,
  Film,
  FolderOpen,
  Music,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  X,
  AlertCircle,
  Loader2,
  Magnet,
  Users,
  ArrowUp,
} from 'lucide-react';
import type { DownloadTask } from '@shared/types';
import {
  formatBytes,
  formatDuration,
  formatRuntime,
  getTaskThumbnailUrl,
} from '../utils/format';

interface DownloadItemProps {
  task: DownloadTask;
  onInspect: (task: DownloadTask) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
}

export function DownloadItem({
  task,
  onInspect,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onRemove,
}: DownloadItemProps) {
  const isTorrent = task.kind === 'torrent';
  const thumbUrl = getTaskThumbnailUrl(task);
  const meta = task.metadata;
  const displayTitle = meta?.cleanTitle || task.title;
  const metaSummary = [
    meta?.year ? String(meta.year) : undefined,
    meta?.resolution,
    meta?.sourceTag,
    meta?.duration
      ? isTorrent || meta.mediaType === 'movie'
        ? formatRuntime(meta.duration)
        : formatDuration(meta.duration)
      : undefined,
    !isTorrent ? meta?.director : meta?.genres?.[0],
  ].filter(Boolean);
  const isActive =
    task.status === 'queued' ||
    task.status === 'starting' ||
    task.status === 'metadata' ||
    task.status === 'downloading' ||
    task.status === 'merging';
  const isPaused = task.status === 'paused';

  const statusText = (() => {
    switch (task.status) {
      case 'queued':
        return 'Na fila';
      case 'starting':
        return 'Conectando...';
      case 'metadata':
        return 'Buscando metadados (DHT/Trackers)...';
      case 'downloading':
        return 'Baixando';
      case 'paused':
        return 'Pausado';
      case 'merging':
        return 'Finalizando com FFmpeg...';
      case 'completed':
        return 'Concluído';
      case 'cancelled':
        return 'Cancelado';
      case 'error':
        return 'Falhou';
    }
  })();

  const sizeInfo =
    task.downloadedBytes && task.totalBytes
      ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
      : task.totalBytes
        ? formatBytes(task.totalBytes)
        : '';

  return (
    <div className="group rounded-xl bg-[#111114] border border-white/[0.06] hover:border-white/[0.11] p-3 sm:p-3.5 transition-all">
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-3.5">
        {/* Clickable Thumbnail / Poster for Preview */}
        <button
          type="button"
          onClick={() => onInspect(task)}
          title="Pré-visualizar e ver metadados"
          className={`relative rounded-lg overflow-hidden border shrink-0 flex items-center justify-center group/thumb cursor-pointer ${
            isTorrent && thumbUrl
              ? 'w-11 h-15 sm:w-12 sm:h-16 bg-zinc-900 border-white/[0.08]'
              : isTorrent
                ? 'w-12 h-9 sm:w-16 sm:h-11 bg-emerald-500/10 border-emerald-500/20'
                : 'w-14 h-10 sm:w-18 sm:h-12 bg-zinc-900 border-white/[0.06]'
          }`}
        >
          {thumbUrl ? (
            <img src={thumbUrl} alt={displayTitle} className="w-full h-full object-cover" />
          ) : isTorrent ? (
            <Magnet className="w-4 h-4 text-emerald-400" />
          ) : task.mode === 'audio' ? (
            <Music className="w-4 h-4 text-zinc-500" />
          ) : (
            <Film className="w-4 h-4 text-zinc-500" />
          )}
          <span className="absolute inset-0 bg-black/50 opacity-0 group-hover/thumb:opacity-100 transition-opacity flex items-center justify-center">
            <Eye className="w-3.5 h-3.5 text-white" />
          </span>
        </button>

        {/* Center details */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onInspect(task)}
              className="text-[13px] font-medium text-zinc-100 hover:text-white truncate text-left cursor-pointer"
              title="Clique para pré-visualizar e ver metadados"
            >
              {displayTitle}
            </button>
            <span
              className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                isTorrent
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              {isTorrent ? 'TORRENT' : task.formatLabel}
            </span>
          </div>

          {metaSummary.length > 0 && (
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-zinc-400 truncate">
              {metaSummary.join(' · ')}
            </div>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-zinc-500 tabular-nums">
            <span className="inline-flex items-center gap-1">
              {task.status === 'completed' && (
                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              )}
              {task.status === 'error' && <AlertCircle className="w-3 h-3 text-red-400" />}
              {(task.status === 'starting' ||
                task.status === 'merging' ||
                task.status === 'metadata') && (
                <Loader2
                  className={`w-3 h-3 animate-spin ${
                    isTorrent ? 'text-emerald-400' : 'text-indigo-400'
                  }`}
                />
              )}
              <span
                className={
                  task.status === 'completed'
                    ? 'text-emerald-400/90'
                    : task.status === 'error'
                      ? 'text-red-400'
                      : task.status === 'paused'
                        ? 'text-amber-400/90'
                        : task.status === 'downloading' ||
                            task.status === 'merging' ||
                            task.status === 'metadata'
                          ? 'text-zinc-300'
                          : 'text-zinc-500'
                }
              >
                {statusText}
              </span>
            </span>

            {!isTorrent && (
              <>
                <span>·</span>
                <span>{task.domain}</span>
              </>
            )}

            {isTorrent && (task.status === 'downloading' || task.status === 'metadata') && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-1 text-emerald-400/90">
                  <Users className="w-3 h-3" />
                  {task.seeds ?? 0} seeds · {task.peers ?? 0} peers
                </span>
              </>
            )}

            {sizeInfo && (
              <>
                <span>·</span>
                <span>{sizeInfo}</span>
              </>
            )}

            {task.status === 'downloading' && task.speed && (
              <>
                <span>·</span>
                <span className="text-zinc-200 font-medium">{task.speed}</span>
              </>
            )}

            {isTorrent && task.status === 'downloading' && task.uploadSpeed && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-0.5 text-zinc-500">
                  <ArrowUp className="w-2.5 h-2.5" />
                  {task.uploadSpeed}
                </span>
              </>
            )}

            {task.status === 'downloading' && task.eta && (
              <>
                <span>·</span>
                <span>ETA {task.eta}</span>
              </>
            )}
          </div>

          {task.status === 'error' && task.error && (
            <p className="mt-1 text-[11px] text-red-400/90 truncate" title={task.error}>
              {task.error}
            </p>
          )}
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1 shrink-0 ml-auto">
          <button
            onClick={() => onInspect(task)}
            title="Pré-visualizar e metadados"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>

          {(isActive || isPaused) && (
            <span className="mr-1.5 text-xs font-medium text-zinc-300 tabular-nums w-11 text-right">
              {Math.round(task.progress)}%
            </span>
          )}

          {isTorrent && isActive && (
            <button
              onClick={() => onPause(task.id)}
              title="Pausar torrent"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Pause className="w-3.5 h-3.5" />
            </button>
          )}

          {isTorrent && isPaused && (
            <button
              onClick={() => onResume(task.id)}
              title="Retomar torrent"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
            </button>
          )}

          {(isActive || isPaused) && (
            <button
              onClick={() => onCancel(task.id)}
              title="Cancelar download"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {task.status === 'completed' && (task.outputPath || task.outputDir) && (
            <>
              {task.outputPath && (
                <button
                  onClick={() => window.velo.openFile(task.outputPath!)}
                  title={isTorrent ? 'Reproduzir filme' : 'Reproduzir arquivo'}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                </button>
              )}
              <button
                onClick={() =>
                  task.outputPath
                    ? window.velo.showInFolder(task.outputPath)
                    : window.velo.openFile(task.outputDir)
                }
                title="Mostrar na pasta"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {(task.status === 'error' || task.status === 'cancelled') && (
            <button
              onClick={() => onRetry(task.id)}
              title="Tentar novamente"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          {!isActive && !isPaused && (
            <button
              onClick={() => onRemove(task.id)}
              title="Remover da lista"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors opacity-60 group-hover:opacity-100 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Sleek progress bar */}
      {(isActive || isPaused) && (
        <div className="mt-3 h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-200 ${
              isPaused
                ? 'bg-amber-400/70'
                : task.status === 'metadata'
                  ? 'bg-emerald-400 animate-subtle-pulse'
                  : task.status === 'merging' || task.status === 'starting'
                    ? 'bg-indigo-400 animate-subtle-pulse'
                    : isTorrent
                      ? 'bg-emerald-400'
                      : 'bg-zinc-100'
            }`}
            style={{
              width: `${Math.max(
                task.status === 'starting' || task.status === 'metadata' ? 12 : 2,
                task.progress
              )}%`,
            }}
          />
        </div>
      )}
    </div>
  );
}
