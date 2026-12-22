import net from 'node:net';
import path from 'node:path';
import type { CookiesBrowser } from '../../shared/types';
import { normalizeUrl } from './utils';

const ALLOWED_COOKIES_BROWSERS = new Set<CookiesBrowser>([
  'none',
  'chrome',
  'edge',
  'firefox',
  'brave',
]);

const ALLOWED_AUDIO_FORMATS = new Set(['mp3', 'm4a']);

const SAFE_HEADER_NAMES = new Set([
  'referer',
  'origin',
  'user-agent',
  'cookie',
  'authorization',
  'accept',
  'accept-language',
]);

const DANGEROUS_EXECUTABLE_EXTS = new Set([
  '.exe',
  '.msi',
  '.msp',
  '.bat',
  '.cmd',
  '.com',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.ps1',
  '.psm1',
  '.psd1',
  '.reg',
  '.hta',
  '.lnk',
  '.cpl',
  '.dll',
  '.jar',
  '.app',
  '.dmg',
  '.sh',
  '.bash',
  '.zsh',
  '.inf',
  '.scf',
]);

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').toLowerCase();

  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (cleaned === '::1' || cleaned === '::') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // unique local
    if (cleaned.startsWith('fe80:')) return true; // link-local
    if (cleaned.startsWith('::ffff:')) {
      const mapped = cleaned.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateOrLoopbackIp(mapped);
    }
    return false;
  }

  return false;
}

export function isBlockedLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIP(host) !== 0) {
    return isPrivateOrLoopbackIp(host);
  }
  return false;
}

export function validateSafeExternalUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl.length > 4096) {
    throw new Error('URL inválida ou longa demais.');
  }
  const normalized = normalizeUrl(rawUrl);
  const parsed = new URL(normalized);

  if (parsed.username || parsed.password) {
    throw new Error('URLs com credenciais embutidas não são permitidas por segurança.');
  }

  if (isBlockedLocalOrPrivateHost(parsed.hostname)) {
    throw new Error('Endereços locais ou de rede privada não são permitidos por segurança.');
  }

  return normalized;
}

export function isDangerousExecutable(filePath: string): boolean {
  const ext = path.extname(filePath.trim()).toLowerCase();
  return DANGEROUS_EXECUTABLE_EXTS.has(ext);
}

export function isPathWithinDirectories(targetPath: string, allowedDirs: string[]): boolean {
  if (!targetPath || targetPath.includes('\0')) return false;
  const resolvedTarget = path.resolve(targetPath);
  const normalizedTarget =
    process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;

  return allowedDirs.some((dir) => {
    if (!dir) return false;
    const resolvedDir = path.resolve(dir);
    const normalizedDir = process.platform === 'win32' ? resolvedDir.toLowerCase() : resolvedDir;
    const prefix = normalizedDir.endsWith(path.sep) ? normalizedDir : `${normalizedDir}${path.sep}`;
    return normalizedTarget === normalizedDir || normalizedTarget.startsWith(prefix);
  });
}

export function sanitizeHeaders(
  headers?: Record<string, string>
): Record<string, string> {
  const clean: Record<string, string> = {};
  if (!headers || typeof headers !== 'object') return clean;

  for (const [key, value] of Object.entries(headers)) {
    if (typeof key !== 'string' || typeof value !== 'string') continue;
    if (!SAFE_HEADER_NAMES.has(key.toLowerCase())) continue;
    // Strip CR/LF and control characters to prevent header injection
    const sanitizedValue = value.replace(/[\r\n\x00-\x1F\x7F]/g, '').trim().slice(0, 2048);
    if (sanitizedValue) {
      clean[key] = sanitizedValue;
    }
  }
  return clean;
}

export function validateCookiesBrowser(browser: unknown): CookiesBrowser {
  if (typeof browser === 'string' && ALLOWED_COOKIES_BROWSERS.has(browser as CookiesBrowser)) {
    return browser as CookiesBrowser;
  }
  return 'none';
}

export function validateAudioFormat(fmt: unknown): 'mp3' | 'm4a' {
  if (typeof fmt === 'string' && ALLOWED_AUDIO_FORMATS.has(fmt)) {
    return fmt as 'mp3' | 'm4a';
  }
  return 'mp3';
}

export function validateFormatSpec(spec: unknown): string {
  const fallback = 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best';
  if (typeof spec !== 'string') return fallback;
  const trimmed = spec.trim();
  if (!trimmed || trimmed.length > 200) return fallback;
  // Only allow safe yt-dlp format selector characters (no whitespace or shell metacharacters)
  if (!/^[a-zA-Z0-9_+\-/[\]=<>.,*!]+$/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

const TRUSTED_EXTERNAL_LINK_HOSTS = new Set([
  'github.com',
  'www.electronjs.org',
  'electronjs.org',
  'react.dev',
  'ffmpeg.org',
  'aria2.github.io',
  'lucide.dev',
  'tailwindcss.com',
  'vite.dev',
]);

export function validateTrustedExternalLink(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || rawUrl.length > 512) {
    throw new Error('Link externo inválido.');
  }
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Apenas links HTTPS são permitidos.');
  }
  if (!TRUSTED_EXTERNAL_LINK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Domínio externo não autorizado: ${parsed.hostname}`);
  }
  return parsed.toString();
}
