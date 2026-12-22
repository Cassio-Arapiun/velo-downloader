import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Globe, Layers, Loader2, Magnet, MonitorPlay, Radar, Trash2, X } from 'lucide-react';
import type {
  AnalyzedMedia,
  AnalyzedTorrent,
  AppSettings,
  DownloadRequest,
  DownloadTask,
  EngineStatus,
  InteractiveCaptureUpdate,
  TorrentDownloadRequest,
} from '@shared/types';
import { TitleBar, type AppView } from './components/TitleBar';
import { UrlInputBar } from './components/UrlInputBar';
import { MediaPreviewCard } from './components/MediaPreviewCard';
import { TorrentPreviewCard } from './components/TorrentPreviewCard';
import { DownloadItem } from './components/DownloadItem';
import { MediaDetailsModal } from './components/MediaDetailsModal';
import { SettingsModal } from './components/SettingsModal';
import { CreditsView } from './components/CreditsView';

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
  const [activeView, setActiveView] = useState<AppView>('home');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [url, setUrl] = useState('');
  const [deepSniffMode, setDeepSniffMode] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AnalyzedMedia | null>(null);
  const [torrentPreview, setTorrentPreview] = useState<AnalyzedTorrent | null>(null);
  const [interactiveState, setInteractiveState] = useState<InteractiveCaptureUpdate | null>(null);
  const [finishingCapture, setFinishingCapture] = useState(false);
  const [draggingTorrent, setDraggingTorrent] = useState(false);
  const dragDepthRef = useRef(0);

  const [downloads, setDownloads] = useState<DownloadTask[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatus | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectTaskId, setInspectTaskId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  };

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
    const unsubInteractive = window.velo.onInteractiveCaptureUpdate((update) => {
      setInteractiveState(update.active || update.streams.length > 0 ? update : null);
    });

    // Global shortcuts: Ctrl+, opens settings; Ctrl+K switches to home
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        setActiveView('home');
      }
    };
    window.addEventListener('keydown', handleGlobalKey);

    // Global paste shortcut for URLs and Magnet links
    const handleGlobalPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const text = e.clipboardData?.getData('text')?.trim();
      if (text && (/^https?:\/\//i.test(text) || /^magnet:\?/i.test(text))) {
        setActiveView('home');
        setUrl(text);
        setAnalyzeError(null);
      }
    };
    window.addEventListener('paste', handleGlobalPaste);

    return () => {
      mounted = false;
      unsubDownloads();
      unsubEngine();
      unsubInteractive();
      window.removeEventListener('keydown', handleGlobalKey);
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

  const handleStartInteractive = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setAnalyzeError(null);
    setPreview(null);
    setTorrentPreview(null);
    try {
      await window.velo.startInteractiveCapture(trimmed);
    } catch (err) {
      setAnalyzeError(cleanIpcError(err) || 'Não foi possível abrir o navegador de captura.');
    }
  };

  const handleFinishInteractive = async (streamId?: string) => {
    setFinishingCapture(true);
    setAnalyzeError(null);
    try {
      const result = await window.velo.finishInteractiveCapture(streamId);
      setInteractiveState(null);
      if (result) {
        setPreview(result);
      } else {
        setAnalyzeError(
          'Nenhum stream de vídeo foi capturado. Dê Play no vídeo antes de finalizar a captura.'
        );
      }
    } catch (err) {
      setInteractiveState(null);
      setAnalyzeError(cleanIpcError(err) || 'Erro ao finalizar captura.');
    } finally {
      setFinishingCapture(false);
    }
  };

  const handleCancelInteractive = async () => {
    await window.velo.cancelInteractiveCapture();
    setInteractiveState(null);
  };

  const handlePickTorrentFile = async () => {
    const filePath = await window.velo.pickTorrentFile();
    if (filePath) {
      setActiveView('home');
      await analyzeTorrentFile(filePath);
    }
  };

  const handleStartDownload = async (request: DownloadRequest) => {
    await window.velo.startDownload(request);
    setPreview(null);
    setUrl('');
    setDeepSniffMode(false);
    showToast('Download adicionado à fila.');
  };

  const handleStartTorrentDownload = async (request: TorrentDownloadRequest) => {
    await window.velo.startTorrentDownload(request);
    setTorrentPreview(null);
    setUrl('');
    showToast('Download Torrent iniciado com trackers otimizados.');
  };

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    const updated = await window.velo.updateSettings(partial);
    setSettings(updated);
  };

  const handleUpdateEngine = async () => {
    const updated = await window.velo.updateEngine();
    setEngineStatus(updated);
    showToast('Motores atualizados.');
  };

  const handleRefreshTrackers = async () => {
    const res = await window.velo.refreshTrackers();
    const updated = await window.velo.getSettings();
    setSettings(updated);
    showToast(`${res.count} trackers públicos atualizados.`);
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
      setActiveView('home');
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

  const isEmptyHome = !preview && !torrentPreview && !interactiveState && downloads.length === 0;

  return (
    <div
      className="h-screen flex flex-col bg-[#09090B] text-zinc-100 relative"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <TitleBar
        activeView={activeView}
        onChangeView={setActiveView}
        activeDownloadsCount={activeCount}
        engineStatus={engineStatus}
        onOpenSettings={() => setSettingsOpen(true)}
      />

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
        {activeView === 'credits' ? (
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <CreditsView engineStatus={engineStatus} />
          </div>
        ) : (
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
            onStartInteractive={handleStartInteractive}
            onPickTorrentFile={handlePickTorrentFile}
            analyzing={analyzing}
            deepSniffMode={deepSniffMode}
            onToggleDeepSniff={() => setDeepSniffMode((v) => !v)}
            error={analyzeError}
            onClearError={() => setAnalyzeError(null)}
          />

          {/* Interactive Browser Capture Live Panel */}
          {interactiveState && (
            <div className="mt-5 rounded-2xl bg-[#111114] border border-indigo-500/25 p-4 shadow-xl shadow-black/40">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center shrink-0">
                    <MonitorPlay className="w-4 h-4 text-indigo-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xs sm:text-sm font-semibold text-zinc-100">
                        Captura Interativa {interactiveState.active ? 'ativa' : 'concluída'}
                      </h2>
                      {interactiveState.active && (
                        <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {interactiveState.active
                        ? 'Faça login na janela aberta e dê Play na aula — os vídeos aparecerão abaixo automaticamente.'
                        : interactiveState.pageTitle || interactiveState.pageUrl}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCancelInteractive}
                  className="p-1 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                  title="Cancelar captura"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {interactiveState.drmDetected && interactiveState.streams.length === 0 && (
                <div className="mt-3 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200">
                  Detectamos sinal de proteção DRM nesta página. Vídeos protegidos por DRM não podem
                  ser baixados.
                </div>
              )}

              {interactiveState.streams.length > 0 ? (
                <div className="mt-3.5 pt-3 border-t border-white/[0.06] space-y-2">
                  <p className="text-[11px] font-medium text-zinc-400">
                    Streams detectados ({interactiveState.streams.length})
                  </p>
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                    {interactiveState.streams.map((stream, idx) => (
                      <div
                        key={stream.id}
                        className="px-3 py-2 rounded-xl bg-[#0B0B0E] border border-white/[0.07] flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-zinc-200 truncate">
                            #{idx + 1} · {stream.label}
                          </p>
                          <p className="text-[10px] text-zinc-500 font-mono truncate">
                            {stream.url}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={finishingCapture}
                          onClick={() => handleFinishInteractive(stream.id)}
                          className="h-7 px-3 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {finishingCapture ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : null}
                          <span>Usar este</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mt-3.5 pt-3 border-t border-white/[0.06] flex items-center gap-2 text-xs text-zinc-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
                  <span>Aguardando você iniciar o vídeo na janela aberta...</span>
                </div>
              )}
            </div>
          )}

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
                    onClick={async () => {
                      await window.velo.clearCompleted();
                      showToast('Histórico limpo.');
                    }}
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
        )}
      </main>

      {/* Subtle feedback toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-[#18181F] border border-white/[0.12] shadow-2xl text-xs text-zinc-100 flex items-center gap-2 pointer-events-none">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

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
