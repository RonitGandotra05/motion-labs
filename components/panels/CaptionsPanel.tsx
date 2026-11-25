import { useId, useState } from 'react';
import type { EditorElement, Track } from '../../types';
import { formatSrt, parseSrt, type CaptionCue } from '../../utils/captions';

interface CaptionsPanelProps {
  tracks: Track[];
  elements: EditorElement[];
  selectedId: string | null;
  onImport: (cues: CaptionCue[], fileName: string) => void;
  onAdd: (trackId?: number) => void;
  onSelect: (clip: EditorElement) => void;
}

export default function CaptionsPanel({ tracks, elements, selectedId, onImport, onAdd, onSelect }: CaptionsPanelProps) {
  const input = useId();
  const [requestedTrack, setRequestedTrack] = useState<number>();
  const [status, setStatus] = useState('');
  const captionTracks = tracks.filter(track => track.type === 'caption');
  const track = captionTracks.find(track => track.id === requestedTrack) ?? captionTracks.at(-1);
  const cues = elements.filter(clip => clip.trackId === track?.id && clip.props.isCaption).sort((a, b) => a.startTime - b.startTime);
  const output = () => {
    const srt = formatSrt(cues.map(clip => ({ start: clip.startTime, end: clip.startTime + clip.duration, text: clip.props.text ?? '' })));
    if (!srt) return;
    const url = URL.createObjectURL(new Blob([srt], { type: 'application/x-subrip;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${(track?.name ?? 'Captions').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Captions'}.srt`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  return (
    <section aria-label="Caption tools" className="caption-panel">
      <div className="caption-actions">
        <label htmlFor={input} className="pp-btn caption-import">Import SRT</label>
        <input id={input} className="sr-only" type="file" accept=".srt,application/x-subrip" onChange={async event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          try {
            const captions = parseSrt(await file.text());
            onImport(captions, file.name);
            setRequestedTrack(undefined);
            setStatus(`Imported ${captions.length} ${captions.length === 1 ? 'caption' : 'captions'}.`);
          } catch (error) {
            setStatus(error instanceof Error ? error.message : 'Subtitle import failed.');
          }
        }} />
        <button type="button" className="pp-btn" disabled={track?.isLocked} onClick={() => onAdd(track?.id)}>Add caption</button>
        <button type="button" className="pp-btn" disabled={!cues.some(clip => clip.props.text?.trim())} onClick={output}>Export SRT</button>
      </div>
      {captionTracks.length > 1 && <label className="source-target">
        Caption track
        <select value={track?.id} onChange={event => setRequestedTrack(Number(event.target.value))}>
          {captionTracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}
        </select>
      </label>}
      {status && <p role="status" className="text-pp-text-dim">{status}</p>}
      {!track && <p className="text-pp-text-dim">Import subtitles or add a caption at the playhead.</p>}
      {cues.length > 0 && <ol className="caption-list">
        {cues.map(clip => <li key={clip.id}>
          <button type="button" aria-pressed={clip.id === selectedId} onClick={() => onSelect(clip)}>
            <time>{clip.startTime.toFixed(2)}s</time>
            <span>{clip.props.text || 'Empty caption'}</span>
          </button>
        </li>)}
      </ol>}
    </section>
  );
}
