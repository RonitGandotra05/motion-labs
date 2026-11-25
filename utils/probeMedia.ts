import { ElementType } from '../types';

export interface MediaMetadata {
  duration?: number;
  width?: number;
  height?: number;
  hasAudio?: boolean;
}

export function probeMedia(src: string, type: ElementType, blob?: Blob): Promise<MediaMetadata> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('This media cannot be opened. Check that the file is intact and its codec is supported by your browser.'));
    if (type === ElementType.IMAGE) {
      const image = new Image();
      const finish = (valid: boolean) => {
        window.clearTimeout(timeout);
        image.onload = image.onerror = null;
        if (valid) resolve({ width: image.naturalWidth, height: image.naturalHeight });
        else fail();
        image.removeAttribute('src');
      };
      const timeout = window.setTimeout(() => finish(false), 10_000);
      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.src = src;
      return;
    }

    const media = document.createElement(type === ElementType.VIDEO ? 'video' : 'audio');
    const video = media instanceof HTMLVideoElement ? media : undefined;
    media.preload = 'metadata';
    const finish = (valid: boolean) => {
      window.clearTimeout(timeout);
      media.onloadedmetadata = media.ondurationchange = media.onerror = null;
      if (valid) {
        const tracks = media as HTMLMediaElement & { audioTracks?: { length: number }; mozHasAudio?: boolean; webkitAudioDecodedByteCount?: number };
        resolve({ duration: media.duration, width: video?.videoWidth, height: video?.videoHeight,
          hasAudio: !!(tracks.audioTracks?.length || tracks.mozHasAudio || tracks.webkitAudioDecodedByteCount) });
      } else fail();
      media.removeAttribute('src');
      media.load();
    };
    const timeout = window.setTimeout(() => finish(false), 10_000);
    const check = () => {
      if (Number.isFinite(media.duration) && media.duration > 0 && (!video || video.videoWidth)) finish(true);
      else if (media.duration === Infinity && blob && (!video || video.videoWidth)) {
        media.onloadedmetadata = media.ondurationchange = null;
        const width = video?.videoWidth;
        const height = video?.videoHeight;
        void import('mediabunny').then(async ({ Input, BlobSource, ALL_FORMATS }) => {
          const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
          try {
            const duration = await input.computeDuration();
            if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid media duration');
            const hasAudio = !!await input.getPrimaryAudioTrack();
            window.clearTimeout(timeout);
            media.onerror = null;
            media.removeAttribute('src');
            media.load();
            resolve({ duration, width, height, hasAudio });
          } finally { input.dispose(); }
        }).catch(() => finish(false));
      }
    };
    media.onloadedmetadata = media.ondurationchange = check;
    media.onerror = () => finish(false);
    media.src = src;
  });
}
