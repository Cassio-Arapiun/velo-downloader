import { spawn, execFile, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DownloadRequest, DownloadTask } from '../../shared/types';
import { BinaryManager } from './binaryManager';
import { mergeProbedMetadata, probeAndGenerateThumbnail } from './mediaProbe';
import { parseYtDlpLine } from './progressParser';
import {
  sanitizeHeaders,
  validateAudioFormat,
  validateCookiesBrowser,
  validateFormatSpec,
  validateSafeExternalUrl,
} from './security';
import { AppStore } from './store';
import { sanitizeFilename } from './utils';

function killProcessTree(proc: ChildProcess): void {
  if (!proc.pid) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {
      // Ignore if already terminated
    });
  } else {
    try {
      proc.kill('SIGTERM');
    } catch {
      // Ignore
    }
  }
}

export class DownloadManager {
  private tasks: DownloadTask[] = [];
  private activeProcesses = new Map<string, ChildProcess>();
  private lastEmit = 0;

  private readonly thumbnailsDir: string;

  constructor(
    private readonly binaryManager: BinaryManager,
    private readonly store: AppStore,
    userDataDir: string,
    private readonly onUpdate: () => void
  ) {
    this.thumbnailsDir = path.join(userDataDir, 'thumbnails');
    this.tasks = this.store.getDownloads().filter((t) => (t.kind ?? 'video') === 'video');
  }

  hasTask(taskId: string): boolean {
    return this.tasks.some((t) => t.id === taskId);
  }

  getTasks(): DownloadTask[] {
    return this.tasks.map((t) => ({ ...t }));
  }

  private emit(force = false): void {
    const now = Date.now();
    if (!force && now - this.lastEmit < 120) return;
    this.lastEmit = now;
    this.onUpdate();
  }

  enqueue(req: DownloadRequest): DownloadTask {
    const safeUrl = validateSafeExternalUrl(req.url);
    const safePageUrl = req.pageUrl ? validateSafeExternalUrl(req.pageUrl) : safeUrl;
    const settings = this.store.getSettings();
    const outputDir = path.resolve(req.outputDir?.trim() || settings.downloadDir);

    const task: DownloadTask = {
      id: crypto.randomUUID(),
      kind: 'video',
      url: safeUrl,
      pageUrl: safePageUrl,
      title: (req.title || 'Vídeo').slice(0, 200),
      domain: (req.domain || 'web').slice(0, 120),
      thumbnail: req.thumbnail,
      formatLabel: (req.formatLabel || 'MP4').slice(0, 60),
      formatSpec: validateFormatSpec(req.formatSpec),
      mode: req.mode === 'audio' ? 'audio' : 'video',
      audioFormat: req.mode === 'audio' ? validateAudioFormat(req.audioFormat) : undefined,
      outputDir,
      status: 'queued',
      progress: 0,
      createdAt: Date.now(),
      headers: sanitizeHeaders(req.headers),
      subtitles: Boolean(req.subtitles),
      playlist: Boolean(req.playlist),
      metadata: req.metadata,
    };

    this.tasks.unshift(task);
    this.emit(true);
    this.processQueue();
    return { ...task };
  }

  cancel(taskId: string): void {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return;

    const proc = this.activeProcesses.get(taskId);
    if (proc) {
      this.activeProcesses.delete(taskId);
      killProcessTree(proc);
    }

    if (task.status !== 'completed') {
      task.status = 'cancelled';
      task.speed = undefined;
      task.eta = undefined;
      task.error = undefined;
      this.emit(true);
      this.processQueue();
    }
  }

  retry(taskId: string): DownloadTask | null {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) return null;

    task.status = 'queued';
    task.progress = 0;
    task.speed = undefined;
    task.eta = undefined;
    task.error = undefined;
    task.completedAt = undefined;
    this.emit(true);
    this.processQueue();
    return { ...task };
  }

  remove(taskId: string): void {
    this.cancel(taskId);
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
    this.emit(true);
  }

  clearCompleted(): void {
    this.tasks = this.tasks.filter(
      (t) => t.status !== 'completed' && t.status !== 'cancelled' && t.status !== 'error'
    );
    this.emit(true);
  }

  shutdown(): void {
    for (const proc of this.activeProcesses.values()) {
      killProcessTree(proc);
    }
    this.activeProcesses.clear();
  }

  private processQueue(): void {
    const { maxConcurrent } = this.store.getSettings();
    while (this.activeProcesses.size < maxConcurrent) {
      const next = this.tasks.find((t) => t.status === 'queued');
      if (!next) break;
      this.startTask(next);
    }
  }

  private startTask(task: DownloadTask): void {
    const settings = this.store.getSettings();
    const ytdlpPath = this.binaryManager.getYtDlpPath();
    const ffmpegPath = this.binaryManager.getFfmpegPath();

    if (!this.binaryManager.isYtDlpInstalled()) {
      task.status = 'error';
      task.error = 'Motor yt-dlp não encontrado.';
      this.emit(true);
      return;
    }

    try {
      fs.mkdirSync(task.outputDir, { recursive: true });
    } catch {
      task.status = 'error';
      task.error = `Não foi possível acessar a pasta: ${task.outputDir}`;
      this.emit(true);
      return;
    }

    const safeTitle = sanitizeFilename(task.title);
    const expectedExt = task.mode === 'audio' ? task.audioFormat || 'mp3' : 'mp4';
    let uniqueBase = safeTitle;
    if (!task.playlist) {
      let counter = 2;
      while (fs.existsSync(path.join(task.outputDir, `${uniqueBase}.${expectedExt}`))) {
        uniqueBase = `${safeTitle} (${counter})`;
        counter++;
      }
    }
    const outputTemplate = task.playlist
      ? path.join(task.outputDir, '%(playlist_index)02d - %(title).120s.%(ext)s')
      : path.join(task.outputDir, `${uniqueBase}.%(ext)s`);

    const args: string[] = [
      '--newline',
      '--no-warnings',
      '--windows-filenames',
      '--continue',
      '--retries',
      '5',
      '--fragment-retries',
      '5',
      '--progress-template',
      'download:VELO_PROG|%(progress.status)s|%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
      '--progress-template',
      'postprocess:VELO_POST|%(progress.status)s',
      '--print',
      'after_move:VELO_FINAL|%(filepath)s',
      '-o',
      outputTemplate,
    ];

    if (ffmpegPath) {
      args.push('--ffmpeg-location', path.dirname(ffmpegPath));
    }

    if (!task.playlist) {
      args.push('--no-playlist');
    }

    if (task.mode === 'audio') {
      const audioFmt = validateAudioFormat(task.audioFormat);
      args.push('-f', validateFormatSpec(task.formatSpec || 'bestaudio/best'), '-x', '--audio-format', audioFmt);
      if (audioFmt === 'mp3') {
        args.push('--audio-quality', '0');
      }
    } else {
      args.push(
        '-f',
        validateFormatSpec(task.formatSpec),
        '--merge-output-format',
        'mp4'
      );
    }

    if (task.subtitles) {
      args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'pt.*,en.*', '--embed-subs');
    }

    if (settings.embedMetadata) {
      args.push('--add-metadata');
    }

    const browser = validateCookiesBrowser(settings.cookiesBrowser);
    if (browser !== 'none') {
      args.push('--cookies-from-browser', browser);
    }

    const cleanHeaders = sanitizeHeaders(task.headers);
    for (const [key, value] of Object.entries(cleanHeaders)) {
      args.push('--add-header', `${key}: ${value}`);
    }

    args.push('--', task.url);

    task.status = 'starting';
    task.progress = 0;
    task.error = undefined;
    this.emit(true);

    const proc = spawn(ytdlpPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.activeProcesses.set(task.id, proc);

    let stderrBuffer = '';
    let stdoutRemainder = '';

    const handleLine = (rawLine: string) => {
      const parsed = parseYtDlpLine(rawLine);
      if (!parsed) return;

      if (parsed.type === 'final_path' && parsed.filePath) {
        task.outputPath = parsed.filePath;
        if (parsed.status) task.status = parsed.status;
        this.emit(true);
        return;
      }

      if (parsed.type === 'postprocess') {
        task.status = 'merging';
        task.progress = 99;
        task.speed = undefined;
        task.eta = undefined;
        this.emit(true);
        return;
      }

      if (parsed.type === 'progress') {
        if (parsed.status) task.status = parsed.status;
        if (parsed.percent !== undefined) task.progress = parsed.percent;
        if (parsed.downloadedBytes !== undefined) task.downloadedBytes = parsed.downloadedBytes;
        if (parsed.totalBytes !== undefined) task.totalBytes = parsed.totalBytes;
        task.speed = parsed.speed;
        task.eta = parsed.eta;
        this.emit(false);
      }
    };

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutRemainder += chunk.toString('utf-8');
      const lines = stdoutRemainder.split(/\r?\n/);
      stdoutRemainder = lines.pop() ?? '';
      for (const line of lines) {
        handleLine(line);
      }
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      stderrBuffer = (stderrBuffer + text).slice(-4000);
      for (const line of text.split(/\r?\n/)) {
        handleLine(line);
      }
    });

    proc.on('error', (err) => {
      this.activeProcesses.delete(task.id);
      if (task.status !== 'cancelled') {
        task.status = 'error';
        task.error = err.message;
        task.speed = undefined;
        task.eta = undefined;
      }
      this.emit(true);
      this.processQueue();
    });

    proc.on('close', (code) => {
      if (stdoutRemainder) {
        handleLine(stdoutRemainder);
      }
      this.activeProcesses.delete(task.id);

      if (task.status === 'cancelled') {
        this.emit(true);
        this.processQueue();
        return;
      }

      if (code === 0) {
        task.status = 'completed';
        task.progress = 100;
        task.speed = undefined;
        task.eta = undefined;
        task.completedAt = Date.now();
        if (!task.outputPath) {
          const guessed = path.join(task.outputDir, `${uniqueBase}.${expectedExt}`);
          if (fs.existsSync(guessed)) {
            task.outputPath = guessed;
          }
        }
        if (task.outputPath) {
          const filePath = task.outputPath;
          const needThumb = !task.thumbnail && !task.localThumbnailPath;
          probeAndGenerateThumbnail(
            filePath,
            task.id,
            this.thumbnailsDir,
            this.binaryManager,
            needThumb
          )
            .then((probed) => {
              task.metadata = mergeProbedMetadata(task.metadata, probed);
              if (probed.thumbnailPath) {
                task.localThumbnailPath = probed.thumbnailPath;
              }
              this.emit(true);
            })
            .catch(() => {
              // Best-effort probe
            });
        }
      } else {
        task.status = 'error';
        task.speed = undefined;
        task.eta = undefined;
        const errLine = stderrBuffer
          .split(/\r?\n/)
          .reverse()
          .find((l) => l.includes('ERROR:'));
        task.error = errLine
          ? errLine.replace(/^.*ERROR:\s*/, '').trim()
          : `Download interrompido (código ${code ?? 'desconhecido'}).`;
      }

      this.emit(true);
      this.processQueue();
    });
  }
}
