import { useEffect, useMemo, useRef, useState } from 'react';
import { Globe, Layers, Magnet, Radar, Trash2 } from 'lucide-react';
import type {
  AnalyzedMedia,
  AnalyzedTorrent,
  AppSettings,
  DownloadRequest,
  DownloadTask,
  EngineStatus,
  TorrentDownloadRequest,
} from '@shared/types';
import { TitleBar } from './components/TitleBar';
import { UrlInputBar } from './components/UrlInputBar';
import { MediaPreviewCard } from './components/MediaPreviewCard';
import { TorrentPreviewCard } from './components/TorrentPreviewCard';
import { DownloadItem } from './components/DownloadItem';
import { MediaDetailsModal } from './components/MediaDetailsModal';
import { SettingsModal } from './components/SettingsModal';

type FilterTab = 'all' | 'active' | 'torrents' | 'completed';

function isTorrentInput(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  return trimmed.startsWith('magnet:?') || trimmed.endsWith('.torrent');
}

function cleanIpcError(err: unknown): string {
  const rawMsg = err instanceof Error ? err.message : String(err);
  return rawMsg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
}

export default function App() {
  const [url, setUrl] = useState('');
  const [deepSniffMode, setDeepSniffMode] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AnalyzedMedia | null>(null);
  const [torrentPreview, setTorrentPreview] = useState<AnalyzedTorrent | null>(null);
  const [draggingTorrent, setDraggingTorrent] = useState(false);
  const dragDepthRef = useRef(0);

  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectTaskId, setInspectTaskId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');

  useEffect(() => {
    let mounted = true;

    Promise.all([
      window.velo.getSettings(),
      window.velo.getDownloads(),
      window.velo.getEngineStatus(),
    ]).then(([loadedSettings, loadedDownloads, loadedEngine]) => {
      if (!mounted) return;
      setSettings(loadedSettings);
      setDownloads(loadedDownloads);
      setEngineStatus(loadedEngine);
    });

    const unsubDownloads = window.velo.onDownloadsUpdate((tasks) => {
      setDownloads(tasks);
    });
    const unsubEngine = window.velo.onEngineStatus((status) => {
      setEngineStatus(status);
    });

    // Global paste shortcut for URLs and Magnet links
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const text = e.clipboardData?.getData('text')?.trim();
      if (text && (/^https?:\/\//i.test(text) || /^magnet:\?/i.test(text))) {
        setUrl(text);
        setAnalyzeError(null);
      }
    };
    window.addEventListener('paste', handleGlobalPaste);

    return () => {
      mounted = false;
      unsubDownloads();
      unsubEngine();
      window.removeEventListener('paste', handleGlobalPaste);
    };
  }, []);

  const analyzeTorrentFile = async (filePath: string) => {
    setAnalyzing(true);
    setAnalyzeError(null);
    setPreview(null);
    try {
      const parsed = await window.velo.analyzeTorrent({ filePath });
      setTorrentPreview(parsed);
    } catch (err) {
      setAnalyzeError(cleanIpcError(err) || 'Não foi possível ler o arquivo .torrent.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAnalyze = async (forceDeepSniff?: boolean) => {
    const trimmed = url.trim();
    if (!trimmed) return;

    setAnalyzing(true);
    setAnalyzeError(null);

    try {
      if (isTorrentInput(trimmed)) {
        const result = await window.velo.analyzeTorrent({ uri: trimmed });
        setPreview(null);
        setTorrentPreview(result);
      } else {
        const result = await window.velo.analyzeUrl(trimmed, {
          forceDeepSniff: forceDeepSniff ?? deepSniffMode,
        });
        setTorrentPreview(null);
        setPreview(result);
      }
    } catch (err) {
      setAnalyzeError(cleanIpcError(err) || 'Não foi possível analisar este link.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handlePickTorrentFile = async () => {
    const filePath = await window.velo.pickTorrentFile();
    if (filePath) {
      await analyzeTorrentFile(filePath);
    }
  };

  const handleStartDownload = async (request: DownloadRequest) => {
    await window.velo.startDownload(request);
    setPreview(null);
    setUrl('');
    setDeepSniffMode(false);
  };

  const handleStartTorrentDownload = async (request: TorrentDownloadRequest) => {
    await window.velo.startTorrentDownload(request);
    setTorrentPreview(null);
    setUrl('');
  };

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    const updated = await window.velo.updateSettings(partial);
    setSettings(updated);
  };

  const handleUpdateEngine = async () => {
    const updated = await window.velo.updateEngine();
    setEngineStatus(updated);
  };

  const handleRefreshTrackers = async () => {
    await window.velo.refreshTrackers();
    const updated = await window.velo.getSettings();
    setSettings(updated);
  };

  // Drag & drop support for .torrent files without overlay flicker
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('Files')) {
      dragDepthRef.current += 1;
      setDraggingTorrent(true);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDraggingTorrent(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDraggingTorrent(false);
    const files = Array.from(e.dataTransfer.files);
    const torrentFile = files.find((f) => f.name.toLowerCase().endsWith('.torrent'));
    if (!torrentFile) {
      setAnalyzeError('Arraste um arquivo com extensão .torrent.');
      return;
    }
    const filePath = window.velo.getDroppedFilePath(torrentFile);
    if (filePath) {
      await analyzeTorrentFile(filePath);
    }
  };

  const activeCount = useMemo(
    () =>
      downloads.filter(
        (d) =>
          d.status === 'queued' ||
          d.status === 'starting' ||
          d.status === 'metadata' ||
          d.status === 'downloading' ||
          d.status === 'paused' ||
          d.status === 'merging'
      ).length,
    [downloads]
  );

  const torrentCount = useMemo(
    () => downloads.filter((d) => d.kind === 'torrent').length,
    [downloads]
  );

  const completedCount = useMemo(
    () => downloads.filter((d) => d.status === 'completed').length,
    [downloads]
  );

  const inspectedTask = useMemo(
    () => (inspectTaskId ? downloads.find((d) => d.id === inspectTaskId) ?? null : null),
    [downloads, inspectTaskId]
  );

  const visibleDownloads = useMemo(() => {
    if (filterTab === 'active') {
      return downloads.filter(
        (d) =>
          d.status === 'queued' ||
          d.status === 'starting' ||
          d.status === 'metadata' ||
          d.status === 'downloading' ||
          d.status === 'paused' ||
          d.status === 'merging'
      );
    }
    if (filterTab === 'torrents') {
      return downloads.filter((d) => d.kind === 'torrent');
    }
    if (filterTab === 'completed') {
      return downloads.filter((d) => d.status === 'completed');
    }
    return downloads;
  }, [downloads, filterTab]);

  const isEmptyHome = !preview && !torrentPreview && downloads.length === 0;

  return (
    <div
      className="h-screen flex flex-col bg-[#09090B] text-zinc-100 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <TitleBar engineStatus={engineStatus} onOpenSettings={() => setSettingsOpen(true)} />

      {/* Drag & drop overlay */}
      {draggingTorrent && (
        <div
          className="fixed inset-0 z-40 bg-black/75 backdrop-blur-sm flex items-center justify-center p-8 pointer-events-none"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-dashed border-emerald-400/60 bg-emerald-500/10 p-10 text-center">
            <Magnet className="w-8 h-8 text-emerald-400 mx-auto mb-3" />
            <p className="text-sm font-semibold text-zinc-100">Solte o arquivo .torrent aqui</p>
            <p className="mt-1 text-xs text-zinc-400">
              Otimizado automaticamente com DHT, PEX e os melhores trackers.
            </p>
          </div>
        </div>
      )}

      <main className="flex-1 overflow-y-auto">
        <div
          className={`max-w-3xl mx-auto px-4 sm:px-6 transition-all duration-300 ${
            isEmptyHome ? 'min-h-full flex flex-col justify-center py-10 sm:py-12' : 'py-5 sm:py-7'
          }`}
        >
          {/* Minimalist Hero Header when empty */}
          {isEmptyHome && (
            <div className="text-center mb-7 sm:mb-8">
              <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-zinc-100">
                Vídeos da web e filmes Torrent em um só lugar.
              </h1>
              <p className="mt-2 text-xs text-zinc-500">
                Cole qualquer link de vídeo, magnet:? ou arraste um arquivo .torrent — pré-otimizado
                para velocidade máxima.
              </p>
            </div>
          )}

          {/* Unified URL / Magnet Bar */}
          <UrlInputBar
            url={url}
            onUrlChange={setUrl}
            onAnalyze={handleAnalyze}
            onPickTorrentFile={handlePickTorrentFile}
            analyzing={analyzing}
            deepSniffMode={deepSniffMode}
            onToggleDeepSniff={() => setDeepSniffMode((v) => !v)}
            error={analyzeError}
            onClearError={() => setAnalyzeError(null)}
          />

          {/* Subtle capability hints on empty state */}
          {isEmptyHome && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5 text-[11px] text-zinc-500">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/[0.06]">
                <Globe className="w-3 h-3 text-zinc-400" />
                1.000+ sites de vídeo
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/[0.06]">
                <Radar className="w-3 h-3 text-indigo-400" />
                Deep Sniffer HLS / DASH / MP4
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/[0.06] border border-emerald-500/15 text-emerald-300/90">
                <Magnet className="w-3 h-3 text-emerald-400" />
                Filmes Torrent · DHT + PEX + Top Trackers
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/[0.06]">
                <Layers className="w-3 h-3 text-zinc-400" />
                Até 4K · MP4 e MP3
              </span>
            </div>
          )}

          {/* Web Video Preview Card */}
          {preview && settings && (
            <div className="mt-5">
              <MediaPreviewCard
                media={preview}
                settings={settings}
                onDownload={handleStartDownload}
                onDismiss={() => setPreview(null)}
              />
            </div>
          )}

          {/* Torrent Preview Card */}
          {torrentPreview && settings && (
            <div className="mt-5">
              <TorrentPreviewCard
                torrent={torrentPreview}
                settings={settings}
                onDownload={handleStartTorrentDownload}
                onDismiss={() => setTorrentPreview(null)}
              />
            </div>
          )}

          {/* Downloads Queue & History */}
          {downloads.length > 0 && (
            <section className="mt-7">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-[#111114] border border-white/[0.06]">
                  {(
                    [
                      { id: 'all', label: `Todos (${downloads.length})` },
                      { id: 'active', label: `Ativos (${activeCount})` },
                      ...(torrentCount > 0
                        ? [{ id: 'torrents' as const, label: `Torrents (${torrentCount})` }]
                        : []),
                      { id: 'completed', label: `Concluídos (${completedCount})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setFilterTab(tab.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                        filterTab === tab.id
                          ? 'bg-white/[0.09] text-zinc-100'
                          : 'text-zinc-500 hover:text-zinc-300'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {downloads.some(
                  (d) =>
                    d.status === 'completed' || d.status === 'cancelled' || d.status === 'error'
                ) && (
                  <button
                    onClick={() => window.velo.clearCompleted()}
                    className="text-[11px] text-zinc-500 hover:text-zinc-300 transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Limpar histórico</span>
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {visibleDownloads.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500 rounded-xl border border-dashed border-white/[0.07]">
                    Nenhum item nesta aba.
                  </div>
                ) : (
                  visibleDownloads.map((task) => (
                    <DownloadItem
                      key={task.id}
                      task={task}
                      onInspect={(t) => setInspectTaskId(t.id)}
                      onPause={(id) => window.velo.pauseDownload(id)}
                      onResume={(id) => window.velo.resumeDownload(id)}
                      onCancel={(id) => window.velo.cancelDownload(id)}
                      onRetry={(id) => window.velo.retryDownload(id)}
                      onRemove={(id) => window.velo.removeDownload(id)}
                    />
                  ))
                )}
              </div>
            </section>
          )}
        </div>
      </main>

      {inspectedTask && (
        <MediaDetailsModal task={inspectedTask} onClose={() => setInspectTaskId(null)} />
      )}

      {settingsOpen && settings && (
        <SettingsModal
          settings={settings}
          engineStatus={engineStatus}
          onUpdateSettings={handleUpdateSettings}
          onUpdateEngine={handleUpdateEngine}
          onRefreshTrackers={handleRefreshTrackers}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
