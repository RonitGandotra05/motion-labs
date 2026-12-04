import { EditorElement, Track } from '../types';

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
  // Video-specific options
  fps?: number;
  presetId?: ExportPreset['id'];
  mimeType?: string;
  bitrateMbps?: number;
  outputAspectRatio?: string;
  videoAudioBitrate?: number;
  // Audio-specific options
  audioFormatId?: 'wav' | 'webm' | 'm4a';
  sampleRate?: 44100 | 48000;
  channels?: 1 | 2;
  bitrateKbps?: number;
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

export const checkVideoExport = async (mimeType: string, width: number, height: number, fps: number, bitrate: number, audioBitrate?: number) => {
  const { canEncodeAudio, canEncodeVideo } = await import('mediabunny');
  const mp4 = mimeType === 'video/mp4';
  const codec = mp4 ? 'avc' : mimeType.includes('vp8') ? 'vp8' : 'vp9';
  // Mediabunny passes the additional options through to the WebCodecs config.
  const config = { width, height, bitrate, framerate: fps };
  if (!await canEncodeVideo(codec, config)) return 'This browser cannot encode this resolution, frame rate and format together. Try a lower setting or change formats.';
  if (audioBitrate && !await canEncodeAudio(mp4 ? 'aac' : 'opus', { sampleRate: 48000, numberOfChannels: 2, bitrate: audioBitrate })) {
    return 'This browser cannot encode audio in this format. Choose another video format or try another browser.';
  }
};

export const exportProjectVideo = async (request: ExportRenderRequest) => {
  const renderer = await import('./renderVideo').catch(error => {
    throw new Error('The video exporter could not load. Once your project is saved, reload Motion Labs and try again.', { cause: error });
  });
  return renderer.exportProjectVideo(request);
};
