import fs from 'node:fs';
import path from 'node:path';
import type { AnalyzedTorrent, TorrentFileEntry } from '../../shared/types';
import { decodeTorrentBuffer, type BencodeValue } from './bencode';

const VIDEO_EXTS = new Set([
  '.mkv',
  '.mp4',
  '.avi',
  '.mov',
  '.wmv',
  '.m4v',
  '.webm',
  '.ts',
  '.m2ts',
  '.mpg',
  '.mpeg',
  '.flv',
]);

const SUBTITLE_EXTS = new Set(['.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx']);

export function isMagnetLink(input: string): boolean {
  return /^magnet:\?/i.test(input.trim());
}

export function isTorrentUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname.toLowerCase().endsWith('.torrent');
  } catch {
    return false;
  }
}

export function isTorrentInput(input: string): boolean {
  return isMagnetLink(input) || isTorrentUrl(input);
}

export function classifyTorrentFile(relativePath: string): {
  isVideo: boolean;
  isSubtitle: boolean;
  isSample: boolean;
} {
  const ext = path.extname(relativePath).toLowerCase();
  const lower = relativePath.toLowerCase();
  const isVideo = VIDEO_EXTS.has(ext);
  const isSubtitle = SUBTITLE_EXTS.has(ext);
  const isSample =
    /(^|[\\/._\-\s])sample([\\/._\-\s]|$)/i.test(lower) ||
    /trailer/i.test(path.basename(lower));
  return { isVideo, isSubtitle, isSample };
}

export function parseMagnetUri(uri: string, boostedTrackers: string[] = []): AnalyzedTorrent {
  const trimmed = uri.trim();
  if (!isMagnetLink(trimmed)) {
    throw new Error('Link Magnet inválido. Ele deve começar com "magnet:?".');
  }

  const query = trimmed.slice('magnet:?'.length);
  const params = new URLSearchParams(query);

  const xtValues = params.getAll('xt');
  let infoHash: string | undefined;
  for (const xt of xtValues) {
    const match = xt.match(/^urn:btih:([a-zA-Z0-9]{32,40})$/i);
    if (match) {
      infoHash = match[1].toLowerCase();
      break;
    }
  }

  if (!infoHash) {
    throw new Error('Link Magnet sem hash BitTorrent válido (xt=urn:btih:...).');
  }

  const displayName = params.get('dn')?.trim() || `Torrent ${infoHash.slice(0, 10)}`;
  const rawTrackers = params.getAll('tr').filter(Boolean);

  const mergedTrackers = new Set([...rawTrackers, ...boostedTrackers]);

  return {
    sourceType: 'magnet',
    uri: trimmed,
    name: displayName,
    infoHash,
    originalTrackersCount: rawTrackers.length,
    boostedTrackersCount: mergedTrackers.size,
    files: [],
  };
}

export function enrichMagnetWithTrackers(magnetUri: string, trackers: string[]): string {
  if (!isMagnetLink(magnetUri) || trackers.length === 0) return magnetUri;
  const query = magnetUri.slice('magnet:?'.length);
  const existing = new Set(
    new URLSearchParams(query)
      .getAll('tr')
      .map((t) => t.trim())
      .filter(Boolean)
  );

  const additions: string[] = [];
  for (const tr of trackers) {
    const clean = tr.trim();
    if (clean && !existing.has(clean)) {
      existing.add(clean);
      additions.push(`tr=${encodeURIComponent(clean)}`);
    }
  }

  if (additions.length === 0) return magnetUri;
  const separator = magnetUri.endsWith('&') || magnetUri.endsWith('?') ? '' : '&';
  return `${magnetUri}${separator}${additions.join('&')}`;
}

function asBufferString(val: BencodeValue | undefined): string {
  if (Buffer.isBuffer(val)) return val.toString('utf-8');
  return '';
}

export function parseTorrentFileBuffer(
  buffer: Buffer,
  filePathOrUri: string,
  sourceType: 'torrent-file' | 'torrent-url',
  boostedTrackers: string[] = []
): AnalyzedTorrent {
  const { root, infoHash } = decodeTorrentBuffer(buffer);
  const info = root['info'];
  if (!info || typeof info !== 'object' || Buffer.isBuffer(info) || Array.isArray(info)) {
    throw new Error('Metadados "info" ausentes no arquivo .torrent.');
  }

  const name =
    asBufferString(info['name.utf-8']) ||
    asBufferString(info['name']) ||
    path.basename(filePathOrUri, '.torrent') ||
    'Torrent';

  const originalTrackers = new Set<string>();
  const singleAnnounce = asBufferString(root['announce']);
  if (singleAnnounce) originalTrackers.add(singleAnnounce);

  const announceList = root['announce-list'];
  if (Array.isArray(announceList)) {
    for (const tier of announceList) {
      if (Array.isArray(tier)) {
        for (const item of tier) {
          const tr = asBufferString(item);
          if (tr) originalTrackers.add(tr);
        }
      }
    }
  }

  const files: TorrentFileEntry[] = [];
  let totalLength = 0;

  const rawFiles = info['files'];
  if (Array.isArray(rawFiles) && rawFiles.length > 0) {
    rawFiles.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Buffer.isBuffer(entry) || Array.isArray(entry)) {
        return;
      }
      const length = typeof entry['length'] === 'number' ? entry['length'] : 0;
      const pathPartsRaw = entry['path.utf-8'] ?? entry['path'];
      const parts = Array.isArray(pathPartsRaw)
        ? pathPartsRaw.map((p) => asBufferString(p)).filter(Boolean)
        : [];
      const relPath = parts.join('/') || `arquivo_${idx + 1}`;
      const fileName = parts[parts.length - 1] || relPath;
      const flags = classifyTorrentFile(relPath);

      totalLength += length;
      files.push({
        index: idx + 1,
        path: relPath,
        name: fileName,
        length,
        ...flags,
      });
    });
  } else {
    const length = typeof info['length'] === 'number' ? info['length'] : 0;
    const flags = classifyTorrentFile(name);
    totalLength = length;
    files.push({
      index: 1,
      path: name,
      name,
      length,
      ...flags,
    });
  }

  const mergedTrackers = new Set([...originalTrackers, ...boostedTrackers]);

  return {
    sourceType,
    uri: filePathOrUri,
    torrentFilePath: sourceType === 'torrent-file' ? filePathOrUri : undefined,
    name,
    infoHash,
    totalLength,
    originalTrackersCount: originalTrackers.size,
    boostedTrackersCount: mergedTrackers.size,
    files,
  };
}

export function parseTorrentFileFromDisk(
  filePath: string,
  boostedTrackers: string[] = []
): AnalyzedTorrent {
  if (!fs.existsSync(filePath)) {
    throw new Error('Arquivo .torrent não encontrado.');
  }
  const buffer = fs.readFileSync(filePath);
  return parseTorrentFileBuffer(buffer, filePath, 'torrent-file', boostedTrackers);
}

export function getRecommendedMovieFileIndices(files: TorrentFileEntry[]): number[] {
  const movieAndSubs = files.filter(
    (f) => (f.isVideo && !f.isSample) || f.isSubtitle
  );
  if (movieAndSubs.length > 0) {
    return movieAndSubs.map((f) => f.index);
  }
  return files.map((f) => f.index);
}
