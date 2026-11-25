// Convert PCM AIFF and AIFF-C to RIFF/WAV without decoding the whole file into an AudioBuffer.
const read = async (file: Blob, offset: number, size: number) =>
  new DataView(await file.slice(offset, offset + size).arrayBuffer());
const tag = (view: DataView, offset: number) =>
  String.fromCharCode(...[0, 1, 2, 3].map(index => view.getUint8(offset + index)));

export async function aiffToWav(file: Blob) {
  const header = await read(file, 0, 12);
  if (header.byteLength < 12 || tag(header, 0) !== 'FORM' || !['AIFF', 'AIFC'].includes(tag(header, 8))) return null;
  const compressed = tag(header, 8) === 'AIFC';
  const end = Math.min(file.size, header.getUint32(4) + 8);
  let format: { channels: number; frames: number; bits: number; rate: number; littleEndian: boolean } | undefined;
  let data: { start: number; size: number } | undefined;
  for (let at = 12; at + 8 <= end && (!format || !data);) {
    const chunk = await read(file, at, 8);
    const size = chunk.getUint32(4);
    const offset = at + 8;
    if (offset + size > end) throw new Error('The AIFF file is incomplete.');
    if (tag(chunk, 0) === 'COMM' && size >= (compressed ? 22 : 18)) {
      const common = await read(file, offset, compressed ? 22 : 18);
      const encoding = compressed ? tag(common, 18) : 'NONE';
      if (!['NONE', 'twos', 'sowt'].includes(encoding)) throw new Error('This AIFF-C compression is unsupported. Import a PCM AIFF or WAV copy.');
      const exponent = common.getUint16(8);
      const mantissa = Number(common.getBigUint64(10));
      const rate = Math.round(mantissa * 2 ** (exponent - 16383 - 63));
      format = { channels: common.getUint16(0), frames: common.getUint32(2), bits: common.getUint16(6),
        rate, littleEndian: encoding === 'sowt' };
    } else if (tag(chunk, 0) === 'SSND' && size >= 8) {
      const sound = await read(file, offset, 8);
      const padding = sound.getUint32(0);
      data = { start: offset + 8 + padding, size: size - 8 - padding };
    }
    at = offset + size + size % 2;
  }
  if (!format || !data) throw new Error('The AIFF file is missing its audio format or samples.');
  const { channels, frames, bits, rate, littleEndian } = format;
  if (!channels || !frames || ![8, 16, 24, 32].includes(bits) || rate < 1 || rate > 384000 || !Number.isFinite(rate)) {
    throw new Error('Unsupported PCM settings in this AIFF file.');
  }
  const stride = bits / 8;
  const bytes = frames * channels * stride;
  if (channels * stride > 65535 || rate * channels * stride > 0xffff_ffff) {
    throw new Error('These channel and sample-rate settings exceed WAV limits.');
  }
  if (bytes > data.size || bytes > 0xffff_ffd0) throw new Error('The AIFF samples are incomplete or too large for a WAV file.');

  const wav = new DataView(new ArrayBuffer(44));
  const writeTag = (at: number, value: string) => {
    for (let index = 0; index < value.length; index++) wav.setUint8(at + index, value.charCodeAt(index));
  };
  writeTag(0, 'RIFF');
  wav.setUint32(4, 36 + bytes + bytes % 2, true);
  writeTag(8, 'WAVEfmt ');
  wav.setUint32(16, 16, true);
  wav.setUint16(20, 1, true);
  wav.setUint16(22, channels, true);
  wav.setUint32(24, rate, true);
  wav.setUint32(28, rate * channels * stride, true);
  wav.setUint16(32, channels * stride, true);
  wav.setUint16(34, bits, true);
  writeTag(36, 'data');
  wav.setUint32(40, bytes, true);

  const parts: BlobPart[] = [wav.buffer];
  const blockSize = 256 * 1024 * stride;
  if (littleEndian && stride > 1) parts.push(file.slice(data.start, data.start + bytes));
  else for (let offset = 0; offset < bytes; offset += blockSize) {
    const output = new Uint8Array(await file.slice(data.start + offset, data.start + Math.min(bytes, offset + blockSize)).arrayBuffer());
    if (stride === 1) {
      for (let index = 0; index < output.length; index++) output[index] ^= 128;
    } else {
      for (let index = 0; index < output.length; index += stride) {
        for (let left = index, right = index + stride - 1; left < right; left++, right--) {
          const byte = output[left];
          output[left] = output[right];
          output[right] = byte;
        }
      }
    }
    parts.push(new Blob([output]));
  }
  if (bytes % 2) parts.push(new Uint8Array(1));
  return new Blob(parts, { type: 'audio/wav' });
}
