import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MediaMetadata } from '../../shared/types';
import { BinaryManager } from './binaryManager';

const execFileAsync = promisify(execFile);

const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.webm', '.m4v', '.wmv', '.ts']);

export interface LocalMediaProbeResult {
  thumbnailPath?: string;
  duration?: number;
  resolution?: string;
  videoCodec?: string;
  audioCodec?: string;
}

export function parseFfmpegProbeOutput(stderr: string): Omit<LocalMediaProbeResult, 'thumbnailPath'> {
  let duration: number | undefined;
  const durMatch = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (durMatch) {
    duration = Math.round(
      Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
    );
  }

  let resolution: string | undefined;
  let videoCodec: string | undefined;
  const videoLine = stderr.split(/\r?\n/).find((l) => l.includes('Video:'));
  if (videoLine) {
    const codecMatch = videoLine.match(/Video:\s*([a-zA-Z0-9_-]+)/);
    if (codecMatch) {
      videoCodec = codecMatch[1].toUpperCase();
    }
    const resMatch = videoLine.match(/,\s*(\d{3,4}x\d{3,4})(?:[\s,[]|$)/);
    if (resMatch) {
      resolution = resMatch[1];
    }
  }

  let audioCodec: string | undefined;
  const audioLine = stderr.split(/\r?\n/).find((l) => l.includes('Audio:'));
  if (audioLine) {
    const codecMatch = audioLine.match(/Audio:\s*([a-zA-Z0-9_-]+)/);
    if (codecMatch) {
      audioCodec = codecMatch[1].toUpperCase();
    }
  }

  return { duration, resolution, videoCodec, audioCodec };
}

export async function probeAndGenerateThumbnail(
  filePath: string,
  taskId: string,
  thumbnailsDir: string,
  binaryManager: BinaryManager,
  generateThumb: boolean
): Promise<LocalMediaProbeResult> {
  const ffmpegPath = binaryManager.getFfmpegPath();
  if (!ffmpegPath || !filePath || !fs.existsSync(filePath)) {
    return {};
  }

  const ext = path.extname(filePath).toLowerCase();
  let probeStderr = '';

  // ffmpeg -i <file> prints stream metadata to stderr and exits 1 (no output specified)
  try {
    await execFileAsync(ffmpegPath, ['-hide_banner', '-i', filePath], {
      windowsHide: true,
      timeout: 8_000,
    });
  } catch (err) {
    if (err && typeof err === 'object' && 'stderr' in err) {
      probeStderr = String((err as { stderr?: unknown }).stderr ?? '');
    }
  }

  const parsed = parseFfmpegProbeOutput(probeStderr);
  let thumbnailPath: string | undefined;

  if (generateThumb && VIDEO_EXTS.has(ext)) {
    try {
      fs.mkdirSync(thumbnailsDir, { recursive: true });
      const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, '');
      const outThumb = path.join(thumbnailsDir, `${safeId}.jpg`);
      // Seek to ~10% of the video (capped between 2s and 45s) for a meaningful preview frame
      const seekSeconds =
        parsed.duration && parsed.duration > 10
          ? Math.min(45, Math.max(2, Math.floor(parsed.duration * 0.1)))
          : 1;

      await execFileAsync(
        ffmpegPath,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(seekSeconds),
          '-i',
          filePath,
          '-frames:v',
          '1',
          '-vf',
          'scale=640:-2',
          '-q:v',
          '3',
          outThumb,
        ],
        { windowsHide: true, timeout: 15_000 }
      );

      if (fs.existsSync(outThumb) && fs.statSync(outThumb).size > 0) {
        thumbnailPath = outThumb;
      }
    } catch {
      // Best-effort thumbnail generation
    }
  }

  return {
    ...parsed,
    thumbnailPath,
  };
}

export function mergeProbedMetadata(
  existing: MediaMetadata | undefined,
  probed: LocalMediaProbeResult
): MediaMetadata {
  return {
    ...existing,
    duration: existing?.duration || probed.duration,
    resolution: existing?.resolution || probed.resolution,
    videoCodec: existing?.videoCodec || probed.videoCodec,
    audioCodec: existing?.audioCodec || probed.audioCodec,
  };
}
