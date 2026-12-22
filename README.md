# Velo — Universal Video & Torrent Downloader

Software desktop moderno, minimalista e funcional para baixar vídeos de qualquer página da internet e filmes via BitTorrent em alta velocidade.

## Stack escolhida

- **Desktop & Deep Sniffer**: Electron (Chromium + Node.js)
- **Interface**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Lucide Icons
- **Motor de Vídeos da Web**:
  1. **Camada 1 — `yt-dlp` (binário standalone)**: baixado e gerenciado automaticamente pelo app, com suporte nativo a mais de 1.000 sites, playlists, legendas e qualidade até 4K.
  2. **Camada 2 — Deep Sniffer (Chromium embutido)**: intercepta streams ocultos (`.m3u8` HLS, `.mpd` DASH, `.mp4`/`.webm`) junto com os headers de origem em páginas com players customizados.
- **Motor Torrent de Alta Velocidade (`aria2c` em C++ nativo)**:
  - Baixado e gerenciado automaticamente em segundo plano via JSON-RPC local.
  - Suporte a **Magnet Links (`magnet:?`)**, arquivos **`.torrent`** (botão ou Drag & Drop na janela) e URLs `.torrent`.
  - Pré-configurado de fábrica para **velocidade máxima e descoberta agressiva de seeds/peers**:
    - **DHT (IPv4 + IPv6)** + **PEX (Peer Exchange)** + **LPD (Local Peer Discovery)** ativados com tabela DHT persistente.
    - **Injeção automática dos melhores trackers públicos** (sincronizados com `ngosang/trackerslist` + lista embutida de alta disponibilidade).
    - **200 peers por torrent** + solicitação agressiva de peers (`bt-request-peer-speed-limit=20M`).
    - **Priorização do início/fim do filme** (`head=32M, tail=32M`), cache em RAM (`64M`), alocação instantânea (`trunc`) e controle inteligente de upload (`512 KB/s` padrão) para não estrangular o download.
    - Filtro inteligente **Filme + Legendas** para selecionar automaticamente o vídeo principal e legendas ignorando `Sample` e arquivos extras.
- **Processamento de Mídia**: `ffmpeg-static` embutido para mesclagem automática em MP4 e extração de áudio MP3/M4A.

- **Segurança & Privacidade**:
  - **Isolamento Electron**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP restritivo, bloqueio de popups/navegação externa, instância única (`requestSingleInstanceLock`) e negação padrão de permissões de navegador.
  - **Proteção SSRF e Argument Injection**: validação estrita de URLs externas (bloqueio de `localhost`, loopback e redes privadas), allowlists para flags do `yt-dlp` e links externos, sanitização CRLF de headers e `--` antes de URLs.
  - **Proteção contra executáveis em Torrents**: `openFile` verifica escopo de pasta permitida e nunca executa binários/scripts (`.exe`, `.bat`, `.ps1`, `.vbs`, etc.), abrindo apenas o diretório no Explorer.
  - **Integridade e Segredos**: verificação SHA-256 do `yt-dlp` contra `SHA2-256SUMS` oficial, extração de binários sem interpolação de shell e `rpc-secret` do `aria2c` mantido em arquivo restrito (`0600`) fora dos argumentos de processo.

## Créditos

Desenvolvido por **Cássio Arapiun** ([@Cassio-Arapiun](https://github.com/Cassio-Arapiun)) com apoio dos projetos open source **Electron**, **React**, **Vite**, **Tailwind CSS**, **yt-dlp**, **aria2**, **FFmpeg**, **Lucide Icons** e **ngosang/trackerslist**.

## Como executar

```bash
# Instalar dependências
npm install

# Executar em modo de desenvolvimento
npm run dev

# Build de produção e execução
npm run build
npm start

# Gerar instalador Windows (.exe)
npm run dist

# Rodar testes automatizados
npm test
```
