import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { EngineStatus } from '../../shared/types';

const execFileAsync = promisify(execFile);

const YTDLP_RELEASE_URL =
  process.platform === 'win32'
    ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
    : process.platform === 'darwin'
      ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
      : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

const YTDLP_CHECKSUMS_URL =
  'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS';

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

function assertTrustedHttpsUrl(rawUrl: string): void {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Origem de download não confiável: ${parsed.hostname}`);
  }
}

async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

const ARIA2_WIN64_FALLBACK_URL =
  'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';

function findFileRecursive(dir: string, targetName: string): string | null {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    } else if (entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
  }
  return null;
}

export class BinaryManager {
  private readonly binDir: string;
  private readonly ytdlpBinaryName: string;
  private readonly aria2BinaryName: string;
  private downloading = false;
  private downloadLabel?: string;
  private downloadProgress = 0;

  constructor(baseDataDir: string) {
    this.binDir = path.join(baseDataDir, 'bin');
    this.ytdlpBinaryName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    this.aria2BinaryName = process.platform === 'win32' ? 'aria2c.exe' : 'aria2c';
  }

  getYtDlpPath(): string {
    return path.join(this.binDir, this.ytdlpBinaryName);
  }

  getAria2Path(): string {
    return path.join(this.binDir, this.aria2BinaryName);
  }

  getFfmpegPath(): string | null {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rawPath: string | null = require('ffmpeg-static');
      if (!rawPath) return null;
      const unpacked = rawPath.includes('app.asar')
        ? rawPath.replace('app.asar', 'app.asar.unpacked')
        : rawPath;
      if (fs.existsSync(unpacked)) return unpacked;
      if (fs.existsSync(rawPath)) return rawPath;
      return null;
    } catch {
      return null;
    }
  }

  isYtDlpInstalled(): boolean {
    return fs.existsSync(this.getYtDlpPath());
  }

  isAria2Installed(): boolean {
    return fs.existsSync(this.getAria2Path());
  }

  async getYtDlpVersion(): Promise<string | undefined> {
    if (!this.isYtDlpInstalled()) return undefined;
    try {
      const { stdout } = await execFileAsync(this.getYtDlpPath(), ['--version'], {
        timeout: 10_000,
        windowsHide: true,
      });
      return stdout.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  async getAria2Version(): Promise<string | undefined> {
    if (!this.isAria2Installed()) return undefined;
    try {
      const { stdout } = await execFileAsync(this.getAria2Path(), ['--version'], {
        timeout: 10_000,
        windowsHide: true,
      });
      const firstLine = stdout.split(/\r?\n/)[0] ?? '';
      const match = firstLine.match(/aria2\s+version\s+([\d.]+)/i);
      return match ? match[1] : firstLine.trim() || undefined;
    } catch {
      return undefined;
    }
  }

  async getStatus(error?: string): Promise<EngineStatus> {
    const ffmpegPath = this.getFfmpegPath();
    const ytdlpInstalled = this.isYtDlpInstalled();
    const aria2Installed = this.isAria2Installed();

    const [ytdlpVersion, aria2Version] = await Promise.all([
      ytdlpInstalled ? this.getYtDlpVersion() : Promise.resolve(undefined),
      aria2Installed ? this.getAria2Version() : Promise.resolve(undefined),
    ]);

    return {
      ytdlpReady: Boolean(ytdlpInstalled && ytdlpVersion),
      ytdlpVersion,
      ytdlpPath: ytdlpInstalled ? this.getYtDlpPath() : undefined,
      ffmpegReady: Boolean(ffmpegPath),
      ffmpegPath: ffmpegPath ?? undefined,
      aria2Ready: Boolean(aria2Installed && aria2Version),
      aria2Version,
      aria2Path: aria2Installed ? this.getAria2Path() : undefined,
      downloadingEngine: this.downloading,
      engineDownloadLabel: this.downloading ? this.downloadLabel : undefined,
      engineDownloadProgress: this.downloading ? this.downloadProgress : undefined,
      error,
    };
  }

  private async downloadFileTo(
    url: string,
    destPath: string,
    label: string,
    onStatus?: (status: EngineStatus) => void
  ): Promise<void> {
    assertTrustedHttpsUrl(url);
    this.downloading = true;
    this.downloadLabel = label;
    this.downloadProgress = 0;

    const emit = async () => {
      if (onStatus) onStatus(await this.getStatus());
    };

    await emit();

    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': 'Velo-Video-Downloader/1.0' },
    });

    if (!response.ok || !response.body) {
      throw new Error(`Falha ao baixar ${label} (HTTP ${response.status}).`);
    }

    assertTrustedHttpsUrl(response.url || url);

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const contentLength = Number(response.headers.get('content-length') ?? 0);
    const tmpPath = `${destPath}.tmp`;
    const writeStream = fs.createWriteStream(tmpPath);
    const reader = response.body.getReader();

    let received = 0;
    let lastEmit = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          writeStream.write(Buffer.from(value));
          received += value.byteLength;
          if (contentLength > 0) {
            this.downloadProgress = Math.min(99, Math.round((received / contentLength) * 100));
          }
          const now = Date.now();
          if (now - lastEmit > 250) {
            lastEmit = now;
            await emit();
          }
        }
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        writeStream.end(() => resolve());
        writeStream.on('error', reject);
      });
    }

    if (fs.existsSync(destPath)) {
      fs.unlinkSync(destPath);
    }
    fs.renameSync(tmpPath, destPath);
  }

  async ensureYtDlp(
    onStatus?: (status: EngineStatus) => void,
    forceRedownload = false
  ): Promise<EngineStatus> {
    if (!forceRedownload && this.isYtDlpInstalled()) {
      const status = await this.getStatus();
      if (status.ytdlpReady) {
        onStatus?.(status);
        return status;
      }
    }

    try {
      const targetPath = this.getYtDlpPath();
      const stagePath = `${targetPath}.stage`;
      await this.downloadFileTo(YTDLP_RELEASE_URL, stagePath, 'yt-dlp', onStatus);

      // Verify official SHA-256 checksum when available
      try {
        const sumRes = await fetch(YTDLP_CHECKSUMS_URL, {
          redirect: 'follow',
          headers: { 'User-Agent': 'Velo-Video-Downloader/1.0' },
          signal: AbortSignal.timeout(10_000),
        });
        if (sumRes.ok) {
          const text = await sumRes.text();
          const expectedAsset = path.basename(new URL(YTDLP_RELEASE_URL).pathname);
          const line = text
            .split(/\r?\n/)
            .find((l) => l.trim().endsWith(` ${expectedAsset}`) || l.trim().endsWith(`*${expectedAsset}`));
          if (line) {
            const expectedHash = line.trim().split(/\s+/)[0].toLowerCase();
            if (/^[a-f0-9]{64}$/.test(expectedHash)) {
              const actualHash = await sha256File(stagePath);
              if (actualHash !== expectedHash) {
                fs.unlinkSync(stagePath);
                throw new Error('Verificação SHA-256 do yt-dlp falhou. Download abortado.');
              }
            }
          }
        }
      } catch (verifyErr) {
        if (verifyErr instanceof Error && verifyErr.message.includes('SHA-256')) {
          throw verifyErr;
        }
      }

      if (process.platform !== 'win32') {
        fs.chmodSync(stagePath, 0o755);
      }
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
      fs.renameSync(stagePath, targetPath);

      this.downloading = false;
      this.downloadLabel = undefined;
      this.downloadProgress = 100;
      const finalStatus = await this.getStatus();
      onStatus?.(finalStatus);
      return finalStatus;
    } catch (err) {
      this.downloading = false;
      this.downloadLabel = undefined;
      const message = err instanceof Error ? err.message : 'Erro ao instalar motor yt-dlp.';
      const status = await this.getStatus(message);
      onStatus?.(status);
      return status;
    }
  }

  async ensureAria2(
    onStatus?: (status: EngineStatus) => void,
    forceRedownload = false
  ): Promise<EngineStatus> {
    if (!forceRedownload && this.isAria2Installed()) {
      const status = await this.getStatus();
      if (status.aria2Ready) {
        onStatus?.(status);
        return status;
      }
    }

    if (process.platform !== 'win32') {
      // On macOS/Linux expect system aria2c if not bundled
      return this.getStatus();
    }

    const zipPath = path.join(this.binDir, 'aria2-win64.zip');
    const extractDir = path.join(this.binDir, 'aria2-extract-tmp');

    try {
      let downloadUrl = ARIA2_WIN64_FALLBACK_URL;
      try {
        const apiRes = await fetch('https://api.github.com/repos/aria2/aria2/releases/latest', {
          headers: { 'User-Agent': 'Velo-Video-Downloader/1.0' },
          signal: AbortSignal.timeout(8_000),
        });
        if (apiRes.ok) {
          const release = (await apiRes.json()) as {
            assets?: Array<{ name?: string; browser_download_url?: string }>;
          };
          const winAsset = release.assets?.find(
            (a) => a.name && /win-64bit.*\.zip$/i.test(a.name) && a.browser_download_url
          );
          if (winAsset?.browser_download_url) {
            downloadUrl = winAsset.browser_download_url;
          }
        }
      } catch {
        // Use reliable pinned fallback URL
      }

      await this.downloadFileTo(downloadUrl, zipPath, 'motor Torrent (aria2)', onStatus);

      if (fs.existsSync(extractDir)) {
        fs.rmSync(extractDir, { recursive: true, force: true });
      }

      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ProgressPreference='SilentlyContinue'; Expand-Archive -LiteralPath $env:VELO_ZIP_PATH -DestinationPath $env:VELO_EXTRACT_DIR -Force",
        ],
        {
          windowsHide: true,
          timeout: 60_000,
          env: {
            ...process.env,
            VELO_ZIP_PATH: zipPath,
            VELO_EXTRACT_DIR: extractDir,
          },
        }
      );

      const extractedExe = findFileRecursive(extractDir, 'aria2c.exe');
      if (!extractedExe) {
        throw new Error('aria2c.exe não encontrado no pacote baixado.');
      }

      const targetPath = this.getAria2Path();
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
      fs.copyFileSync(extractedExe, targetPath);

      this.downloading = false;
      this.downloadLabel = undefined;
      this.downloadProgress = 100;

      const finalStatus = await this.getStatus();
      onStatus?.(finalStatus);
      return finalStatus;
    } catch (err) {
      this.downloading = false;
      this.downloadLabel = undefined;
      const message = err instanceof Error ? err.message : 'Erro ao instalar motor Torrent (aria2).';
      const status = await this.getStatus(message);
      onStatus?.(status);
      return status;
    } finally {
      try {
        if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
        if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup
      }
    }
  }

  async ensureAllEngines(onStatus?: (status: EngineStatus) => void): Promise<EngineStatus> {
    await this.ensureYtDlp(onStatus, false);
    return this.ensureAria2(onStatus, false);
  }

  async updateAllEngines(onStatus?: (status: EngineStatus) => void): Promise<EngineStatus> {
    await this.ensureYtDlp(onStatus, true);
    return this.ensureAria2(onStatus, true);
  }
}
