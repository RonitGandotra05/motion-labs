import { ElementType } from '../types';
import { probeMedia } from './probeMedia';
import { aiffToWav } from './aiff';
import { audioBufferToWav } from './exportAudio';

const videoExtensions = new Set(['mp4', 'm4v', 'mov', 'qt', 'webm', 'mkv', 'ogv', '3gp', 'avi', 'wmv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts']);
const audioExtensions = new Set(['mp3', 'wav', 'wave', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'aif', 'aiff', 'aifc', 'weba', 'opus', 'caf', 'wma']);
const imageExtensions = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'ico']);

const knownMime: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', qt: 'video/quicktime', webm: 'video/webm',
  mkv: 'video/x-matroska', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', wave: 'audio/wav',
  m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', aifc: 'audio/aiff', weba: 'audio/webm',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  tif: 'image/tiff', tiff: 'image/tiff'
};

export function identifyMedia(name: string, mime: string) {
  const extension = name.toLowerCase().split('.').at(-1) ?? '';
  const browserType = mime.split(';')[0].toLowerCase();
  const type = browserType.startsWith('image/') || imageExtensions.has(extension) ? ElementType.IMAGE :
    browserType.startsWith('video/') || videoExtensions.has(extension) ? ElementType.VIDEO :
      browserType.startsWith('audio/') || browserType === 'application/ogg' || audioExtensions.has(extension) ? ElementType.AUDIO : null;
  const mediaMime = knownMime[extension] ?? browserType;
  return { type, mediaMime };
}

const probeBlob = async (file: Blob, type: ElementType) => {
  const url = URL.createObjectURL(file);
  try { return await probeMedia(url, type, file); }
  finally { URL.revokeObjectURL(url); }
};

async function decodeAudioAsWav(blob: Blob) {
  // Web Audio exposes only a whole-file decoder. Size and duration bounds
  // keep this fallback from making long editing sessions exhaust memory.
  if (blob.size > 64 * 1024 ** 2) throw new Error('This audio requires conversion before import. Use WAV, FLAC, or AAC in M4A for large sources.');
  const context = new OfflineAudioContext(2, 1, 48000);
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  if (decoded.length * decoded.numberOfChannels > 32 * 1024 ** 2) {
    throw new Error('This audio is too long for browser conversion. Import a WAV, FLAC, or AAC copy.');
  }
  return audioBufferToWav(decoded, Math.min(2, decoded.numberOfChannels));
}

interface PreparedMedia {
  type: ElementType;
  blob: Blob;
  convertedTo?: string;
  release?: () => Promise<void>;
}

export async function prepareMediaImport(file: File, onProgress?: (phase: string) => void): Promise<PreparedMedia> {
  const { type, mediaMime } = identifyMedia(file.name, file.type);
  if (!type || !file.size) throw new Error('Choose a nonempty video, audio, or image file.');
  let blob: Blob = mediaMime && mediaMime !== file.type ? file.slice(0, file.size, mediaMime) : file;
  if (type === ElementType.IMAGE) {
    await probeBlob(blob, type).catch(() => { throw new Error('This image could not be decoded. Try PNG, JPEG, WebP, or AVIF.'); });
    return { type, blob };
  }

  if (mediaMime === 'audio/aiff') {
    onProgress?.('Preparing editable audio');
    const wav = await aiffToWav(blob);
    if (!wav) throw new Error('This file does not contain valid AIFF audio.');
    await probeBlob(wav, ElementType.AUDIO);
    return { type: ElementType.AUDIO, blob: wav, convertedTo: 'WAV' };
  }

  const media = await import('mediabunny');
  const input = new media.Input({ formats: media.ALL_FORMATS, source: new media.BlobSource(blob) });
  let audio: Awaited<ReturnType<typeof input.getPrimaryAudioTrack>> = null;
  let video: Awaited<ReturnType<typeof input.getPrimaryVideoTrack>> = null;
  try {
    try { [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]); }
    catch { /* A native audio decoder may still recognise the file. */ }

    const actual = video ? ElementType.VIDEO : audio ? ElementType.AUDIO : type;
    if (actual === ElementType.AUDIO && blob.type.startsWith('video/') && /mp4|quicktime/.test(blob.type)) {
      blob = blob.slice(0, blob.size, 'audio/mp4');
    }
    const [native, videoDecodes, audioDecodes] = await Promise.all([
      probeBlob(blob, actual).catch(() => null),
      video ? video.canDecode().catch(() => false) : Promise.resolve(false),
      audio ? audio.canDecode().catch(() => false) : Promise.resolve(false)
    ]);
    if (native && (actual === ElementType.VIDEO ? videoDecodes && (!audio || audioDecodes) : audioDecodes)) {
      return { type: actual, blob };
    }

    if (actual === ElementType.AUDIO && !audioDecodes && (native || /\.caf$/i.test(file.name))) {
      onProgress?.('Preparing editable audio');
      const wav = await decodeAudioAsWav(blob).catch(error => {
        if (error instanceof DOMException) throw new Error('This audio cannot be decoded for editing. Convert it to WAV or FLAC.');
        throw error;
      });
      return { type: actual, blob: wav, convertedTo: 'WAV' };
    }
    if (!native && !audio && !video) {
      throw new Error('This file could not be read. Check that it plays in another app, then try a fresh copy or convert it to a supported format.');
    }
    if ((actual === ElementType.VIDEO && (!videoDecodes || audio && !audioDecodes)) ||
        (actual === ElementType.AUDIO && !audioDecodes)) {
      throw new Error(actual === ElementType.VIDEO
        ? 'The video or its audio uses a codec this browser cannot edit. Try H.264/AAC in MP4 or VP8/VP9 with Opus in WebM.'
        : 'This audio codec is unavailable for editing. Try WAV, FLAC, MP3, or AAC in M4A.');
    }

    const isVideo = actual === ElementType.VIDEO;
    const mime = isVideo ? 'video/mp4' : 'audio/wav';
    const label = isVideo ? 'MP4' : 'WAV';
    const { createExportTarget } = await import('./exportTarget');
    const target = await createExportTarget('import', mime);
    try {
      const format = isVideo ? new media.Mp4OutputFormat({ fastStart: 'fragmented' }) : new media.WavOutputFormat();
      const conversion = await media.Conversion.init({
        input, output: new media.Output({ target: target.target, format }),
        video: track => track === video ? { codec: 'avc' } : { discard: true },
        audio: track => track === audio ? { codec: isVideo ? 'aac' : 'pcm-s16' } : { discard: true },
        showWarnings: false
      });
      if (!conversion.isValid || (video && !conversion.utilizedTracks.includes(video)) ||
          (audio && !conversion.utilizedTracks.includes(audio))) throw new Error(`This browser cannot convert the source to ${label} without losing a track.`);
      onProgress?.(`Converting to ${label}`);
      conversion.onProgress = progress => onProgress?.(`Converting to ${label} · ${Math.round(progress * 100)}%`);
      await conversion.execute();
      const ready = await target.readBlob();
      await probeBlob(ready, actual);
      return { type: actual, blob: ready, convertedTo: label, release: target.abort };
    } catch (error) {
      await target.abort();
      throw error;
    }
  } finally {
    input.dispose();
  }
}
