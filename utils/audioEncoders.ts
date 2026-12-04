import { canEncodeAudio, type AudioCodec } from 'mediabunny';
import { exportStep } from './exportStep';

let mp3Encoder: Promise<void> | undefined;
let aacEncoder: Promise<void> | undefined;

export async function isAudioEncoderAvailable(codec: AudioCodec, config: Parameters<typeof canEncodeAudio>[1], signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (codec === 'mp3') {
    mp3Encoder ??= import('@mediabunny/mp3-encoder').then(module => module.registerMp3Encoder()).catch(error => {
      mp3Encoder = undefined;
      throw error;
    });
    await exportStep(mp3Encoder, signal, 10_000);
  }
  if (await exportStep(canEncodeAudio(codec, config), signal, 10_000)) return true;
  if (codec !== 'aac') return false;
  aacEncoder ??= import('@mediabunny/aac-encoder').then(module => module.registerAacEncoder()).catch(error => {
    aacEncoder = undefined;
    throw error;
  });
  await exportStep(aacEncoder, signal, 10_000);
  return exportStep(canEncodeAudio(codec, config), signal, 10_000);
}
