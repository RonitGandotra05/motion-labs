import React from 'react';
import type { Track } from '../../types';

interface AudioMixerPanelProps {
  levels: readonly [number, number];
  tracks?: Track[];
  onUpdateTrack?: (id: number, updates: Partial<Track>) => void;
}

function levelPercent(level: number) {
  return Math.max(0, Math.min(100, (20 * Math.log10(level) + 48) * 100 / 48));
}

export default function AudioMixerPanel({ levels, tracks, onUpdateTrack }: AudioMixerPanelProps) {
  return (
    <section aria-label="Audio mixer" className="flex h-full min-h-0 gap-3 overflow-auto p-2">
      <div className="flex w-16 shrink-0 flex-col items-center gap-2 text-xs">
        <span>Master</span>
        <div className="flex min-h-20 flex-1 gap-1">
          {levels.map((level, index) => {
            const channel = index === 0 ? 'Left' : 'Right';
            const percent = levelPercent(level);
            return (
              <div key={channel} role="meter" aria-label={`${channel} channel`} aria-valuemin={0} aria-valuemax={100}
                aria-valuenow={Math.round(percent)} className="relative w-3 overflow-hidden rounded bg-black/60">
                <div className="absolute inset-x-0 bottom-0 transition-[height] duration-100"
                  style={{ height: `${percent}%`, background: level >= 1 ? '#ff5656' : '#44ca95' }} />
              </div>
            );
          })}
        </div>
        <span aria-hidden="true" className="tracking-[0.45em]">LR</span>
      </div>
      {tracks && onUpdateTrack && (
        <div className="min-w-44 space-y-4 text-xs">
          {tracks.map(track => (
            <fieldset key={track.id} className="space-y-2">
              <legend className="mb-1 text-pp-text">{track.name}</legend>
              <label className="block">Volume {Math.round((track.volume ?? 1) * 100)}%
                <input type="range" aria-label={`${track.name} volume`} min={0} max={1} step={0.01}
                  className="pp-slider block w-full" value={track.volume ?? 1}
                  onChange={event => onUpdateTrack(track.id, { volume: Number(event.target.value) })} />
              </label>
              <label className="block">Pan
                <input type="range" aria-label={`${track.name} pan`} min={-1} max={1} step={0.01}
                  className="pp-slider block w-full" value={track.pan ?? 0}
                  onChange={event => onUpdateTrack(track.id, { pan: Number(event.target.value) })} />
              </label>
            </fieldset>
          ))}
          {!tracks.length && <p>Add audio to the timeline to mix it here.</p>}
        </div>
      )}
    </section>
  );
}
