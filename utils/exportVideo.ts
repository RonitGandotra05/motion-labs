import { EditorElement, Track } from '../types';
import { exportStep } from './exportStep';
import type { AudioExportFormat } from './audioExportPlan';

export interface ExportFormatOption {
  label: string;
  mimeType: string;
  extension: 'webm' | 'mp4';
}

export interface ExportPreset {
  id: 'hd' | 'full-hd' | 'qhd' | 'uhd-4k';
  label: string;
  longEdge: number;
  bitrateMbps: number;
}

export type ExportMediaType = 'video' | 'audio';

export interface ExportOptions {
  filename: string;
  mediaType?: ExportMediaType;
  includeCaptions?: boolean;
  copySource?: boolean;
  // Video-specific options
  fps?: number;
  holdStills?: boolean;
  presetId?: ExportPreset['id'];
  mimeType?: string;
  bitrateMbps?: number;
  outputAspectRatio?: string;
  videoAudioBitrate?: number;
  // Audio-specific options
  audioFormatId?: AudioExportFormat;
  sampleRate?: 44100 | 48000;
  channels?: 1 | 2;
  bitrateKbps?: number;
  matchAudioBitrate?: boolean;
}

export {
  exportProjectAudio,
  getSupportedAudioFormats,
  audioBufferToWav,
  type ExportAudioFormatOption,
  type ExportAudioOptions,
  type ExportAudioRenderRequest
} from './exportAudio';

export interface ExportRenderRequest {
  tracks?: Track[];
  signal?: AbortSignal;
  elements: EditorElement[];
  duration: number;
  aspectRatio: string;
  options: ExportOptions;
  onProgress?: (currentTime: number) => void;
}


const exportPresets: ExportPreset[] = [
  { id: 'hd', label: 'HD 720p', longEdge: 1280, bitrateMbps: 8 },
  { id: 'full-hd', label: 'Full HD 1080p', longEdge: 1920, bitrateMbps: 14 },
  { id: 'qhd', label: 'QHD 1440p', longEdge: 2560, bitrateMbps: 24 },
  { id: 'uhd-4k', label: '4K UHD', longEdge: 3840, bitrateMbps: 45 }
];

const supportedFormats: ExportFormatOption[] = [
  { label: 'MP4 (H.264 + AAC)', mimeType: 'video/mp4', extension: 'mp4' },
  { label: 'WebM VP9', mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { label: 'WebM VP8', mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' }
];

const toEven = (value: number) => Math.max(2, Math.round(value / 2) * 2);

const parseAspectRatio = (aspectRatio: string) => {
  const [width, height] = aspectRatio.split(':').map(Number);
  if (!width || !height) return 16 / 9;
  return width / height;
};

const getPresetById = (presetId: ExportPreset['id']) => exportPresets.find((preset) => preset.id === presetId) || exportPresets[1];

export const getExportPresets = () => exportPresets;

export const getSupportedExportFormats = () => {
  return typeof VideoEncoder === 'undefined' ? [] : supportedFormats;
};

export const getExportDimensions = (aspectRatio: string, presetId: ExportPreset['id']) => {
  const preset = getPresetById(presetId);
  const ratio = parseAspectRatio(aspectRatio);

  if (ratio >= 1) {
    return {
      width: toEven(preset.longEdge),
      height: toEven(preset.longEdge / ratio)
    };
  }

  return {
    width: toEven(preset.longEdge * ratio),
    height: toEven(preset.longEdge)
  };
};

export const getExportFrame = (aspectRatio: string, presetId: ExportPreset['id'], outputAspectRatio = aspectRatio) => {
  const output = getExportDimensions(outputAspectRatio, presetId);
  if (outputAspectRatio === aspectRatio) return { ...output, contentWidth: output.width, contentHeight: output.height };
  const ratio = parseAspectRatio(aspectRatio);
  const width = Math.min(output.width, toEven(output.height * ratio));
  const height = Math.min(output.height, toEven(output.width / ratio));
  return { ...output, contentWidth: width, contentHeight: height };
};

export function getVideoEncoderProfile(mimeType: string, width: number, height: number, fps: number, bitrate: number) {
  if (mimeType !== 'video/mp4' || navigator.vendor !== 'Apple Computer, Inc.') return {};

  // WebKit's Main and High profile encoders can stall under muxer backpressure.
  // Use Baseline with a level that covers the chosen frame size, rate and bitrate.
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const levels = [
    { id: '1f', frame: 3600, second: 108000, mbps: 14 },
    { id: '20', frame: 5120, second: 216000, mbps: 20 },
    { id: '28', frame: 8192, second: 245760, mbps: 20 },
    { id: '29', frame: 8192, second: 245760, mbps: 50 },
    { id: '2a', frame: 8704, second: 522240, mbps: 50 },
    { id: '32', frame: 22080, second: 589824, mbps: 135 },
    { id: '33', frame: 36864, second: 983040, mbps: 240 },
    { id: '34', frame: 36864, second: 2073600, mbps: 240 },
    { id: '3c', frame: 139264, second: 4177920, mbps: 240 }
  ];
  const level = levels.find(limit => macroblocks <= limit.frame && macroblocks * fps <= limit.second &&
    bitrate <= limit.mbps * 1_000_000);
  return { fullCodecString: `avc1.4200${level?.id ?? '3e'}` };
}

export const checkVideoExport = async (mimeType: string, width: number, height: number, fps: number, bitrate: number,
  audioBitrate?: number, signal?: AbortSignal, nativeAudioOnly = false) => {
  const { canEncodeVideo } = await import('mediabunny');
  const mp4 = mimeType === 'video/mp4';
  const codec = mp4 ? 'avc' : mimeType.includes('vp8') ? 'vp8' : 'vp9';
  // Mediabunny passes the additional options through to the WebCodecs config.
  const config = { width, height, bitrate, framerate: fps, ...getVideoEncoderProfile(mimeType, width, height, fps, bitrate) };
  if (!await exportStep(canEncodeVideo(codec, config), signal, 10_000)) return 'This device cannot encode this resolution, frame rate and format together. Try a lower setting or change formats.';
  if (audioBitrate) {
    const audio = { sampleRate: 48000, numberOfChannels: 2, bitrate: audioBitrate };
    const available = nativeAudioOnly && mp4
      ? typeof AudioEncoder !== 'undefined' && (await exportStep(AudioEncoder.isConfigSupported({ ...audio, codec: 'mp4a.40.2' }), signal, 10_000)).supported
      : await (await import('./audioEncoders')).isAudioEncoderAvailable(mp4 ? 'aac' : 'opus', audio, signal);
    if (!available) return 'This device cannot encode audio in this format. Choose another video format.';
  }
};

export const exportProjectVideo = async (request: ExportRenderRequest) => {
  const renderer = await import('./renderVideo').catch(error => {
    throw new Error('The video exporter could not load. Once your project is saved, reload Motion Labs and try again.', { cause: error });
  });
  return renderer.exportProjectVideo(request);
};
