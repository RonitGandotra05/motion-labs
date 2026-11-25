import React from 'react';
import { EditorElement, ElementProps, ElementType } from '../../types';
import { COLOR_LOOKS } from '../../utils/visualFilters';

interface ColorPanelProps {
  element: EditorElement | null;
  onUpdate: (id: string, updates: Partial<EditorElement>) => void;
}

const sliders = [
  { key: 'brightness', label: 'Brightness', initial: 1, min: 0, max: 2, step: 0.01 },
  { key: 'contrast', label: 'Contrast', initial: 1, min: 0, max: 2, step: 0.01 },
  { key: 'saturation', label: 'Saturation', initial: 1, min: 0, max: 2, step: 0.01 },
  { key: 'hueRotate', label: 'Hue', initial: 0, min: -180, max: 180, step: 1 }
] as const;

export default function ColorPanel({ element, onUpdate }: ColorPanelProps) {
  if (!element || ![ElementType.VIDEO, ElementType.IMAGE, ElementType.ADJUSTMENT].includes(element.type)) {
    return <p className="p-4 text-center text-xs text-pp-text-dim">Select a video, image, or adjustment layer to change its color.</p>;
  }
  const update = (props: Partial<ElementProps>) =>
    onUpdate(element.id, { props: { ...element.props, ...props } });
  return (
    <div className="p-3 space-y-4 text-xs">
      <fieldset>
        <legend className="mb-2 text-pp-text">Color looks</legend>
        <div className="grid grid-cols-2 gap-2">
          {Object.entries(COLOR_LOOKS).map(([id, look]) => (
            <button key={id} type="button" className="pp-btn" aria-pressed={(element.props.lutPreset ?? 'none') === id}
              onClick={() => update({ lutPreset: id as ElementProps['lutPreset'] })}>{look.label}</button>
          ))}
        </div>
      </fieldset>
      {sliders.map(({ key, label, initial, min, max, step }) => (
        <label key={key} className="block">
          <span className="flex justify-between">{label}<span>{element.props[key] ?? initial}</span></span>
          <input className="pp-slider w-full" type="range" min={min} max={max} step={step}
            value={element.props[key] ?? initial} onChange={event => update({ [key]: Number(event.target.value) })} />
        </label>
      ))}
      <button type="button" className="pp-btn" onClick={() => update({
        brightness: 1, contrast: 1, saturation: 1, hueRotate: 0, lutPreset: 'none'
      })}>Reset color</button>
    </div>
  );
}
