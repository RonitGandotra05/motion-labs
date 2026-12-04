import React, { useState } from 'react';
import { EditorElement, ElementType } from '../../types';

interface EffectsPanelProps {
  element: EditorElement | null;
  onApply: (id: string, updates: Partial<EditorElement>) => void;
}

type Effect = { name: string; media: 'visual' | 'media' | 'audio'; apply: (clip: EditorElement) => Partial<EditorElement> };
const effects: Effect[] = [
  { name: 'Fade in', media: 'visual', apply: () => ({ transitionIn: { type: 'fade', duration: 0.5 } }) },
  { name: 'Fade out', media: 'visual', apply: () => ({ transitionOut: { type: 'fade', duration: 0.5 } }) },
  { name: 'Slide left', media: 'visual', apply: () => ({ transitionIn: { type: 'wipe-left', duration: 0.5 } }) },
  { name: 'Zoom in', media: 'visual', apply: () => ({ transitionIn: { type: 'zoom-in', duration: 0.5 } }) },
  { name: 'Blur', media: 'media', apply: clip => ({ props: { ...clip.props, blur: 5 } }) },
  { name: 'Grayscale', media: 'media', apply: clip => ({ props: { ...clip.props, grayscale: 1 } }) },
  { name: 'Sepia', media: 'media', apply: clip => ({ props: { ...clip.props, sepia: 1 } }) },
  { name: 'Audio fade in', media: 'audio', apply: clip => ({ props: { ...clip.props, fadeIn: 0.5 } }) },
  { name: 'Audio fade out', media: 'audio', apply: clip => ({ props: { ...clip.props, fadeOut: 0.5 } }) },
  { name: 'High-pass filter', media: 'audio', apply: clip => ({ props: { ...clip.props, highPassFrequency: 120 } }) },
  { name: 'Low-pass filter', media: 'audio', apply: clip => ({ props: { ...clip.props, lowPassFrequency: 2500 } }) }
];

export default function EffectsPanel({ element, onApply }: EffectsPanelProps) {
  const [search, setSearch] = useState('');
  const visible = effects.filter(effect => effect.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <section className="w-full overflow-y-auto p-3 text-xs" aria-label="Effects browser">
      <input className="pp-input w-full" aria-label="Search effects" placeholder="Search effects" value={search}
        onChange={event => setSearch(event.target.value)} />
      {!element && <p className="my-2 text-pp-text-dim">Select a clip on the timeline to apply an effect.</p>}
      <ul className="mt-2 space-y-1">
        {visible.map(effect => {
          const compatible = element && (effect.media === 'audio'
            ? element.type === ElementType.AUDIO || element.type === ElementType.VIDEO && !element.props.isMuted
            : effect.media === 'media' ? [ElementType.VIDEO, ElementType.IMAGE].includes(element.type)
            : [ElementType.VIDEO, ElementType.IMAGE, ElementType.TEXT, ElementType.SHAPE].includes(element.type));
          return <li key={effect.name}><button type="button" className="pp-btn w-full text-left" disabled={!compatible}
            onClick={() => { if (compatible) onApply(element.id, effect.apply(element)); }}>{effect.name}</button></li>;
        })}
      </ul>
      {!visible.length && <p className="my-2 text-pp-text-dim">No matching effects.</p>}
    </section>
  );
}
