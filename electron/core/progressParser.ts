import { formatDuration, formatSpeed } from './utils';

export interface ParsedProgressEvent {
  type: 'progress' | 'postprocess' | 'final_path';
  status?: 'downloading' | 'merging';
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speed?: string;
  eta?: string;
  filePath?: string;
}

function toNumber(val: string | undefined): number | undefined {
  if (!val || val === 'NA' || val === 'None') return undefined;
  const cleaned = val.replace('%', '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

export function parseYtDlpLine(line: string): ParsedProgressEvent | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('VELO_FINAL|')) {
    const filePath = trimmed.slice('VELO_FINAL|'.length).trim();
    if (filePath) {
      return { type: 'final_path', filePath };
    }
  }

  if (trimmed.startsWith('VELO_PROG|')) {
    const parts = trimmed.split('|');
    // VELO_PROG|status|percent|downloaded|total|total_est|speed|eta
    const rawStatus = parts[1];
    const percentNum = toNumber(parts[2]);
    const downloadedBytes = toNumber(parts[3]);
    const totalBytes = toNumber(parts[4]) ?? toNumber(parts[5]);
    const speedBytes = toNumber(parts[6]);
    const etaSec = toNumber(parts[7]);

    let percent = percentNum;
    if (percent === undefined && downloadedBytes !== undefined && totalBytes && totalBytes > 0) {
      percent = Math.min(100, Math.max(0, (downloadedBytes / totalBytes) * 100));
    }

    if (rawStatus === 'finished') {
      return {
        type: 'progress',
        status: 'merging',
        percent: 99,
        downloadedBytes,
        totalBytes,
      };
    }

    return {
      type: 'progress',
      status: 'downloading',
      percent: percent !== undefined ? Math.min(99.9, Math.max(0, Number(percent.toFixed(1)))) : undefined,
      downloadedBytes,
      totalBytes,
      speed: formatSpeed(speedBytes) || undefined,
      eta: etaSec !== undefined ? formatDuration(etaSec) : undefined,
    };
  }

  if (trimmed.startsWith('VELO_POST|')) {
    return {
      type: 'postprocess',
      status: 'merging',
      percent: 99,
    };
  }

  // Fallback parsing for Merger / ExtractAudio / Destination lines
  if (
    trimmed.startsWith('[Merger]') ||
    trimmed.startsWith('[ExtractAudio]') ||
    trimmed.startsWith('[VideoRemuxer]') ||
    trimmed.startsWith('[FixupM3u8]')
  ) {
    const matchMerge = trimmed.match(/Merging formats into "(.+)"/);
    if (matchMerge) {
      return { type: 'final_path', status: 'merging', filePath: matchMerge[1] };
    }
    const matchDest = trimmed.match(/Destination:\s*(.+)$/);
    if (matchDest) {
      return { type: 'final_path', status: 'merging', filePath: matchDest[1].trim() };
    }
    return { type: 'postprocess', status: 'merging', percent: 99 };
  }

  return null;
}
