import React from 'react';
import { PauseIcon, PlayIcon } from './Icons';

interface MonitorTransportProps {
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  onSeek: (time: number) => void;
  onTogglePlay: () => void;
  leftControls?: React.ReactNode;
  rightControls?: React.ReactNode;
  disabled?: boolean;
  frameRate?: number;
  frameStepDisabled?: boolean;
}

const formatTimecode = (time: number, fps: number) => {
  if (!Number.isFinite(time) || time < 0) return '00:00:00:00';
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor((time % 3600) / 60);
  const seconds = Math.floor(time % 60);
  const frames = Math.min(Math.ceil(fps) - 1, Math.floor((time % 1) * fps + 0.0001));
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
};

const clampTime = (time: number, duration: number) => Math.max(0, Math.min(duration || 0, time));

const MonitorTransport: React.FC<MonitorTransportProps> = ({
  currentTime,
  duration,
  isPlaying,
  onSeek,
  onTogglePlay,
  leftControls,
  rightControls,
  disabled = false,
  frameRate = 30,
  frameStepDisabled = false
}) => {
  const safeDuration = Math.max(duration || 0, 0.01);
  const progress = Math.min(100, (currentTime / safeDuration) * 100);

  return (
    <div className="monitor-transport flex-shrink-0 border-t border-black/30 bg-pp-dark px-4 pb-2 pt-1.5">
      <div className="monitor-meta mb-1.5 flex items-center justify-between text-[11px] font-mono leading-none">
        <div className="flex min-w-0 items-center gap-3">
          <span className="pp-timecode text-pp-timecode">{formatTimecode(currentTime, frameRate)}</span>
          {leftControls}
        </div>
        <div className="flex min-w-0 items-center gap-3">
          {rightControls}
          <span className="monitor-duration pp-timecode text-pp-timecode">{formatTimecode(duration, frameRate)}</span>
        </div>
      </div>

      <div className="mb-1.5">
        <div className="relative h-4">
          <div
            className="pointer-events-none absolute inset-x-0 top-0 h-2 rounded-sm border border-[var(--pp-bg-medium)] bg-pp-darkest"
            style={{
              backgroundImage:
                'repeating-linear-gradient(to right, rgba(120,120,120,0.45) 0 1px, transparent 1px 10px)'
            }}
          />
          <div className="pointer-events-none absolute inset-x-0 top-[7px] h-px bg-pp-border" />
          <div
            className="pointer-events-none absolute left-0 top-0 h-2 rounded-sm bg-pp-accent"
            style={{ width: `${progress}%` }}
          />
          <input
            aria-label="Playback position"
            type="range"
            min="0"
            max={safeDuration}
            step="0.01"
            value={Math.min(currentTime, safeDuration)}
            onChange={(e) => onSeek(Number(e.target.value))}
            disabled={disabled}
            className="pp-monitor-range absolute inset-x-0 top-[-2px] z-10 h-4 w-full cursor-pointer appearance-none bg-transparent outline-none disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>
      </div>

      <div className="flex items-center justify-center gap-1">
        <button type="button" onClick={() => onSeek(0)} className="pp-transport-btn" disabled={disabled} aria-label="Go to start" data-tip="Go to Start">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 5h2v14H5zM19 5v14l-10-7z" /></svg>
        </button>
        <button type="button" onClick={() => onSeek(clampTime(currentTime - 1 / frameRate, duration))} className="pp-transport-btn" disabled={disabled || frameStepDisabled} aria-label="Previous frame" data-tip="Step Back">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 5v14L7 12z" /></svg>
        </button>
        <button type="button" onClick={onTogglePlay} aria-label={isPlaying ? 'Pause' : 'Play'} className="transport-play pp-transport-btn h-8 w-8" disabled={disabled} data-tip={isPlaying ? 'Pause' : 'Play'}>
          {isPlaying ? <PauseIcon className="h-3.5 w-3.5" /> : <PlayIcon className="h-3.5 w-3.5" />}
        </button>
        <button type="button" onClick={() => onSeek(clampTime(currentTime + 1 / frameRate, duration))} className="pp-transport-btn" disabled={disabled || frameStepDisabled} aria-label="Next frame" data-tip="Step Forward">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l10 7-10 7z" /></svg>
        </button>
        <button type="button" onClick={() => onSeek(duration)} className="pp-transport-btn" disabled={disabled} aria-label="Go to end" data-tip="Go to End">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M17 5h2v14h-2zM5 5l10 7-10 7z" /></svg>
        </button>
      </div>
    </div>
  );
};

export default MonitorTransport;
