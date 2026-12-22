import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AnalyzedMedia, AppSettings } from '../../shared/types';
import { BinaryManager } from './binaryManager';
import { parseYtDlpInfo, type RawYtDlpInfo } from './formatParser';
import { sanitizeHeaders, validateCookiesBrowser, validateSafeExternalUrl } from './security';

const execFileAsync = promisify(execFile);

export class YtDlpService {
  constructor(private readonly binaryManager: BinaryManager) {}

  async analyze(
    rawUrl: string,
    settings: AppSettings,
    extraHeaders?: Record<string, string>
  ): Promise<AnalyzedMedia> {
    const url = validateSafeExternalUrl(rawUrl);

    if (!this.binaryManager.isYtDlpInstalled()) {
      throw new Error('O motor yt-dlp ainda está sendo preparado. Aguarde um instante.');
    }

    const args = [
      '--dump-single-json',
      '--no-warnings',
      '--no-playlist',
      '--socket-timeout',
      '20',
    ];

    const browser = validateCookiesBrowser(settings.cookiesBrowser);
    if (browser !== 'none') {
      args.push('--cookies-from-browser', browser);
    }

    const cleanHeaders = sanitizeHeaders(extraHeaders);
    for (const [key, value] of Object.entries(cleanHeaders)) {
      args.push('--add-header', `${key}: ${value}`);
    }

    args.push('--', url);

    try {
      const { stdout } = await execFileAsync(this.binaryManager.getYtDlpPath(), args, {
        maxBuffer: 25 * 1024 * 1024,
        timeout: 45_000,
        windowsHide: true,
      });

      const jsonLine = stdout
        .trim()
        .split(/\r?\n/)
        .reverse()
        .find((line) => line.trim().startsWith('{'));

      if (!jsonLine) {
        throw new Error('Nenhuma mídia reconhecida diretamente nesta página.');
      }

      const info = JSON.parse(jsonLine) as RawYtDlpInfo;
      return parseYtDlpInfo(info, url);
    } catch (err) {
      const stderr =
        err && typeof err === 'object' && 'stderr' in err
          ? String((err as { stderr?: unknown }).stderr ?? '')
          : '';
      const message = err instanceof Error ? err.message : String(err);
      const combined = `${stderr}\n${message}`;

      if (/Unsupported URL/i.test(combined)) {
        throw new Error('UNSUPPORTED_URL');
      }
      if (/Private video|Sign in|login/i.test(combined)) {
        throw new Error(
          'Este vídeo exige login. Você pode ativar os cookies do navegador nas Configurações.'
        );
      }

      throw new Error(
        stderr.split(/\r?\n/).find((l) => l.includes('ERROR:'))?.replace(/^ERROR:\s*/, '') ||
          'Não foi possível extrair o vídeo diretamente desta página.'
      );
    }
  }
}
