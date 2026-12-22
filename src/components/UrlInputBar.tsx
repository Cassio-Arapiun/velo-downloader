import { useEffect, useRef } from 'react';
import {
  Clipboard,
  Loader2,
  Radar,
  ArrowRight,
  X,
  Link2,
  Magnet,
  FileUp,
  MonitorPlay,
} from 'lucide-react';

interface UrlInputBarProps {
  url: string;
  onUrlChange: (value: string) => void;
  onAnalyze: (forceDeepSniff?: boolean) => void;
  onStartInteractive: () => void;
  onPickTorrentFile: () => void;
  analyzing: boolean;
  deepSniffMode: boolean;
  onToggleDeepSniff: () => void;
  error: string | null;
  onClearError: () => void;
}

function isTorrentText(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  return trimmed.startsWith('magnet:?') || trimmed.endsWith('.torrent');
}

export function UrlInputBar({
  url,
  onUrlChange,
  onAnalyze,
  onStartInteractive,
  onPickTorrentFile,
  analyzing,
  deepSniffMode,
  onToggleDeepSniff,
  error,
  onClearError,
}: UrlInputBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const torrentDetected = isTorrentText(url);

  useEffect(() => {
    const handleFocusShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', handleFocusShortcut);
    return () => window.removeEventListener('keydown', handleFocusShortcut);
  }, []);

  const handlePaste = async () => {
    try {
      const text = await window.velo.readClipboardText();
      if (text?.trim()) {
        onUrlChange(text.trim());
        onClearError();
        inputRef.current?.focus();
      }
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || analyzing) return;
    onAnalyze(deepSniffMode);
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="relative group">
        <div
          className={`relative flex flex-col sm:flex-row sm:items-center rounded-xl bg-[#111114] border transition-all shadow-lg shadow-black/30 ${
            torrentDetected
              ? 'border-emerald-500/35 focus-within:border-emerald-400/60 bg-[#111513]'
              : 'border-white/[0.08] focus-within:border-white/[0.22] focus-within:bg-[#131317]'
          }`}
        >
          <div className="flex items-center flex-1 min-w-0">
            <div className="pl-3.5 pr-2 text-zinc-500 shrink-0">
              {torrentDetected ? (
                <Magnet className="w-4 h-4 text-emerald-400" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
            </div>

            <input
              ref={inputRef}
              type="text"
              value={url}
              onChange={(e) => {
                onUrlChange(e.target.value);
                if (error) onClearError();
              }}
              placeholder="Cole um link de vídeo, magnet:? ou arraste um .torrent..."
              disabled={analyzing}
              spellCheck={false}
              className="flex-1 min-w-0 h-11 sm:h-12 bg-transparent text-[13px] sm:text-[14px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 pr-2"
            />

            {url && !analyzing && (
              <button
                type="button"
                onClick={() => {
                  onUrlChange('');
                  onClearError();
                  inputRef.current?.focus();
                }}
                className="p-2 mr-1 text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer shrink-0"
                title="Limpar"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-end gap-1.5 px-2 pb-2 pt-1.5 sm:p-0 sm:pr-1.5 border-t border-white/[0.05] sm:border-t-0 shrink-0">
            {!url && !analyzing && (
              <button
                type="button"
                onClick={handlePaste}
                className="h-8 px-2.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors flex items-center gap-1.5 cursor-pointer"
                title="Colar da área de transferência"
              >
                <Clipboard className="w-3.5 h-3.5" />
                <span>Colar</span>
              </button>
            )}

            {!analyzing && (
              <button
                type="button"
                onClick={onPickTorrentFile}
                className="h-8 px-2.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-emerald-300 hover:bg-emerald-500/10 transition-colors flex items-center gap-1.5 cursor-pointer"
                title="Abrir arquivo .torrent do computador"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>.torrent</span>
              </button>
            )}

            {!torrentDetected && url.trim() && !analyzing && (
              <button
                type="button"
                onClick={onStartInteractive}
                title="Modo Interativo: abre a página para você fazer login e dar Play enquanto o Velo captura o vídeo"
                className="h-8 px-2.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-indigo-300 hover:bg-indigo-500/10 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Interativo</span>
              </button>
            )}

            {!torrentDetected && (
              <button
                type="button"
                onClick={onToggleDeepSniff}
                disabled={analyzing}
                title="Modo Profundo: abre a página em segundo plano e intercepta streams HLS/DASH/MP4 ocultos"
                className={`h-8 px-2.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 border cursor-pointer ${
                  deepSniffMode
                    ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35'
                    : 'text-zinc-400 border-transparent hover:text-zinc-200 hover:bg-white/[0.05]'
                }`}
              >
                <Radar className="w-3.5 h-3.5" />
                <span>Profundo</span>
              </button>
            )}

            <button
              type="submit"
              disabled={!url.trim() || analyzing}
              className={`h-8 sm:h-9 px-3.5 sm:px-4 rounded-lg font-medium text-xs active:scale-[0.98] disabled:opacity-35 disabled:active:scale-100 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed ${
                torrentDetected
                  ? 'bg-emerald-400 text-zinc-950 hover:bg-emerald-300'
                  : 'bg-zinc-100 text-zinc-950 hover:bg-white'
              }`}
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{deepSniffMode && !torrentDetected ? 'Varrendo...' : 'Analisando...'}</span>
                </>
              ) : (
                <>
                  <span>{torrentDetected ? 'Abrir Torrent' : 'Analisar'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {error && (
        <div className="mt-2.5 px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/20 text-xs text-red-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span className="leading-relaxed break-words">{error}</span>
          {!torrentDetected && url.trim() && (
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onStartInteractive}
                className="px-2.5 py-1.5 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-200 font-medium transition-colors flex items-center gap-1 cursor-pointer"
              >
                <MonitorPlay className="w-3 h-3" />
                <span>Abrir com Login (Interativo)</span>
              </button>
              {!deepSniffMode && (
                <button
                  type="button"
                  onClick={() => onAnalyze(true)}
                  className="px-2.5 py-1.5 rounded-md bg-red-500/15 hover:bg-red-500/25 text-red-200 font-medium transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Radar className="w-3 h-3" />
                  <span>Modo Profundo</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
