import { useEffect, useState } from 'react';
import { FolderOpen, RefreshCw, X, CheckCircle2, AlertCircle, Magnet } from 'lucide-react';
import type { AppSettings, CookiesBrowser, EngineStatus, TorrentSettings } from '@shared/types';

interface SettingsModalProps {
  settings: AppSettings;
  engineStatus: EngineStatus | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onUpdateEngine: () => Promise<void>;
  onRefreshTrackers: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  engineStatus,
  onUpdateSettings,
  onUpdateEngine,
  onRefreshTrackers,
  onClose,
}: SettingsModalProps) {
  const [updatingEngine, setUpdatingEngine] = useState(false);
  const [refreshingTrackers, setRefreshingTrackers] = useState(false);
  const [clearedSession, setClearedSession] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const updateTorrent = (partial: Partial<TorrentSettings>) =>
    onUpdateSettings({
      torrent: {
        ...settings.torrent,
        ...partial,
      },
    });

  const handlePickFolder = async () => {
    const picked = await window.velo.pickDownloadFolder();
    if (picked) {
      await onUpdateSettings({ downloadDir: picked });
    }
  };

  const handleEngineUpdate = async () => {
    setUpdatingEngine(true);
    try {
      await onUpdateEngine();
    } finally {
      setUpdatingEngine(false);
    }
  };

  const handleRefreshTrackers = async () => {
    setRefreshingTrackers(true);
    try {
      await onRefreshTrackers();
    } finally {
      setRefreshingTrackers(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-[#111114] border border-white/[0.09] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-zinc-100">Configurações</h2>
          <button
            onClick={onClose}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-5 max-h-[80vh] overflow-y-auto">
          {/* Download folder */}
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Pasta padrão de downloads
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#0B0B0E] border border-white/[0.07] text-xs text-zinc-400 flex items-center truncate">
                {settings.downloadDir}
              </div>
              <button
                onClick={handlePickFolder}
                className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-zinc-200 transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Alterar</span>
              </button>
            </div>
          </div>

          {/* Quality + Concurrency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Qualidade preferida (Web)
              </label>
              <select
                value={settings.defaultQuality}
                onChange={(e) =>
                  onUpdateSettings({
                    defaultQuality: e.target.value as AppSettings['defaultQuality'],
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#0B0B0E] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none focus:border-white/25"
              >
                <option value="best">Melhor disponível</option>
                <option value="1080">Full HD (1080p)</option>
                <option value="720">HD (720p)</option>
                <option value="audio">Somente Áudio</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Downloads simultâneos
              </label>
              <select
                value={settings.maxConcurrent}
                onChange={(e) => onUpdateSettings({ maxConcurrent: Number(e.target.value) })}
                className="w-full h-9 px-2.5 rounded-lg bg-[#0B0B0E] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none focus:border-white/25"
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'download' : 'downloads'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Torrent Performance Section */}
          <div className="p-3.5 rounded-xl bg-[#0D0F0E] border border-emerald-500/15 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Magnet className="w-3.5 h-3.5 text-emerald-400" />
                <p className="text-xs font-semibold text-zinc-100">
                  Torrent · Velocidade &amp; Seeds
                </p>
              </div>
              <button
                onClick={handleRefreshTrackers}
                disabled={refreshingTrackers}
                className="h-7 px-2.5 rounded-md bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-[11px] font-medium text-emerald-300 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${refreshingTrackers ? 'animate-spin' : ''}`} />
                <span>
                  Atualizar trackers ({settings.torrent.customTrackersCount ?? 32})
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Máx. peers por torrent
                </label>
                <select
                  value={settings.torrent.maxPeersPerTorrent}
                  onChange={(e) => updateTorrent({ maxPeersPerTorrent: Number(e.target.value) })}
                  className="w-full h-8 px-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none"
                >
                  <option value={100}>100 peers</option>
                  <option value={200}>200 peers (Recomendado)</option>
                  <option value={300}>300 peers (Agressivo)</option>
                  <option value={500}>500 peers (Máximo)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  Limite de upload
                </label>
                <select
                  value={settings.torrent.maxUploadSpeedKbps}
                  onChange={(e) => updateTorrent({ maxUploadSpeedKbps: Number(e.target.value) })}
                  className="w-full h-8 px-2 rounded-lg bg-[#09090B] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none"
                >
                  <option value={256}>256 KB/s</option>
                  <option value={512}>512 KB/s (Recomendado)</option>
                  <option value={1024}>1 MB/s</option>
                  <option value={2048}>2 MB/s</option>
                  <option value={0}>Ilimitado</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="text-zinc-300">Injetar melhores trackers automaticamente</span>
                <input
                  type="checkbox"
                  checked={settings.torrent.autoInjectTrackers}
                  onChange={(e) => updateTorrent({ autoInjectTrackers: e.target.checked })}
                  className="w-4 h-4 accent-emerald-400 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="text-zinc-300">DHT (IPv4/IPv6) + PEX + Descoberta Local</span>
                <input
                  type="checkbox"
                  checked={settings.torrent.enableDhtPexLpd}
                  onChange={(e) => updateTorrent({ enableDhtPexLpd: e.target.checked })}
                  className="w-4 h-4 accent-emerald-400 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between text-xs cursor-pointer">
                <span className="text-zinc-300">Priorizar início/fim do filme (head/tail)</span>
                <input
                  type="checkbox"
                  checked={settings.torrent.prioritizeMovieHeadTail}
                  onChange={(e) => updateTorrent({ prioritizeMovieHeadTail: e.target.checked })}
                  className="w-4 h-4 accent-emerald-400 rounded cursor-pointer"
                />
              </label>
            </div>
          </div>

          {/* Browser cookies */}
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              Cookies do navegador (opcional, para vídeos web privados)
            </label>
            <select
              value={settings.cookiesBrowser}
              onChange={(e) =>
                onUpdateSettings({ cookiesBrowser: e.target.value as CookiesBrowser })
              }
              className="w-full h-9 px-2.5 rounded-lg bg-[#0B0B0E] border border-white/[0.08] text-xs text-zinc-200 focus:outline-none focus:border-white/25"
            >
              <option value="none">Desativado</option>
              <option value="chrome">Google Chrome</option>
              <option value="edge">Microsoft Edge</option>
              <option value="firefox">Mozilla Firefox</option>
              <option value="brave">Brave</option>
            </select>
          </div>

          {/* Web toggles */}
          <div className="space-y-2.5">
            <label className="flex items-center justify-between p-3 rounded-xl bg-[#0D0D10] border border-white/[0.06] cursor-pointer">
              <div>
                <p className="text-xs font-medium text-zinc-200">Deep Sniffer automático</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Intercepta streams HLS/DASH/MP4 quando a extração direta falha.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoDeepSniff}
                onChange={(e) => onUpdateSettings({ autoDeepSniff: e.target.checked })}
                className="w-4 h-4 accent-indigo-500 rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-xl bg-[#0D0D10] border border-white/[0.06] cursor-pointer">
              <div>
                <p className="text-xs font-medium text-zinc-200">Embutir metadados</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Salva título e informações do vídeo dentro do arquivo final.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.embedMetadata}
                onChange={(e) => onUpdateSettings({ embedMetadata: e.target.checked })}
                className="w-4 h-4 accent-indigo-500 rounded cursor-pointer"
              />
            </label>

            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0D0D10] border border-white/[0.06]">
              <div>
                <p className="text-xs font-medium text-zinc-200">Sessão do Modo Interativo</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Remove cookies e logins salvos no navegador interno de captura.
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await window.velo.clearBrowserSession();
                  setClearedSession(true);
                  setTimeout(() => setClearedSession(false), 2500);
                }}
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-zinc-200 transition-colors shrink-0 cursor-pointer"
              >
                {clearedSession ? 'Sessão limpa!' : 'Limpar logins'}
              </button>
            </div>
          </div>

          {/* Engines status */}
          <div className="p-3.5 rounded-xl bg-[#0D0D10] border border-white/[0.06]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-zinc-200">Motores Integrados</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    {engineStatus?.ytdlpReady ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3 h-3 text-amber-400" />
                    )}
                    yt-dlp {engineStatus?.ytdlpVersion ?? 'pendente'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {engineStatus?.aria2Ready ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3 h-3 text-amber-400" />
                    )}
                    aria2 {engineStatus?.aria2Version ?? 'pendente'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    {engineStatus?.ffmpegReady ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3 h-3 text-amber-400" />
                    )}
                    FFmpeg
                  </span>
                </div>
              </div>

              <button
                onClick={handleEngineUpdate}
                disabled={updatingEngine || engineStatus?.downloadingEngine}
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] disabled:opacity-50 text-xs font-medium text-zinc-200 transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    updatingEngine || engineStatus?.downloadingEngine ? 'animate-spin' : ''
                  }`}
                />
                <span>Atualizar</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
