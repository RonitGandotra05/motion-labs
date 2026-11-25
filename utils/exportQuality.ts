import { ElementType, type EditorElement } from '../types';
import type { ExportPreset } from './exportVideo';

export const supportedFrameRates = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
export type ExportProfile = 'quality' | 'youtube' | 'instagram';

export function normalizeRate(rate: number) {
  const known = supportedFrameRates.find(target => Math.abs(target - rate) < 0.012);
  return known ?? Math.round(rate * 1000) / 1000;
}

export function dominantFrameRate(clips: EditorElement[], rates: Record<string, number>) {
  const durations = new Map<number, number>();
  for (const clip of clips) {
    const rate = effectiveFrameRate(clip, rates);
    if (rate > 0) durations.set(rate, (durations.get(rate) ?? 0) + clip.duration);
  }
  return [...durations].sort(([a, aTime], [b, bTime]) => bTime - aTime || b - a)[0]?.[0];
}

export function effectiveFrameRate(clip: EditorElement, rates: Record<string, number>) {
  if (clip.type !== ElementType.VIDEO || !clip.props.src || clip.props.isFreezeFrame) return 0;
  return normalizeRate((rates[clip.props.src] ?? 0) * (clip.props.playbackRate ?? 1));
}

export function qualityBitrate(profile: ExportProfile, preset: ExportPreset, fps: number) {
  const fast = fps >= 48;
  if (profile === 'youtube') {
    const rates = { hd: [5, 7.5], 'full-hd': [8, 12], qhd: [16, 24], 'uhd-4k': [45, 68] };
    return rates[preset.id][fast ? 1 : 0];
  }
  if (profile === 'instagram') return preset.id === 'qhd' ? (fast ? 20 : 14) : (fast ? 12 : 8);
  return Math.round(preset.bitrateMbps * (fast ? 1.5 : 1));
}

export async function readVideoFrameRate(src: string) {
  const { ALL_FORMATS, Input, UrlSource } = await import('mediabunny');
  const input = new Input({ source: new UrlSource(src, { maxCacheSize: 1024 * 1024 }), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    const rate = (await track?.computePacketStats(120))?.averagePacketRate;
    return rate && Number.isFinite(rate) && rate > 0 ? normalizeRate(rate) : 0;
  } finally {
    input.dispose();
  }
}
