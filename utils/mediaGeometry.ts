import type { EditorElement, ElementProps } from '../types';

const crop = (value?: number) => Number.isFinite(value) ? Math.max(0, Math.min(99, value!)) : 0;
export function cropInsets(props: ElementProps) {
  const left = crop(props.cropLeft);
  const top = crop(props.cropTop);
  return {
    left, top, right: Math.min(99 - left, crop(props.cropRight)),
    bottom: Math.min(99 - top, crop(props.cropBottom))
  };
}

export function centeredCrop(frameRatio: number, targetRatio: number) {
  const horizontal = frameRatio > targetRatio ? (1 - targetRatio / frameRatio) * 50 : 0;
  const vertical = frameRatio < targetRatio ? (1 - frameRatio / targetRatio) * 50 : 0;
  return { cropLeft: horizontal, cropRight: horizontal, cropTop: vertical, cropBottom: vertical };
}

export function naturalFrameHeight(widthPercent: number, sequenceRatio: number, sourceRatio: number) {
  return widthPercent * sequenceRatio / sourceRatio;
}

export function mediaObjectFit(mode?: ElementProps['mediaFitMode']) {
  return mode === 'fill' ? 'cover' : mode === 'stretch' ? 'fill' : 'contain';
}

export const sequencePixelScale = (frameHeight: number) => frameHeight / 720;

export function getTextAnimation(props: ElementProps, elapsed: number) {
  const progress = Math.max(0, Math.min(1, elapsed / (props.animationDuration || 1)));
  const easeOut = 1 - (1 - progress) ** 3;
  const text = props.text ?? '';
  const state = { text, opacity: 1, translateY: 0, scale: 1, blur: 0 };
  switch (props.textAnimation) {
    case 'typewriter': return { ...state, text: text.slice(0, Math.floor(text.length * progress)) };
    case 'slide-up': return { ...state, opacity: easeOut, translateY: (1 - easeOut) * 50 };
    case 'fade-in': return { ...state, opacity: progress };
    case 'scale-up': return { ...state, opacity: progress, scale: easeOut };
    case 'blur-in': return { ...state, opacity: progress, blur: (1 - progress) * 20 };
    default: return state;
  }
}

export const getTransitionState = (el: EditorElement, currentTime: number) => {
  const elapsedTime = currentTime - el.startTime;
  const remainingTime = (el.startTime + el.duration) - currentTime;
  let opacity = 1;
  let scale = 1;
  let translateX = 0;
  let translateY = 0;

  if (el.transitionIn && el.transitionIn.type !== 'none' && elapsedTime < el.transitionIn.duration) {
    const progress = Math.max(0, elapsedTime / el.transitionIn.duration);
    switch (el.transitionIn.type) {
      case 'fade':
      case 'dissolve':
        opacity = progress;
        break;
      case 'zoom-in':
        opacity = progress;
        scale = 0.5 + (0.5 * progress);
        break;
      case 'zoom-out':
        opacity = progress;
        scale = 1.5 - (0.5 * progress);
        break;
      case 'wipe-left':
        translateX = (1 - progress) * 100;
        break;
      case 'wipe-right':
        translateX = (progress - 1) * 100;
        break;
      case 'wipe-up':
        translateY = (1 - progress) * 100;
        break;
      case 'wipe-down':
        translateY = (progress - 1) * 100;
        break;
    }
  }

  if (el.transitionOut && el.transitionOut.type !== 'none' && remainingTime < el.transitionOut.duration) {
    const progress = Math.max(0, remainingTime / el.transitionOut.duration);
    switch (el.transitionOut.type) {
      case 'fade':
      case 'dissolve':
        opacity = Math.min(opacity, progress);
        break;
      case 'zoom-in':
        opacity = Math.min(opacity, progress);
        scale = 1.5 - (0.5 * progress);
        break;
      case 'zoom-out':
        opacity = Math.min(opacity, progress);
        scale = 0.5 + (0.5 * progress);
        break;
      case 'wipe-left':
        translateX = (progress - 1) * 100;
        break;
      case 'wipe-right':
        translateX = (1 - progress) * 100;
        break;
      case 'wipe-up':
        translateY = (progress - 1) * 100;
        break;
      case 'wipe-down':
        translateY = (1 - progress) * 100;
        break;
    }
  }

  return { opacity, scale, translateX, translateY };
};
