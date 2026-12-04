import { AudioBufferSource, Mp4OutputFormat, Output, WavOutputFormat, WebMOutputFormat, canEncodeAudio } from 'mediabunny';
import { type ExportAudioRenderRequest } from './exportAudio';
import { createExportTarget } from './exportTarget';
import { renderTimelineAudio } from './timelineAudio';
import { exportStep } from './exportStep';

export const exportProjectAudio = async ({ elements, tracks = [], duration, options, onProgress, signal }: ExportAudioRenderRequest) => {
  const codec = options.formatId === 'wav' ? 'pcm-s16' : options.formatId === 'm4a' ? 'aac' : 'opus';
  if (!await exportStep(canEncodeAudio(codec, { sampleRate: options.sampleRate, numberOfChannels: options.channels }), signal, 10_000)) throw new Error('This device cannot encode this audio format. Choose WAV or WebM.');
  const extension = options.formatId;
  const file = await createExportTarget(`${options.filename}.${extension}`, options.mimeType);
  const format = extension === 'wav' ? new WavOutputFormat() : extension === 'm4a' ? new Mp4OutputFormat({ fastStart: 'fragmented' }) : new WebMOutputFormat();
  const output = new Output({ format, target: file.target });
  const source = new AudioBufferSource({ codec, bitrate: (options.bitrateKbps || 256) * 1000 });
  output.addAudioTrack(source);
  let time = 0;
  const mixer = renderTimelineAudio(elements, tracks, duration, options.sampleRate, options.channels, 8);
  try {
    signal?.throwIfAborted();
    await exportStep(output.start(), signal);
    let next = await exportStep(mixer.next(), signal);
    while (next.done === false) {
      const buffer = next.value;
      signal?.throwIfAborted();
      await exportStep(source.add(buffer), signal); time += buffer.duration;
      onProgress?.(Math.min(0.99, time / duration));
      await new Promise(resolve => setTimeout(resolve, 0));
      next = await exportStep(mixer.next(), signal);
    }
    source.close(); signal?.throwIfAborted(); await exportStep(output.finalize(), signal);
    signal?.throwIfAborted(); await file.download(); onProgress?.(1);
  } catch (error) {
    void output.cancel().catch(() => {});
    await file.abort();
    throw error;
  } finally {
    void mixer.return(undefined).catch(() => {});
  }
};
