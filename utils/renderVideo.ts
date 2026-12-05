import { cropInsets, getTextAnimation, getTransitionState, mediaObjectFit, sequencePixelScale } from './mediaGeometry';
import { captionFontSize } from './captions';
import { visualFilter } from './visualFilters';
import { renderOrder } from './mediaTiming';
import { ALL_FORMATS, AudioBufferSource, CanvasSink, Input, Mp4OutputFormat, Output, UrlSource, VideoSample, VideoSampleSource, WebMOutputFormat, type WrappedCanvas } from 'mediabunny';
import { ElementType, type EditorElement } from '../types';
import { checkVideoExport, getExportFrame, getVideoEncoderProfile, type ExportRenderRequest } from './exportVideo';
import { audibleSource, sourceTimeAt } from './mediaTiming';
import { openUnmixedAudio, renderTimelineAudio } from './timelineAudio';
import { singleUnmixedSource } from './audioExportPlan';
import { createExportTarget } from './exportTarget';
import { exportStep } from './exportStep';
import { copyUnchangedVideo } from './copyVideo';
import { isStillClip, videoFrameTimes } from './videoExportPlan';
type VisualResource = HTMLImageElement | HTMLCanvasElement | OffscreenCanvas;

const waitForEvent = <T extends Event>(target: EventTarget, eventName: string) =>
  new Promise<T>((resolve, reject) => {
    const onSuccess = (event: Event) => {
      cleanup();
      resolve(event as T);
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Failed while waiting for ${eventName}`));
    };
    const cleanup = () => {
      target.removeEventListener(eventName, onSuccess as EventListener);
      target.removeEventListener('error', onError as EventListener);
    };

    target.addEventListener(eventName, onSuccess as EventListener, { once: true });
    target.addEventListener('error', onError as EventListener, { once: true });
  });

const loadImage = async (src: string) => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;

  if (image.complete && image.naturalWidth > 0) return image;
  await waitForEvent(image, 'load');
  return image;
};

const wrapText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }

  if (currentLine) lines.push(currentLine);
  return lines;
};

const drawMediaElement = (
  ctx: CanvasRenderingContext2D,
  el: EditorElement,
  resource: VisualResource,
  canvasWidth: number,
  canvasHeight: number
) => {
  const width = (el.width / 100) * canvasWidth;
  const height = (el.height / 100) * canvasHeight;
  const x = (el.x / 100) * canvasWidth;
  const y = (el.y / 100) * canvasHeight;
  const fitMode = mediaObjectFit(el.props.mediaFitMode);
  const sourceWidth = 'naturalWidth' in resource ? resource.naturalWidth : resource.width;
  const sourceHeight = 'naturalHeight' in resource ? resource.naturalHeight : resource.height;
  const { left, right, top, bottom } = cropInsets(el.props);
  const pixelScale = sequencePixelScale(canvasHeight);
  const radius = Math.max(0, el.props.borderRadius ?? 0) * pixelScale;
  const cropX = x + left * width / 100;
  const cropY = y + top * height / 100;
  const cropWidth = (100 - left - right) * width / 100;
  const cropHeight = (100 - top - bottom) * height / 100;
  if (el.props.shadowColor) {
    ctx.save();
    ctx.beginPath();
    const extent = Math.max(canvasWidth, canvasHeight) * 4;
    ctx.rect(cropX - extent, cropY - extent, extent * 2, extent * 2);
    ctx.roundRect(cropX, cropY, cropWidth, cropHeight, radius);
    ctx.clip('evenodd');
    ctx.filter = 'none';
    ctx.shadowColor = el.props.shadowColor;
    ctx.shadowBlur = (el.props.shadowBlur ?? 10) * pixelScale;
    ctx.shadowOffsetX = (el.props.shadowX ?? 4) * pixelScale;
    ctx.shadowOffsetY = (el.props.shadowY ?? 4) * pixelScale;
    ctx.beginPath();
    ctx.roundRect(cropX, cropY, cropWidth, cropHeight, radius);
    ctx.fill();
    ctx.restore();
  }
  if (radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.clip();
  }
  ctx.beginPath();
  ctx.roundRect(cropX, cropY, cropWidth, cropHeight, radius);
  ctx.clip();
  const zoom = el.props.mediaZoom ?? 1;

  let drawWidth = width;
  let drawHeight = height;

  if (fitMode !== 'fill') {
    const sourceAspectRatio = sourceWidth / sourceHeight;
    const frameAspectRatio = width / height;

    if (fitMode === 'contain') {
      if (sourceAspectRatio > frameAspectRatio) {
        drawHeight = width / sourceAspectRatio;
      } else {
        drawWidth = height * sourceAspectRatio;
      }
    } else if (fitMode === 'cover') {
      if (sourceAspectRatio > frameAspectRatio) {
        drawWidth = height * sourceAspectRatio;
      } else {
        drawHeight = width / sourceAspectRatio;
      }
    }
  }

  drawWidth *= zoom;
  drawHeight *= zoom;

  ctx.drawImage(
    resource,
    x + ((width - drawWidth) / 2),
    y + ((height - drawHeight) / 2),
    drawWidth,
    drawHeight
  );
};

const drawTextElement = (
  ctx: CanvasRenderingContext2D,
  el: EditorElement,
  canvasWidth: number,
  canvasHeight: number,
  currentTime: number
) => {
  const width = (el.width / 100) * canvasWidth;
  const height = (el.height / 100) * canvasHeight;
  const x = (el.x / 100) * canvasWidth;
  const y = (el.y / 100) * canvasHeight;
  const pixelScale = sequencePixelScale(canvasHeight);
  const animation = getTextAnimation(el.props, currentTime - el.startTime);
  const radius = Math.max(0, el.props.borderRadius ?? 0) * pixelScale;
  ctx.globalAlpha *= animation.opacity;
  ctx.translate(x + width / 2, y + height / 2 + animation.translateY * pixelScale);
  ctx.scale(animation.scale, animation.scale);
  ctx.translate(-x - width / 2, -y - height / 2);
  if (animation.blur) ctx.filter = [ctx.filter === 'none' ? '' : ctx.filter, `blur(${animation.blur * pixelScale}px)`].join(' ').trim();

  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.clip();

  if (el.props.backgroundColor) {
    ctx.fillStyle = el.props.backgroundColor;
    ctx.fillRect(x, y, width, height);
  }

  const fontSize = el.props.isCaption ? captionFontSize(canvasHeight, el.props.fontSize) : (el.props.fontSize ?? 16) * pixelScale;
  const fontWeight = el.props.fontWeight || 400;
  const fontFamily = el.props.fontFamily || 'Inter, sans-serif';
  ctx.fillStyle = el.props.color || '#ffffff';
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.letterSpacing = `${(el.props.letterSpacing ?? 0) * pixelScale}px`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = el.props.textAlign === 'left' ? 'left' : el.props.textAlign === 'right' ? 'right' : 'center';

  const lineHeight = fontSize * (el.props.lineHeight || 1.2);
  const paddingX = (el.props.isCaption ? 4 : 8) * pixelScale;
  const lines = animation.text.split('\n').flatMap(line =>
    line.trim() ? wrapText(ctx, line, Math.max(20, width - paddingX * 2)) : ['']);
  const textYStart = el.props.isCaption ? y + (height / 2) - (((lines.length - 1) * lineHeight) / 2) : y + paddingX + lineHeight / 2;
  const textX = el.props.textAlign === 'left'
    ? x + paddingX
    : el.props.textAlign === 'right'
      ? x + width - paddingX
      : x + (width / 2);

  if (el.props.textShadowColor) {
    ctx.shadowColor = el.props.textShadowColor;
    ctx.shadowBlur = (el.props.textShadowBlur ?? 0) * pixelScale;
    ctx.shadowOffsetX = (el.props.textShadowX ?? 2) * pixelScale;
    ctx.shadowOffsetY = (el.props.textShadowY ?? 2) * pixelScale;
  }

  lines.forEach((line, index) => {
    ctx.fillText(line, textX, textYStart + (index * lineHeight));
  });

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
};

const drawShapeElement = (
  ctx: CanvasRenderingContext2D,
  el: EditorElement,
  canvasWidth: number,
  canvasHeight: number
) => {
  const width = (el.width / 100) * canvasWidth;
  const height = (el.height / 100) * canvasHeight;
  const x = (el.x / 100) * canvasWidth;
  const y = (el.y / 100) * canvasHeight;
  const pixelScale = sequencePixelScale(canvasHeight);
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, Math.max(0, el.props.borderRadius ?? 0) * pixelScale);
  ctx.fillStyle = el.props.backgroundColor || '#ffffff';
  ctx.fill();

  if (el.props.borderWidth && el.props.borderColor) {
    ctx.strokeStyle = el.props.borderColor;
    ctx.lineWidth = el.props.borderWidth * pixelScale;
    ctx.stroke();
  }
};

const renderFrame = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  activeElements: EditorElement[],
  resources: Map<string, VisualResource>,
  currentTime: number
) => {
  ctx.clearRect(0, 0, canvasWidth, canvasHeight);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  for (const el of activeElements) {
    if (el.type === ElementType.ADJUSTMENT) {
      const filter = visualFilter(el.props);
      if (filter) {
        ctx.save();
        ctx.filter = filter;
        ctx.globalAlpha = el.props.opacity ?? 1;
        ctx.drawImage(ctx.canvas, 0, 0);
        ctx.restore();
      }
      continue;
    }
    const transition = getTransitionState(el, currentTime);
    const width = (el.width / 100) * canvasWidth;
    const height = (el.height / 100) * canvasHeight;
    const x = (el.x / 100) * canvasWidth;
    const y = (el.y / 100) * canvasHeight;

    ctx.save();
    ctx.globalAlpha = transition.opacity * (el.props.opacity ?? 1);
    ctx.filter = visualFilter(el.props) || 'none';
    ctx.globalCompositeOperation = !el.props.blendMode || el.props.blendMode === 'normal' ? 'source-over' : el.props.blendMode;
    if (el.props.shadowColor && el.type !== ElementType.VIDEO && el.type !== ElementType.IMAGE) {
      const pixelScale = sequencePixelScale(canvasHeight);
      ctx.shadowColor = el.props.shadowColor;
      ctx.shadowBlur = (el.props.shadowBlur ?? 10) * pixelScale;
      ctx.shadowOffsetX = (el.props.shadowX ?? 4) * pixelScale;
      ctx.shadowOffsetY = (el.props.shadowY ?? 4) * pixelScale;
    }
    ctx.translate(x + (width / 2), y + (height / 2));
    ctx.translate((transition.translateX / 100) * width, (transition.translateY / 100) * height);
    ctx.rotate((el.rotation * Math.PI) / 180);
    ctx.scale((el.flipX ? -1 : 1) * transition.scale, (el.flipY ? -1 : 1) * transition.scale);
    ctx.translate(-(x + (width / 2)), -(y + (height / 2)));

    if ((el.type === ElementType.VIDEO || el.type === ElementType.IMAGE) && el.props.src) {
      const resource = resources.get(el.id);
      if (resource) {
        drawMediaElement(ctx, el, resource, canvasWidth, canvasHeight);
      }
    } else if (el.type === ElementType.TEXT) {
      drawTextElement(ctx, el, canvasWidth, canvasHeight, currentTime);
    } else if (el.type === ElementType.SHAPE) {
      drawShapeElement(ctx, el, canvasWidth, canvasHeight);
    }

    ctx.restore();
  }
};

export const exportProjectVideo = async ({ elements, tracks = [], duration, aspectRatio, options, onProgress, signal }: ExportRenderRequest) => {
  const unsupported = elements.find(el => el.type === ElementType.LEGACY_HTML && tracks.find(track => track.id === el.trackId)?.isVisible !== false);
  if (unsupported) throw new Error(`Video export cannot render the legacy HTML overlay “${unsupported.name}”. Remove it, hide its track, or replace it with an image before exporting.`);
  const mp4 = options.mimeType === 'video/mp4';
  const codec = mp4 ? 'avc' : options.mimeType?.includes('vp8') ? 'vp8' : 'vp9';
  const audioCodec = mp4 ? 'aac' : 'opus';
  const fps = options.fps || 30;
  const { width, height, contentWidth, contentHeight } = getExportFrame(aspectRatio, options.presetId || 'uhd-4k', options.outputAspectRatio);
  const bitrate = (options.bitrateMbps || 14) * 1_000_000;
  const hasAudio = elements.some(clip => audibleSource(clip, tracks));
  const audioBitrate = hasAudio ? options.videoAudioBitrate ?? 256_000 : undefined;
  const filename = `${options.filename}.${mp4 ? 'mp4' : 'webm'}`;
  if (options.copySource && width === contentWidth && height === contentHeight && await copyUnchangedVideo(
    elements.filter(clip => options.includeCaptions !== false || !clip.props.isCaption), tracks, duration,
    width, height, fps, options.mimeType ?? 'video/webm', filename, signal, onProgress
  )) return;
  const formatError = await checkVideoExport(options.mimeType ?? 'video/webm', width, height, fps, bitrate, audioBitrate, signal);
  if (formatError) throw new Error(formatError);
  const file = await createExportTarget(filename, mp4 ? 'video/mp4' : 'video/webm');
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const outputContext = canvas.getContext('2d', { alpha: false });
  const content = width === contentWidth && height === contentHeight ? canvas : document.createElement('canvas');
  if (content !== canvas) { content.width = contentWidth; content.height = contentHeight; }
  const ctx = content === canvas ? outputContext : content.getContext('2d', { alpha: false });
  if (!ctx || !outputContext) { await file.abort(); throw new Error('Canvas export is not available.'); }
  const output = new Output({ target: file.target, format: mp4 ? new Mp4OutputFormat({ fastStart: 'fragmented' }) : new WebMOutputFormat() });
  const video = new VideoSampleSource({ codec, bitrate, ...getVideoEncoderProfile(options.mimeType ?? 'video/webm', width, height, fps, bitrate) });
  const audio = audioBitrate ? new AudioBufferSource({ codec: audioCodec, bitrate: audioBitrate }) : null;
  const resources = new Map<string, VisualResource>();
  const decoders = new Map<string, { input: Input; iterator: AsyncGenerator<WrappedCanvas | null>; timestamp?: number }>();
  let directAudio: Awaited<ReturnType<typeof openUnmixedAudio>>;
  let audioIterator: AsyncGenerator<AudioBuffer> | undefined;
  let nextAudio: Promise<IteratorResult<AudioBuffer>> | undefined;
  const queueAudio = () => {
    if (!audioIterator) return;
    // One chunk can be decoding and mixing while video frames are encoding.
    nextAudio = audioIterator.next();
    void nextAudio.catch(() => {});
  };
  const visuals = elements.filter(el => (options.includeCaptions !== false || !el.props.isCaption) && el.type !== ElementType.AUDIO && tracks.find(track => track.id === el.trackId)?.isVisible !== false).sort(renderOrder);
  const holdStills = !!options.holdStills && visuals.every(isStillClip);
  output.addVideoTrack(video, holdStills ? {} : { frameRate: fps });
  if (audio) output.addAudioTrack(audio);
  let audioEnd = 0;
  let lastPicture = '';
  let lastProgress = 0;
  let renderedFrame: VideoFrame | undefined;
  try {
    signal?.throwIfAborted();
    await exportStep(document.fonts.ready, signal);
    await exportStep(output.start(), signal);
    if (audio) {
      const single = singleUnmixedSource(elements, tracks, duration);
      directAudio = single && await openUnmixedAudio(single.src, single.offset, duration, 48000, 2, 2, single.gain, signal);
      audioIterator = directAudio?.blocks || renderTimelineAudio(elements, tracks, duration, 48000, 2, 2);
      queueAudio();
    }
    const frames = Math.ceil(duration * fps - 1e-7);
    for (const { time, duration: frameDuration } of videoFrameTimes(duration, fps, visuals, holdStills)) {
      signal?.throwIfAborted();
      // Interleave audio and video to keep the muxer's queues bounded.
      if (audio && nextAudio && time >= audioEnd - 1e-7) {
        const next = await exportStep(nextAudio, signal);
        nextAudio = undefined;
        if (!next.done) {
          queueAudio();
          await exportStep(audio.add(next.value), signal);
          audioEnd += next.value.duration;
        }
      }
      const active = visuals.filter(clip => time >= clip.startTime && time < clip.startTime + clip.duration);
      const canReuse = active.every(clip => isStillClip(clip) || clip.type === ElementType.VIDEO &&
        (!clip.transitionIn || clip.transitionIn.type === 'none') && (!clip.transitionOut || clip.transitionOut.type === 'none'));
      const picture = canReuse ? JSON.stringify(active.map(clip => clip.id)) : '';
      let repaint = !picture || picture !== lastPicture;
      if (repaint || !holdStills) {
        for (const el of active) {
          if (!el.props.src) continue;
          if (el.type === ElementType.IMAGE && !resources.has(el.id)) resources.set(el.id, await exportStep(loadImage(el.props.src), signal));
          if (el.type !== ElementType.VIDEO) continue;
          let decoder = decoders.get(el.id);
          if (!decoder) {
            const input = new Input({ source: new UrlSource(el.props.src, { maxCacheSize: 8 * 1024 * 1024, getRetryDelay: attempts => attempts < 2 ? 0.25 : null }), formats: ALL_FORMATS });
            try {
              const track = await input.getPrimaryVideoTrack();
              if (!track || !await track.canDecode()) throw new Error(`Cannot decode video for “${el.name}”.`);
              const sink = new CanvasSink(track, { poolSize: 2 });
              function* timestamps() {
                if (holdStills) { yield sourceTimeAt(el, time); return; }
                for (let index = Math.round(time * fps); index < frames && index / fps < el.startTime + el.duration; index++) yield sourceTimeAt(el, index / fps);
              }
              decoder = { input, iterator: sink.canvasesAtTimestamps(timestamps()) }; decoders.set(el.id, decoder);
            } catch (error) { input.dispose(); throw error; }
          }
          const next = await exportStep(decoder.iterator.next(), signal);
          const timestamp = next.done ? undefined : next.value?.timestamp;
          if (decoder.timestamp !== timestamp) repaint = true;
          decoder.timestamp = timestamp;
          if (!next.done && next.value) resources.set(el.id, next.value.canvas);
          else resources.delete(el.id);
        }
      }
      if (repaint) {
        renderFrame(ctx, contentWidth, contentHeight, active, resources, time);
        if (content !== canvas) {
          outputContext.fillRect(0, 0, width, height);
          outputContext.drawImage(content, (width - contentWidth) / 2, (height - contentHeight) / 2);
        }
        renderedFrame?.close();
        renderedFrame = new VideoFrame(canvas, { timestamp: 0 });
      }
      lastPicture = picture;
      const sample = new VideoSample(renderedFrame!.clone(), { timestamp: time, duration: frameDuration });
      try { await exportStep(video.add(sample), signal); }
      finally { sample.close(); }
      for (const el of active) {
        if (time + frameDuration >= el.startTime + el.duration) {
          const decoder = decoders.get(el.id);
          if (decoder) { await decoder.iterator.return(undefined); decoder.input.dispose(); decoders.delete(el.id); }
          resources.delete(el.id);
        }
      }
      if (performance.now() - lastProgress > 100) {
        onProgress?.(Math.min(duration * 0.99, time + frameDuration));
        lastProgress = performance.now();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    video.close(); audio?.close();
    signal?.throwIfAborted();
    await exportStep(output.finalize(), signal);
    signal?.throwIfAborted();
    await file.download(); onProgress?.(duration);
  } catch (error) {
    void output.cancel().catch(() => {}); await file.abort(); throw error;
  } finally {
    renderedFrame?.close();
    directAudio?.dispose();
    void audioIterator?.return(undefined).catch(() => {});
    for (const decoder of decoders.values()) { decoder.input.dispose(); void decoder.iterator.return(undefined).catch(() => {}); }
    canvas.width = canvas.height = 0;
    if (content !== canvas) content.width = content.height = 0;
  }
};

