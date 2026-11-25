import type { ElementProps } from '../types';

export const COLOR_LOOKS = {
  none: { label: 'None', filter: '' },
  cinematic: { label: 'Cinematic', filter: 'contrast(1.15) saturate(.83)' },
  vintage: { label: 'Vintage', filter: 'sepia(.45) contrast(.9)' },
  cool: { label: 'Cool', filter: 'sepia(.16) hue-rotate(155deg) saturate(.88)' },
  warm: { label: 'Warm', filter: 'sepia(.25) saturate(1.16)' },
  noir: { label: 'Noir', filter: 'grayscale(1) contrast(1.25)' },
  'teal-orange': { label: 'Teal & Orange', filter: 'sepia(.22) hue-rotate(-14deg) contrast(1.08) saturate(1.32)' },
  'bleach-bypass': { label: 'Bleach', filter: 'saturate(.55) contrast(1.28)' }
};

export function visualFilter(props: ElementProps) {
  return [
    props.blur ? `blur(${props.blur}px)` : '',
    props.brightness != null && props.brightness !== 1 ? `brightness(${props.brightness})` : '',
    props.contrast != null && props.contrast !== 1 ? `contrast(${props.contrast})` : '',
    props.saturation != null && props.saturation !== 1 ? `saturate(${props.saturation})` : '',
    props.grayscale ? `grayscale(${props.grayscale})` : '',
    props.sepia ? `sepia(${props.sepia})` : '',
    props.hueRotate ? `hue-rotate(${props.hueRotate}deg)` : '',
    COLOR_LOOKS[props.lutPreset ?? 'none']?.filter
  ].filter(Boolean).join(' ');
}
