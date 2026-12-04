import { useEffect, useRef, useState } from 'react';
import type { EditorElement, Track } from '../../types';
import VideoPreview from './VideoPreview';

const noop = () => {};
const ratio = (value: string) => {
  const [w, h] = value.split(':').map(Number);
  return w / h || 16 / 9;
};

export default function ExportPreview({ elements, tracks, duration, aspectRatio, outputAspect, busy }: {
  elements: EditorElement[];
  tracks: Track[];
  duration: number;
  aspectRatio: string;
  outputAspect: string;
  busy: boolean;
}) {
  const [mode, setMode] = useState<'sequence' | 'output'>('output');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const currentTime = useRef(0);
  const setPosition = (value: number) => {
    currentTime.current = value;
    setTime(value);
  };
  const sequence = ratio(aspectRatio);
  const output = mode === 'sequence' ? sequence : ratio(outputAspect);

  useEffect(() => {
    if (busy) setPlaying(false);
    if (!playing || busy) return;
    let frame: number;
    let previous: number | undefined;
    const tick = (now: number) => {
      const next = Math.min(duration, currentTime.current + (previous === undefined ? 0 : (now - previous) / 1000));
      setPosition(next);
      previous = now;
      if (next >= duration) setPlaying(false);
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [busy, duration, playing]);

  return (
    <section className="export-preview" aria-label="Export preview">
      <div className="export-preview-heading">
        <h3>Preview</h3>
        <div role="group" aria-label="Preview view">
          <button type="button" className="pp-btn" aria-pressed={mode === 'sequence'} disabled={busy} onClick={() => setMode('sequence')}>Sequence</button>
          <button type="button" className="pp-btn" aria-pressed={mode === 'output'} disabled={busy} onClick={() => setMode('output')}>Output</button>
        </div>
      </div>
      <div className="export-preview-matte">
        <div className="export-preview-frame" style={{ aspectRatio: output, width: `min(100%, ${Math.round(280 * output)}px)` }}>
          <div style={{ width: `${Math.min(1, sequence / output) * 100}%`, height: `${Math.min(1, output / sequence) * 100}%` }}>
            <VideoPreview elements={elements} tracks={tracks} currentTime={Math.min(time, Math.max(0, duration - 0.001))}
              isPlaying={playing && !busy} aspectRatio={aspectRatio} duration={duration}
              selectedElementId={null} onSelectElement={noop} onBeginGeometryEdit={noop} onUpdateElement={noop}
              onTimeUpdate={noop} togglePlay={noop} onAspectRatioChange={noop} onResetSelectedMediaToFrame={noop}
              onAudioLevels={noop} readOnly />
          </div>
        </div>
      </div>
      <div className="export-preview-transport">
        <button type="button" className="pp-btn" disabled={busy || duration <= 0} onClick={() => {
          if (currentTime.current >= duration) setPosition(0);
          setPlaying(!playing);
        }}>{playing ? 'Pause preview' : 'Play preview'}</button>
        <input className="pp-slider" type="range" min="0" max={duration} step="any" value={time}
          aria-label="Export preview position" disabled={busy || duration <= 0} onChange={event => setPosition(Number(event.target.value))} />
        <output>{time.toFixed(1)} / {duration.toFixed(1)} s</output>
      </div>
    </section>
  );
}
