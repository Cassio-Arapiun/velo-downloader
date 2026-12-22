import crypto from 'node:crypto';

export type BencodeValue =
  | number
  | Buffer
  | BencodeValue[]
  | { [key: string]: BencodeValue };

interface DecodeResult {
  value: BencodeValue;
  nextOffset: number;
  infoSlice?: Buffer;
}

const MAX_BENCODE_BYTES = 25 * 1024 * 1024; // 25 MB safety cap
const MAX_BENCODE_DEPTH = 64;

function decodeAt(buf: Buffer, offset: number, captureInfo: boolean, depth: number): DecodeResult {
  if (depth > MAX_BENCODE_DEPTH) {
    throw new Error('Arquivo .torrent excede o limite de profundidade permitido.');
  }
  if (offset >= buf.length) {
    throw new Error('Arquivo .torrent incompleto ou corrompido.');
  }

  const byte = buf[offset];

  // Integer: i<number>e
  if (byte === 0x69) {
    const endIdx = buf.indexOf(0x65, offset + 1);
    if (endIdx === -1) throw new Error('Inteiro bencode inválido.');
    const numStr = buf.subarray(offset + 1, endIdx).toString('ascii');
    if (!/^-?\d+$/.test(numStr)) throw new Error('Número bencode inválido.');
    const value = Number(numStr);
    if (!Number.isFinite(value)) throw new Error('Número bencode fora de faixa.');
    return { value, nextOffset: endIdx + 1 };
  }

  // List: l<items>e
  if (byte === 0x6c) {
    const list: BencodeValue[] = [];
    let cursor = offset + 1;
    while (cursor < buf.length && buf[cursor] !== 0x65) {
      const item = decodeAt(buf, cursor, false, depth + 1);
      list.push(item.value);
      cursor = item.nextOffset;
    }
    if (cursor >= buf.length) throw new Error('Lista bencode não terminada.');
    return { value: list, nextOffset: cursor + 1 };
  }

  // Dictionary: d<key><value>...e
  if (byte === 0x64) {
    const dict: Record<string, BencodeValue> = Object.create(null);
    let cursor = offset + 1;
    let infoSlice: Buffer | undefined;

    while (cursor < buf.length && buf[cursor] !== 0x65) {
      const keyRes = decodeAt(buf, cursor, false, depth + 1);
      if (!Buffer.isBuffer(keyRes.value)) {
        throw new Error('Chave de dicionário bencode inválida.');
      }
      const key = keyRes.value.toString('utf-8');
      const valStart = keyRes.nextOffset;
      const valRes = decodeAt(buf, valStart, false, depth + 1);
      if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        dict[key] = valRes.value;
      }
      if (captureInfo && key === 'info') {
        infoSlice = buf.subarray(valStart, valRes.nextOffset);
      }
      cursor = valRes.nextOffset;
    }
    if (cursor >= buf.length) throw new Error('Dicionário bencode não terminado.');
    return { value: dict, nextOffset: cursor + 1, infoSlice };
  }

  // Byte string: <length>:<bytes>
  if (byte >= 0x30 && byte <= 0x39) {
    const colonIdx = buf.indexOf(0x3a, offset);
    if (colonIdx === -1) throw new Error('String bencode inválida.');
    const lenStr = buf.subarray(offset, colonIdx).toString('ascii');
    if (!/^\d+$/.test(lenStr)) throw new Error('Tamanho de string bencode inválido.');
    const len = Number(lenStr);
    if (!Number.isSafeInteger(len) || len < 0) throw new Error('Tamanho de string bencode inválido.');
    const start = colonIdx + 1;
    const end = start + len;
    if (end > buf.length) throw new Error('String bencode excede o tamanho do arquivo.');
    return { value: buf.subarray(start, end), nextOffset: end };
  }

  throw new Error(`Token bencode inesperado na posição ${offset}.`);
}

export function decodeTorrentBuffer(buf: Buffer): {
  root: Record<string, BencodeValue>;
  infoHash?: string;
} {
  if (buf.length > MAX_BENCODE_BYTES) {
    throw new Error('Arquivo .torrent excede o tamanho máximo suportado (25 MB).');
  }
  const res = decodeAt(buf, 0, true, 0);
  if (
    typeof res.value !== 'object' ||
    res.value === null ||
    Buffer.isBuffer(res.value) ||
    Array.isArray(res.value)
  ) {
    throw new Error('Formato de arquivo .torrent inválido.');
  }

  const infoHash = res.infoSlice
    ? crypto.createHash('sha1').update(res.infoSlice).digest('hex').toLowerCase()
    : undefined;

  return { root: res.value, infoHash };
}
