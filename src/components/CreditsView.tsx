import { useEffect, useState } from 'react';
import {
  Code2,
  ExternalLink,
  Heart,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import type { EngineStatus } from '@shared/types';

interface CreditsViewProps {
  engineStatus: EngineStatus | null;
}

interface CreditProject {
  name: string;
  role: string;
  description: string;
  url: string;
}

const OPEN_SOURCE_CREDITS: CreditProject[] = [
  {
    name: 'yt-dlp',
    role: 'Extração Web',
    description: 'Extrator open-source com suporte nativo a mais de 1.000 sites de vídeo e áudio.',
    url: 'https://github.com/yt-dlp/yt-dlp',
  },
  {
    name: 'aria2',
    role: 'Motor Torrent',
    description: 'Downloader multi-protocolo em C++ com suporte a BitTorrent, DHT, PEX e LPD.',
    url: 'https://aria2.github.io/',
  },
  {
    name: 'FFmpeg',
    role: 'Processamento de Mídia',
    description: 'Mesclagem de streams 4K/Full HD, conversão de áudio MP3/M4A e geração de miniaturas.',
    url: 'https://ffmpeg.org/',
  },
  {
    name: 'Electron',
    role: 'Shell Desktop',
    description: 'Runtime desktop seguro com isolamento sandbox e captura interativa em Chromium.',
    url: 'https://www.electronjs.org/',
  },
  {
    name: 'React + Vite + Tailwind',
    role: 'Interface',
    description: 'Base moderna, rápida e responsiva para uma experiência minimalista.',
    url: 'https://react.dev/',
  },
  {
    name: 'Lucide Icons',
    role: 'Iconografia',
    description: 'Biblioteca de ícones vetoriais limpos e consistentes.',
    url: 'https://lucide.dev/',
  },
  {
    name: 'ngosang/trackerslist',
    role: 'Trackers Públicos',
    description: 'Lista pública comunitária de trackers BitTorrent de alta disponibilidade.',
    url: 'https://github.com/ngosang/trackerslist',
  },
];

export function CreditsView({ engineStatus }: CreditsViewProps) {
  const [appVersion, setAppVersion] = useState('1.0.0');

  useEffect(() => {
    window.velo
      .getAppVersion()
      .then((v) => {
        if (v) setAppVersion(v);
      })
      .catch(() => {});
  }, []);

  const openLink = (url: string) => {
    window.velo.openExternalLink(url).catch(() => {});
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Brand & Author Hero */}
      <section className="rounded-2xl bg-gradient-to-br from-[#14151D] via-[#111114] to-[#0E1312] border border-white/[0.08] p-5 sm:p-6 shadow-xl shadow-black/40">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 justify-between">
          <div className="flex items-center gap-4">
            <img
              src="./icon.svg"
              alt="Velo"
              className="w-14 h-14 rounded-2xl shadow-lg shadow-indigo-500/10 shrink-0"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-zinc-100">Velo</h1>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.07] border border-white/[0.08] text-[10px] font-medium text-zinc-300 tabular-nums">
                  v{appVersion}
                </span>
              </div>
              <p className="mt-1 text-xs text-zinc-400 leading-relaxed max-w-md">
                Software desktop moderno, minimalista e funcional para baixar vídeos da web e
                filmes via BitTorrent com pré-visualização e metadados integrados.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openLink('https://github.com/Cassio-Arapiun/velo-downloader')}
            className="h-9 px-3.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold transition-colors flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <span>Repositório GitHub</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Author credit bar */}
        <div className="mt-5 pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
              <User className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <p className="text-xs font-semibold text-zinc-100">Cássio Arapiun</p>
              <p className="text-[11px] text-zinc-400">
                Idealização, desenvolvimento e manutenção · @Cassio-Arapiun
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openLink('https://github.com/Cassio-Arapiun')}
            className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[11px] font-medium text-zinc-300 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Heart className="w-3 h-3 text-emerald-400" />
            <span>Perfil do Autor</span>
          </button>
        </div>
      </section>

      {/* Open Source Credits Grid */}
      <section>
        <div className="flex items-center gap-2 mb-3">
          <Code2 className="w-4 h-4 text-zinc-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Créditos &amp; Tecnologias Open Source
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {OPEN_SOURCE_CREDITS.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => openLink(item.url)}
              className="group p-3.5 rounded-xl bg-[#111114] border border-white/[0.06] hover:border-white/[0.15] text-left transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-zinc-100">{item.name}</span>
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-zinc-400">
                    {item.role}
                  </span>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-zinc-600 group-hover:text-zinc-300 transition-colors shrink-0" />
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
                {item.description}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* Security & Runtime Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.06] space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Segurança &amp; Privacidade</span>
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            100% local e sem telemetria. Executa com isolamento sandbox, proteção SSRF, validação
            SHA-256 de binários, proteção contra execução de arquivos perigosos e respeito a DRM e
            direitos autorais.
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#111114] border border-white/[0.06] space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Sparkles className="w-4 h-4 text-indigo-400" />
            <span>Motores em Execução</span>
          </div>
          <ul className="text-[11px] text-zinc-400 space-y-1 tabular-nums">
            <li>
              yt-dlp:{' '}
              <span className="text-zinc-200">{engineStatus?.ytdlpVersion ?? 'Inicializando'}</span>
            </li>
            <li>
              aria2 (Torrent):{' '}
              <span className="text-zinc-200">{engineStatus?.aria2Version ?? 'Inicializando'}</span>
            </li>
            <li>
              FFmpeg:{' '}
              <span className="text-zinc-200">
                {engineStatus?.ffmpegReady ? 'Embutido e pronto' : 'Indisponível'}
              </span>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
