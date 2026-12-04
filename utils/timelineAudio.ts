import { ALL_FORMATS, AudioBufferSink, Input, UrlSource, type WrappedAudioBuffer } from 'mediabunny';
import type { EditorElement, Track } from '../types';
import { audibleSource, audioGainAt, sourceTimeAt } from './mediaTiming';
import { exportStep } from './exportStep';

// A single source with constant gain already has timeline timing. Batch decoded
// samples without creating an offline audio graph for each block.
export async function openUnmixedAudio(src: string, offset: number, duration: number, sampleRate: number, channels: number,
  blockSeconds: number, gain: number, signal?: AbortSignal) {
  const input = new Input({ source: new UrlSource(src, { maxCacheSize: 4 * 1024 * 1024 }), formats: ALL_FORMATS });
  let packets: AsyncGenerator<WrappedAudioBuffer> | undefined;
  let opened = false;
  try {
    const track = await exportStep(input.getPrimaryAudioTrack(), signal);
    if (!track || track.sampleRate !== sampleRate || track.numberOfChannels !== channels ||
        !await exportStep(track.canDecode(), signal)) return;
    packets = new AudioBufferSink(track).buffers(offset, offset + duration);
    const initial = await exportStep(packets.next(), signal);
    if (initial.done || initial.value.buffer.sampleRate !== sampleRate || initial.value.buffer.numberOfChannels !== channels) return;
    const reader = packets;
    const total = Math.ceil(duration * sampleRate);
    async function* blocks() {
      let packet = initial;
      try {
        for (let start = 0; start < total; start += blockSeconds * sampleRate) {
          const end = Math.min(total, start + blockSeconds * sampleRate);
          const block = new AudioBuffer({ length: end - start, sampleRate, numberOfChannels: channels });
          const planes = Array.from({ length: channels }, (_, channel) => block.getChannelData(channel));
          while (!packet.done) {
            signal?.throwIfAborted();
            const { buffer, timestamp } = packet.value;
            const packetStart = Math.round((timestamp - offset) * sampleRate);
            if (packetStart >= end) break;
            if (buffer.sampleRate !== sampleRate || buffer.numberOfChannels !== channels) {
              throw new Error('The audio changes sample rate or channel count within the file. Split it at the change before exporting.');
            }
            const packetEnd = packetStart + buffer.length;
            const from = Math.max(start, packetStart);
            const to = Math.min(end, packetEnd);
            if (from < to) {
              for (let channel = 0; channel < channels; channel++) {
                const samples = buffer.getChannelData(channel).subarray(from - packetStart, to - packetStart);
                const blockOffset = from - start;
                if (gain === 1) planes[channel].set(samples, blockOffset);
                else for (let index = 0; index < samples.length; index++) planes[channel][blockOffset + index] = samples[index] * gain;
              }
            }
            if (packetEnd > end) break;
            packet = await reader.next();
          }
          yield block;
        }
      } finally {
        input.dispose();
        void reader.return(undefined).catch(() => {});
      }
    }
    opened = true;
    return { blocks: blocks(), dispose: () => input.dispose() };
  } catch {
    signal?.throwIfAborted();
  } finally {
    if (!opened) {
      input.dispose();
      void packets?.return(undefined).catch(() => {});
    }
  }
}

// Only the current decoding packet and a bounded mix are retained per active clip.
export async function* renderTimelineAudio(elements: EditorElement[], tracks: Track[], duration: number, sampleRate = 48000, channels = 2, blockSeconds = 1) {
  const clips = elements.filter(clip => audibleSource(clip, tracks));
  const trackById = new Map(tracks.map(track => [track.id, track]));
  const canDuck = elements.some(clip => clip.props.ducking);
  const cursors = new Map<string, {
    input: Input; sink: AudioBufferSink; iterator?: AsyncGenerator<WrappedAudioBuffer>; packet?: WrappedAudioBuffer; done?: boolean;
  }>();
  const finished = new Set<string>();
  try {
    for (let startFrame = 0; startFrame < Math.ceil(duration * sampleRate); startFrame += sampleRate * blockSeconds) {
      const count = Math.min(sampleRate * blockSeconds, Math.ceil(duration * sampleRate) - startFrame);
      const start = startFrame / sampleRate;
      const end = (startFrame + count) / sampleRate;
      const context = new OfflineAudioContext(channels, count, sampleRate);
      for (const clip of clips) {
        if (clip.startTime >= end || clip.startTime + clip.duration <= start || finished.has(clip.id)) continue;
        let cursor = cursors.get(clip.id);
        if (!cursor) {
          const input = new Input({ source: new UrlSource(clip.props.src!, { maxCacheSize: 4 * 1024 * 1024, getRetryDelay: attempts => attempts < 2 ? 0.25 : null }), formats: ALL_FORMATS });
          try {
            const track = await input.getPrimaryAudioTrack();
            if (!track) { input.dispose(); finished.add(clip.id); continue; }
            if (!await track.canDecode()) throw new Error(`Cannot decode audio for “${clip.name}” in this browser.`);
            cursor = { input, sink: new AudioBufferSink(track) };
            cursors.set(clip.id, cursor);
          } catch (error) { input.dispose(); throw error; }
        }
        const rate = clip.props.playbackRate ?? 1;
        const from = Math.max(start, clip.startTime);
        const to = Math.min(end, clip.startTime + clip.duration);
        const sourceStart = sourceTimeAt(clip, clip.props.isReversed ? to : from);
        const sourceEnd = sourceTimeAt(clip, clip.props.isReversed ? from : to);
        if (clip.props.isReversed && cursor.iterator) {
          await cursor.iterator.return(undefined); cursor.iterator = undefined; cursor.packet = undefined; cursor.done = false;
        }
        cursor.iterator ??= cursor.sink.buffers(sourceStart, clip.mediaOffset + clip.duration * rate);
        const gain = context.createGain();
        // Sample the envelope at packet-independent positions so fades and ducking follow edits.
        const track = trackById.get(clip.trackId);
        if (canDuck || clip.props.fadeIn || clip.props.fadeOut) {
          gain.gain.setValueAtTime(audioGainAt(clip, elements, tracks, from), from - start);
          for (let t = from + 0.01; t < to; t += 0.01) gain.gain.linearRampToValueAtTime(audioGainAt(clip, elements, tracks, t), t - start);
          gain.gain.linearRampToValueAtTime(audioGainAt(clip, elements, tracks, Math.max(from, to - 1 / sampleRate)), to - start);
        } else {
          gain.gain.value = (clip.props.volume ?? 1) * (track?.volume ?? 1);
        }
        let tail: AudioNode = gain;
        if (clip.props.highPassFrequency) {
          const filter = context.createBiquadFilter(); filter.type = 'highpass'; filter.frequency.value = clip.props.highPassFrequency;
          tail.connect(filter); tail = filter;
        }
        if (clip.props.lowPassFrequency && clip.props.lowPassFrequency < 20000) {
          const filter = context.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = clip.props.lowPassFrequency;
          tail.connect(filter); tail = filter;
        }
        const pan = track?.pan;
        if (pan) { const panner = context.createStereoPanner(); panner.pan.value = pan; tail.connect(panner); tail = panner; }
        tail.connect(context.destination);
        while (!cursor.done) {
          if (!cursor.packet) {
            const next = await cursor.iterator.next();
            if (next.done) { cursor.done = true; break; }
            cursor.packet = next.value;
          }
          const packet = cursor.packet;
          const packetEnd = packet.timestamp + packet.buffer.duration;
          if (packet.timestamp >= sourceEnd) break;
          const a = Math.max(sourceStart, packet.timestamp);
          const b = Math.min(sourceEnd, packetEnd);
          if (b > a) {
            const source = context.createBufferSource();
            let buffer = packet.buffer;
            let offset = a - packet.timestamp;
            if (clip.props.isReversed) {
              buffer = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
              for (let c = 0; c < buffer.numberOfChannels; c++) buffer.getChannelData(c).set(packet.buffer.getChannelData(c).slice().reverse());
              offset = packetEnd - b;
            }
            source.buffer = buffer; source.playbackRate.value = rate; source.connect(gain);
            const when = clip.props.isReversed ? from - start + (sourceEnd - b) / rate : from - start + (a - sourceStart) / rate;
            source.start(Math.max(0, when), offset, b - a);
          }
          if (packetEnd >= sourceEnd) break;
          cursor.packet = undefined;
        }
        if (clip.startTime + clip.duration <= end) {
          await cursor.iterator?.return(undefined); cursor.input.dispose(); cursors.delete(clip.id); finished.add(clip.id);
        }
      }
      yield await context.startRendering();
    }
  } finally {
    for (const cursor of cursors.values()) { await cursor.iterator?.return(undefined); cursor.input.dispose(); }
  }
}
