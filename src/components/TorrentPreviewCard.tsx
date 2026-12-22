import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  Film,
  FolderOpen,
  Magnet,
  Subtitles,
  X,
  Zap,
} from 'lucide-react';
import type {
  AnalyzedTorrent,
  AppSettings,
  TorrentDownloadRequest,
  TorrentFileEntry,
} from '@shared/types';
import { formatBytes } from '../utils/format';

interface TorrentPreviewCardProps {
  torrent: AnalyzedTorrent;
  settings: AppSettings;
  onDownload: (request: TorrentDownloadRequest) => void;
  onDismiss: () => void;
}

function getSmartMovieIndices(files: TorrentFileEntry[]): number[] {
  const movieAndSubs = files.filter((f) => (f.isVideo && !f.isSample) || f.isSubtitle);
  if (movieAndSubs.length > 0) return movieAndSubs.map((f) => f.index);
  return files.map((f) => f.index);
}

export function TorrentPreviewCard({
  torrent,
  settings,
  onDownload,
  onDismiss,
}: TorrentPreviewCardProps) {
  const [selectedIndices, setSelectedIndices] = useState<number[]>(() =>
    getSmartMovieIndices(torrent.files)
  );
  const [prioritizeStreaming, setPrioritizeStreaming] = useState<boolean>(
    settings.torrent.prioritizeMovieHeadTail
  );
  const [customDir, setCustomDir] = useState<string | null>(null);

  useEffect(() => {
    setSelectedIndices(getSmartMovieIndices(torrent.files));
    setPrioritizeStreaming(settings.torrent.prioritizeMovieHeadTail);
    setCustomDir(null);
  }, [torrent, settings.torrent.prioritizeMovieHeadTail]);

  const selectedSet = useMemo(() => new Set(selectedIndices), [selectedIndices]);

  const selectedBytes = useMemo(() => {
    if (torrent.files.length === 0) return torrent.totalLength;
    return torrent.files
      .filter((f) => selectedSet.has(f.index))
      .reduce((acc, f) => acc + f.length, 0);
  }, [torrent.files, torrent.totalLength, selectedSet]);

  const toggleFile = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx].sort((a, b) => a - b)
    );
  };

  const handlePickFolder = async () => {
    const picked = await window.velo.pickDownloadFolder();
    if (picked) setCustomDir(picked);
  };

  const sep = settings.downloadDir.includes('/') ? '/' : '\\';
  const defaultTorrentDir = `${settings.downloadDir.replace(/[\\/]+$/, '')}${sep}Torrents`;
  const activeDir = customDir || defaultTorrentDir;
  const shortDir = activeDir.split(/[\\/]/).filter(Boolean).slice(-2).join(sep);

  const handleStart = () => {
    if (torrent.files.length > 0 && selectedIndices.length === 0) return;

    onDownload({
      sourceType: torrent.sourceType,
      uri: torrent.uri,
      torrentFilePath: torrent.torrentFilePath,
      title: torrent.name,
      infoHash: torrent.infoHash,
      outputDir: activeDir,
      selectedFileIndices:
        torrent.files.length > 0 && selectedIndices.length < torrent.files.length
          ? selectedIndices
          : undefined,
      prioritizeStreaming,
    });
  };

  const hasMultipleFiles = torrent.files.length > 1;
  const hasMovieFilterBenefit =
    hasMultipleFiles && getSmartMovieIndices(torrent.files).length < torrent.files.length;

  return (
    <div className="rounded-2xl bg-[#111114] border border-emerald-500/20 p-4 shadow-xl shadow-black/40">
      {/* Header */}
      <div className="flex items-start gap-3.5">
        <div className="w-12 h-12 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0">
          <Magnet className="w-5 h-5 text-emerald-400" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-zinc-100 leading-snug line-clamp-2 break-words">
              {torrent.name}
            </h2>
            <button
              onClick={onDismiss}
              title="Fechar prévia"
              className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-medium">
              TORRENT
            </span>
            {selectedBytes ? (
              <span className="tabular-nums text-zinc-300 font-medium">
                {formatBytes(selectedBytes)}
              </span>
            ) : (
              <span>Tamanho via DHT/Trackers</span>
            )}
            <span className="text-zinc-600">·</span>
            <span className="inline-flex items-center gap-1 text-emerald-400/90">
              <Zap className="w-3 h-3" />
              DHT + PEX + {torrent.boostedTrackersCount} trackers turbo
            </span>
            {torrent.infoHash && (
              <>
                <span className="text-zinc-600">·</span>
                <span className="font-mono text-[10px] text-zinc-500">
                  {torrent.infoHash.slice(0, 10)}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* File selection list for .torrent files */}
      {torrent.files.length > 0 ? (
        <div className="mt-4 pt-3.5 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <p className="text-[11px] font-medium text-zinc-400">
              Arquivos ({selectedIndices.length}/{torrent.files.length} selecionados)
            </p>
            {hasMultipleFiles && (
              <div className="flex items-center gap-1.5">
                {hasMovieFilterBenefit && (
                  <button
                    type="button"
                    onClick={() => setSelectedIndices(getSmartMovieIndices(torrent.files))}
                    className="px-2 py-1 rounded-md text-[11px] bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 transition-colors cursor-pointer"
                  >
                    Filme + Legendas
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedIndices(torrent.files.map((f) => f.index))}
                  className="px-2 py-1 rounded-md text-[11px] bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 transition-colors cursor-pointer"
                >
                  Todos
                </button>
              </div>
            )}
          </div>

          <div className="max-h-44 overflow-y-auto space-y-1 pr-1">
            {torrent.files.map((file) => {
              const checked = selectedSet.has(file.index);
              return (
                <button
                  key={file.index}
                  type="button"
                  onClick={() => toggleFile(file.index)}
                  className={`w-full px-2.5 py-2 rounded-lg border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                    checked
                      ? 'bg-white/[0.05] border-white/[0.12] text-zinc-100'
                      : 'bg-transparent border-white/[0.04] text-zinc-500 hover:border-white/[0.09]'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                      checked
                        ? 'bg-emerald-400 border-emerald-400 text-zinc-950'
                        : 'border-zinc-600'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3 stroke-[3]" />}
                  </div>

                  {file.isVideo ? (
                    <Film className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  ) : file.isSubtitle ? (
                    <Subtitles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  )}

                  <span className="flex-1 text-xs truncate" title={file.path}>
                    {file.path}
                  </span>

                  <span className="text-[11px] text-zinc-500 tabular-nums shrink-0">
                    {formatBytes(file.length)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mt-4 pt-3.5 border-t border-white/[0.06] text-xs text-zinc-400 leading-relaxed">
          Link Magnet pronto. O Velo injeta automaticamente os{' '}
          <span className="text-zinc-200 font-medium">
            {torrent.boostedTrackersCount} melhores trackers públicos
          </span>{' '}
          + DHT/PEX/LPD e até{' '}
          <span className="text-zinc-200 font-medium">
            {settings.torrent.maxPeersPerTorrent} peers
          </span>{' '}
          para maximizar seeds e velocidade desde o início.
        </div>
      )}

      {/* Footer options + download CTA */}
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

          <button
            type="button"
            onClick={() => setPrioritizeStreaming((v) => !v)}
            title="Baixa início e fim do arquivo primeiro para permitir preview mais rápido"
            className={`h-8 px-2.5 rounded-lg border text-[11px] transition-colors flex items-center gap-1.5 cursor-pointer ${
              prioritizeStreaming
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-[#16161A] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Priorizar início do filme</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleStart}
          disabled={torrent.files.length > 0 && selectedIndices.length === 0}
          className="w-full sm:w-auto justify-center h-9 px-5 rounded-xl bg-emerald-400 text-zinc-950 font-semibold text-xs hover:bg-emerald-300 active:scale-[0.98] disabled:opacity-40 transition-all flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed"
        >
          <Download className="w-3.5 h-3.5 stroke-[2.2]" />
          <span>Baixar Torrent</span>
        </button>
      </div>
    </div>
  );
}
