import { Minus, Square, X, Settings, Loader2, ArrowDownToLine } from 'lucide-react';
import type { EngineStatus } from '@shared/types';

interface TitleBarProps {
  engineStatus: EngineStatus | null;
  onOpenSettings: () => void;
}

export function TitleBar({ engineStatus, onOpenSettings }: TitleBarProps) {
  const isPreparing = engineStatus?.downloadingEngine;
  const isReady = engineStatus?.ytdlpReady && engineStatus?.ffmpegReady && engineStatus?.aria2Ready;

  return (
    <header className="app-drag h-11 shrink-0 flex items-center justify-between px-4 border-b border-white/[0.06] bg-[#09090B]/95 select-none">
      {/* Brand + subtle engine status */}
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-md bg-zinc-100 text-zinc-950 flex items-center justify-center">
            <ArrowDownToLine className="w-3.5 h-3.5 stroke-[2.5]" />
          </div>
          <span className="text-[13px] font-semibold tracking-tight text-zinc-100">Velo</span>
        </div>

        <div className="h-3.5 w-px bg-white/[0.08]" />

        {isPreparing ? (
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
            <span>
              Preparando {engineStatus.engineDownloadLabel || 'motores'}
              {engineStatus.engineDownloadProgress !== undefined
                ? ` · ${engineStatus.engineDownloadProgress}%`
                : '...'}
            </span>
          </div>
        ) : isReady ? (
          <div
            className="flex items-center gap-1.5 text-[11px] text-zinc-500"
            title={`yt-dlp ${engineStatus.ytdlpVersion ?? ''} · FFmpeg · aria2 ${engineStatus.aria2Version ?? ''}`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/90" />
            <span>Pronto</span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-amber-400/90">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
            <span>Inicializando</span>
          </div>
        )}
      </div>

      {/* Right actions & window controls */}
      <div className="app-no-drag flex items-center gap-1">
        <button
          onClick={onOpenSettings}
          title="Configurações"
          className="h-7 px-2.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors flex items-center gap-1.5 text-xs cursor-pointer"
        >
          <Settings className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Ajustes</span>
        </button>

        <div className="h-3.5 w-px bg-white/[0.08] mx-1" />

        <button
          onClick={() => window.velo.windowMinimize()}
          aria-label="Minimizar"
          className="w-8 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => window.velo.windowMaximize()}
          aria-label="Maximizar"
          className="w-8 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] transition-colors cursor-pointer"
        >
          <Square className="w-3 h-3" />
        </button>
        <button
          onClick={() => window.velo.windowClose()}
          aria-label="Fechar"
          className="w-8 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-red-500/80 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
