import { AudioBufferSource, Mp3OutputFormat, Mp4OutputFormat, Output, WavOutputFormat, WebMOutputFormat } from 'mediabunny';
import { type ExportAudioRenderRequest } from './exportAudio';
import { createExportTarget } from './exportTarget';
import { openUnmixedAudio, renderTimelineAudio } from './timelineAudio';
import { exportStep } from './exportStep';
import { audioExportCodecs, singleUnmixedSource } from './audioExportPlan';
import { isAudioEncoderAvailable } from './audioEncoders';
import { copyUnchangedAudio } from './copyAudio';

const audioContainers = {
  wav: () => new WavOutputFormat(),
  mp3: () => new Mp3OutputFormat(),
  m4a: () => new Mp4OutputFormat({ fastStart: 'fragmented' }),
  webm: () => new WebMOutputFormat()
};

export const exportProjectAudio = async ({ elements, tracks = [], duration, options, onProgress, signal }: ExportAudioRenderRequest) => {
  const codec = audioExportCodecs[options.formatId];
  const bitrate = (options.bitrateKbps || 256) * 1000;
  const format = audioContainers[options.formatId]();
  const filename = `${options.filename}.${options.formatId}`;
  const { sampleRate, channels } = options;
  const unchanged = singleUnmixedSource(elements, tracks, duration);
  if (unchanged?.canCopy && await copyUnchangedAudio(unchanged, duration, format, codec,
    { sampleRate, channels, bitrate: options.matchBitrate ? undefined : bitrate }, filename, signal, onProgress)) return;
  if (!await isAudioEncoderAvailable(codec, { sampleRate, numberOfChannels: channels, bitrate }, signal)) {
    throw new Error('This device cannot encode this audio format. Choose WAV or WebM.');
  }
  const file = await createExportTarget(filename, options.mimeType);
  const output = new Output({ format, target: file.target });
  const source = new AudioBufferSource({ codec, bitrate });
  output.addAudioTrack(source);
  let time = 0;
  let direct: Awaited<ReturnType<typeof openUnmixedAudio>>;
  let blocks: AsyncGenerator<AudioBuffer> | undefined;
  try {
    signal?.throwIfAborted();
    await exportStep(output.start(), signal);
    direct = unchanged && await openUnmixedAudio(unchanged.src, unchanged.offset, duration, sampleRate, channels, 12, unchanged.gain, signal);
    blocks = direct?.blocks || renderTimelineAudio(elements, tracks, duration, sampleRate, channels, 12);
    let next = await exportStep(blocks.next(), signal);
    while (next.done === false) {
      const buffer = next.value;
      signal?.throwIfAborted();
      // Decode and mix the next block while this block encodes. At most two blocks are retained.
      const [following] = await Promise.all([exportStep(blocks.next(), signal), exportStep(source.add(buffer), signal)]);
      time += buffer.duration;
      onProgress?.(Math.min(0.99, time / duration));
      await new Promise(resolve => setTimeout(resolve, 0));
      next = following;
    }
    source.close(); signal?.throwIfAborted(); await exportStep(output.finalize(), signal);
    signal?.throwIfAborted(); await file.download(); onProgress?.(1);
  } catch (error) {
    void output.cancel().catch(() => {});
    await file.abort();
    throw error;
  } finally {
    direct?.dispose();
    void blocks?.return(undefined).catch(() => {});
  }
};
