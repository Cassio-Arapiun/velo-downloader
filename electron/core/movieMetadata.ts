import type { MediaMetadata } from '../../shared/types';

export interface ParsedReleaseInfo {
  cleanTitle: string;
  year?: number;
  seasonEpisode?: string;
  mediaType: 'movie' | 'series';
  resolution?: string;
  sourceTag?: string;
  videoCodec?: string;
  audioCodec?: string;
}

const NOISE_CUTOFF_REGEX =
  /\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|hdr|dv|dolby[\s._-]?vision|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|hdrip|dvdrip|remux|cam|ts|hdtv|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|aac|ac3|eac3|ddp?5\.?1|dts(?:-?hd)?|truehd|atmos|dual[\s._-]?[aá]udio|dublado|legendado|nacional|multi|10bit|proper|repack|extended|unrated|directors?[\s._-]?cut|yts|yify|rarbg|flux|sparks|ettv|eztv)\b/i;

export function parseReleaseName(rawName: string): ParsedReleaseInfo {
  const withoutExt = rawName.replace(/\.(mkv|mp4|avi|mov|wmv|m4v|webm|torrent)$/i, '').trim();
  const normalized = withoutExt
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Resolution
  let resolution: string | undefined;
  if (/\b(2160p|4k|uhd)\b/i.test(normalized)) resolution = '4K (2160p)';
  else if (/\b1080p\b/i.test(normalized)) resolution = '1080p Full HD';
  else if (/\b720p\b/i.test(normalized)) resolution = '720p HD';
  else if (/\b480p\b/i.test(normalized)) resolution = '480p SD';

  // Source tag
  let sourceTag: string | undefined;
  if (/\bremux\b/i.test(normalized)) sourceTag = 'Blu-ray REMUX';
  else if (/\b(bluray|blu-ray|bdrip|brrip)\b/i.test(normalized)) sourceTag = 'Blu-ray';
  else if (/\bweb-?dl\b/i.test(normalized)) sourceTag = 'WEB-DL';
  else if (/\bwebrip\b/i.test(normalized)) sourceTag = 'WEBRip';
  else if (/\bhdrip\b/i.test(normalized)) sourceTag = 'HDRip';
  else if (/\bhdtv\b/i.test(normalized)) sourceTag = 'HDTV';

  // Video codec
  let videoCodec: string | undefined;
  if (/\b(x265|h\.?265|hevc)\b/i.test(normalized)) videoCodec = 'H.265 / HEVC';
  else if (/\b(x264|h\.?264|avc)\b/i.test(normalized)) videoCodec = 'H.264 / AVC';
  else if (/\bav1\b/i.test(normalized)) videoCodec = 'AV1';
  if (/\b(hdr10\+?|hdr|dolby[\s._-]?vision|\bdv\b)\b/i.test(normalized)) {
    videoCodec = videoCodec ? `${videoCodec} · HDR` : 'HDR';
  }

  // Audio codec / language
  const audioParts: string[] = [];
  if (/\batmos\b/i.test(normalized)) audioParts.push('Dolby Atmos');
  else if (/\btruehd\b/i.test(normalized)) audioParts.push('TrueHD');
  else if (/\bdts(?:-?hd)?\b/i.test(normalized)) audioParts.push('DTS');
  else if (/\bddp?5\.?1\b/i.test(normalized)) audioParts.push('DD+ 5.1');
  else if (/\b(eac3|ac3)\b/i.test(normalized)) audioParts.push('Dolby Digital');
  else if (/\baac\b/i.test(normalized)) audioParts.push('AAC');

  if (/\bdual[\s._-]?[aá]udio\b/i.test(normalized)) audioParts.push('Dual Áudio');
  else if (/\bdublado\b/i.test(normalized)) audioParts.push('Dublado');
  else if (/\blegendado\b/i.test(normalized)) audioParts.push('Legendado');

  const audioCodec = audioParts.length > 0 ? audioParts.join(' · ') : undefined;

  // Season / Episode detection
  const seriesMatch = normalized.match(/\b(S\d{1,2}E\d{1,2}(?:-?E\d{1,2})?|S\d{1,2})\b/i);
  const seasonEpisode = seriesMatch ? seriesMatch[1].toUpperCase() : undefined;
  const mediaType: 'movie' | 'series' = seasonEpisode ? 'series' : 'movie';

  // Year detection (1920..2035)
  const yearMatches = Array.from(normalized.matchAll(/(?:^|[\s(])((?:19[2-9]\d|20[0-3]\d))(?=$|[\s)])/g));
  const yearMatch = yearMatches.length > 0 ? yearMatches[yearMatches.length - 1] : null;
  const year = yearMatch ? Number(yearMatch[1]) : undefined;

  // Derive clean title by cutting at season/episode, year, or first release noise token
  let cutIndex = normalized.length;
  if (seriesMatch && seriesMatch.index !== undefined && seriesMatch.index > 1) {
    cutIndex = Math.min(cutIndex, seriesMatch.index);
  }
  if (yearMatch && yearMatch.index !== undefined && yearMatch.index > 1) {
    cutIndex = Math.min(cutIndex, yearMatch.index);
  }
  const noiseMatch = normalized.match(NOISE_CUTOFF_REGEX);
  if (noiseMatch && noiseMatch.index !== undefined && noiseMatch.index > 1) {
    cutIndex = Math.min(cutIndex, noiseMatch.index);
  }

  let cleanTitle = normalized
    .slice(0, cutIndex)
    .replace(/[(\-–—:]+$/g, '')
    .replace(/[()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanTitle || cleanTitle.length < 2) {
    cleanTitle = normalized.slice(0, 60).trim() || rawName;
  }

  return {
    cleanTitle,
    year,
    seasonEpisode,
    mediaType,
    resolution,
    sourceTag,
    videoCodec,
    audioCodec,
  };
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

interface ITunesMovieResult {
  trackName?: string;
  artistName?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  contentAdvisoryRating?: string;
  longDescription?: string;
  shortDescription?: string;
  artworkUrl100?: string;
  previewUrl?: string;
}

async function lookupItunesMovie(title: string, year?: number): Promise<Partial<MediaMetadata> | null> {
  const term = year ? `${title} ${year}` : title;
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=movie&country=br&lang=pt_br&limit=6`;

  const res = await fetch(url, {
    headers: { 'User-Agent': 'Velo-Downloader/1.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as { results?: ITunesMovieResult[] };
  const results = data.results ?? [];
  if (results.length === 0) return null;

  // Prefer match closest to the parsed year
  const picked =
    (year
      ? results.find((r) => {
          const rYear = r.releaseDate ? Number(r.releaseDate.slice(0, 4)) : 0;
          return Math.abs(rYear - year) <= 1;
        })
      : undefined) ?? results[0];

  const posterUrl = picked.artworkUrl100
    ? picked.artworkUrl100.replace(/100x100bb/i, '600x600bb')
    : undefined;

  const releaseYear = picked.releaseDate ? Number(picked.releaseDate.slice(0, 4)) : undefined;

  return {
    cleanTitle: picked.trackName || title,
    year: releaseYear || year,
    releaseDate: picked.releaseDate?.slice(0, 10),
    director: picked.artistName || undefined,
    genres: picked.primaryGenreName ? [picked.primaryGenreName] : undefined,
    duration: picked.trackTimeMillis ? Math.round(picked.trackTimeMillis / 1000) : undefined,
    contentRating: picked.contentAdvisoryRating || undefined,
    description: (picked.longDescription || picked.shortDescription || '').slice(0, 600) || undefined,
    posterUrl,
    previewVideoUrl: picked.previewUrl || undefined,
    mediaType: 'movie',
  };
}

interface TvMazeShow {
  name?: string;
  premiered?: string;
  genres?: string[];
  runtime?: number;
  averageRuntime?: number;
  rating?: { average?: number | null };
  image?: { original?: string; medium?: string };
  summary?: string;
}

async function lookupTvMazeSeries(title: string): Promise<Partial<MediaMetadata> | null> {
  const url = `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(title)}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Velo-Downloader/1.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;

  const show = (await res.json()) as TvMazeShow;
  if (!show?.name) return null;

  const year = show.premiered ? Number(show.premiered.slice(0, 4)) : undefined;
  const runtimeMin = show.averageRuntime ?? show.runtime;

  return {
    cleanTitle: show.name,
    year,
    releaseDate: show.premiered || undefined,
    genres: Array.isArray(show.genres) && show.genres.length > 0 ? show.genres.slice(0, 3) : undefined,
    duration: runtimeMin ? runtimeMin * 60 : undefined,
    rating: show.rating?.average ? `${show.rating.average.toFixed(1)}/10` : undefined,
    description: show.summary ? stripHtml(show.summary).slice(0, 600) : undefined,
    posterUrl: show.image?.original || show.image?.medium || undefined,
    mediaType: 'series',
  };
}

interface ImdbSuggestionItem {
  l?: string;
  y?: number;
  s?: string;
  q?: string;
  i?: { imageUrl?: string };
}

async function lookupImdbSuggestion(title: string, year?: number): Promise<Partial<MediaMetadata> | null> {
  const query = encodeURIComponent(title.toLowerCase().slice(0, 60));
  const url = `https://v3.sg.media-imdb.com/suggestion/x/${query}.json`;

  const res = await fetch(url, {
    headers: { 'User-Agent': 'Velo-Downloader/1.0' },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return null;

  const data = (await res.json()) as { d?: ImdbSuggestionItem[] };
  const items = (data.d ?? []).filter((item) => item.i?.imageUrl);
  if (items.length === 0) return null;

  const picked =
    (year ? items.find((item) => item.y && Math.abs(item.y - year) <= 1) : undefined) ?? items[0];

  // Resize IMDb image to clean high-res poster width (500px)
  const rawImg = picked.i?.imageUrl;
  const posterUrl = rawImg ? rawImg.replace(/\._V1_\..+$/i, '._V1_UX500_.jpg') : undefined;

  return {
    cleanTitle: picked.l || title,
    year: picked.y || year,
    cast: picked.s || undefined,
    posterUrl,
    mediaType: picked.q && /series|tv/i.test(picked.q) ? 'series' : 'movie',
  };
}

export async function enrichTorrentMetadata(rawName: string): Promise<{
  thumbnail?: string;
  metadata: MediaMetadata;
}> {
  const parsed = parseReleaseName(rawName);
  const baseMetadata: MediaMetadata = {
    cleanTitle: parsed.cleanTitle,
    year: parsed.year,
    mediaType: parsed.mediaType,
    seasonEpisode: parsed.seasonEpisode,
    resolution: parsed.resolution,
    sourceTag: parsed.sourceTag,
    videoCodec: parsed.videoCodec,
    audioCodec: parsed.audioCodec,
  };

  if (parsed.cleanTitle.length < 2 || /^torrent\s+[a-f0-9]{8,}$/i.test(parsed.cleanTitle)) {
    return { metadata: baseMetadata };
  }

  let remote: Partial<MediaMetadata> | null = null;

  try {
    if (parsed.mediaType === 'series') {
      remote = await lookupTvMazeSeries(parsed.cleanTitle);
      if (!remote?.posterUrl) {
        const imdb = await lookupImdbSuggestion(parsed.cleanTitle, parsed.year);
        if (imdb) remote = { ...imdb, ...remote, posterUrl: remote?.posterUrl || imdb.posterUrl };
      }
    } else {
      remote = await lookupItunesMovie(parsed.cleanTitle, parsed.year);
      if (!remote || !remote.posterUrl) {
        const imdb = await lookupImdbSuggestion(parsed.cleanTitle, parsed.year);
        if (imdb) {
          remote = {
            ...imdb,
            ...remote,
            posterUrl: remote?.posterUrl || imdb.posterUrl,
            cast: remote?.cast || imdb.cast,
          };
        }
      }
    }
  } catch {
    // Graceful fallback to technical release metadata only
  }

  const merged: MediaMetadata = {
    ...baseMetadata,
    ...(remote ?? {}),
    // Keep technical tags parsed from the release filename intact
    resolution: parsed.resolution,
    sourceTag: parsed.sourceTag,
    videoCodec: parsed.videoCodec,
    audioCodec: parsed.audioCodec,
    seasonEpisode: parsed.seasonEpisode,
  };

  return {
    thumbnail: merged.posterUrl,
    metadata: merged,
  };
}
