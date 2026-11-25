import React from 'react';
import { EditorElement, Track, ElementType } from '../../types';
import { TIMELINE_TRACK_HEADER_WIDTH } from '../../constants';
import Waveform from './Waveform';

interface TimelineTrackProps {
  trackHeaderWidth?: number;
  waveformScale: number;
  viewportStart: number;
  viewportWidth: number;
  selectedElementIds?: string[];
  track: Track;
  elements: EditorElement[];
  pixelsPerSecond: number;
  selectedElementId: string | null;
  onElementInteraction: (e: React.MouseEvent | React.TouchEvent, type: 'MOVE' | 'RESIZE_L' | 'RESIZE_R', elementId: string) => void;
  onDeleteTrack?: (trackId: number) => void;
  onUpdateTrack?: (trackId: number, updates: Partial<Track>) => void;
  trackCount?: number;
  trackLabel?: string; // V1, V2, A1, A2 etc.
}

const TimelineTrack: React.FC<TimelineTrackProps> = ({
  track,
  viewportStart,
  waveformScale,
  viewportWidth,
  elements,
  pixelsPerSecond,
  selectedElementId,
  onElementInteraction,
  onDeleteTrack,
  onUpdateTrack,
  trackCount = 1,
  selectedElementIds = [],
  trackLabel,
  trackHeaderWidth = TIMELINE_TRACK_HEADER_WIDTH
}) => {
  const isAudioTrack = track.type === 'audio';
  const label = trackLabel || track.name;

  const getDisplayName = () => track.name;

  const getClipClass = (type: ElementType) => {
    switch (type) {
      case ElementType.VIDEO: return 'pp-clip-video';
      case ElementType.AUDIO: return 'pp-clip-audio';
      case ElementType.TEXT: return 'pp-clip-text';
      case ElementType.IMAGE: return 'pp-clip-image';
      case ElementType.LEGACY_HTML: return 'pp-clip-text';
      case ElementType.ADJUSTMENT: return 'bg-gradient-to-b from-orange-400 to-orange-500 border border-white/10';
      default: return 'pp-clip-video';
    }
  };

  return (
    <div className={`flex border-b border-black/40 relative group/track ${isAudioTrack ? 'h-[58px]' : 'h-[40px]'}`} style={{ background: 'var(--pp-bg-dark)' }}>
      {/* Track Header - Premiere Pro style */}
      <div
        className="pp-track-header flex-shrink-0 flex items-center z-10 select-none group/header sticky left-0 bg-[var(--pp-bg-darkest)] border-r border-[var(--pp-border)]"
        style={{ width: `${trackHeaderWidth}px` }}
      >

        <span className="w-7 shrink-0 text-center text-[10px] font-semibold text-pp-text-dim" aria-label={track.name}>{label}</span>

        {/* Lock & Targeting Col */}
        <div className="track-lock flex items-center w-[25px] border-r border-[var(--pp-border)] h-full justify-center px-1 gap-1 shrink-0">
          {/* Lock icon - Premiere Pro padlock style */}
          <button
            className={`pp-icon-btn w-[16px] h-[16px] flex-shrink-0 flex items-center justify-center ${track.isLocked ? 'text-[#e8b84a]' : 'text-gray-500 hover:text-gray-300'}`}
            aria-label={`Lock ${label}`} aria-pressed={track.isLocked}
            data-tip={track.isLocked ? 'Unlock Track' : 'Lock Track'}
            onClick={() => onUpdateTrack?.(track.id, { isLocked: !track.isLocked })}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              {track.isLocked ? (
                <>
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </>
              ) : (
                <>
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                </>
              )}
            </svg>
          </button>

        </div>

        {/* Toggles Col (Eye for V, M/S/Mic for A) */}
        <div className="track-toggles flex items-center flex-1 px-2 h-full gap-2 overflow-hidden shrink-0">
          {!isAudioTrack ? (
            <>
              {/* Video: Speaker icon for track monitor */}
              {track.type !== 'caption' && <button
                className={`flex-shrink-0 flex items-center justify-center w-[16px] h-[16px] ${track.isMuted ? 'text-[#e84a4a]' : 'text-gray-500 hover:text-white'}`}
                aria-label={`Mute ${label}`} aria-pressed={!!track.isMuted}
                data-tip={track.isMuted ? 'Unmute Track' : 'Mute Track'}
                onClick={() => onUpdateTrack?.(track.id, { isMuted: !track.isMuted })}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  {track.isMuted ? (
                    <>
                      <rect x="2" y="6" width="6" height="12" rx="1" />
                      <path d="M8 6l6-4v20l-6-4" />
                      <line x1="18" y1="9" x2="24" y2="15" />
                      <line x1="24" y1="9" x2="18" y2="15" />
                    </>
                  ) : (
                    <>
                      <rect x="2" y="6" width="6" height="12" rx="1" />
                      <path d="M8 6l6-4v20l-6-4" />
                    </>
                  )}
                </svg>
              </button>}
              {/* Video Eye Icon */}
              <button
                className={`flex-shrink-0 flex items-center justify-center w-[16px] h-[16px] ${track.isVisible ? 'text-gray-400 hover:text-white' : 'text-[var(--pp-border)] hover:text-gray-500'}`}
                aria-label={`Hide ${label}`} aria-pressed={!track.isVisible}
                data-tip={track.isVisible ? 'Hide Track' : 'Show Track'}
                onClick={() => onUpdateTrack?.(track.id, { isVisible: !track.isVisible })}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  {track.isVisible ? (
                    <>
                      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                      <circle cx="12" cy="12" r="3" />
                    </>
                  ) : (
                    <>
                      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                      <line x1="1" y1="1" x2="23" y2="23" />
                    </>
                  )}
                </svg>
              </button>
              {/* Track Name */}
              <span className="text-[11px] font-medium text-gray-300 truncate">
                {getDisplayName()}
              </span>
            </>
          ) : (
            <>
              {/* Audio M/S/Mic */}
              <button
                className={`w-[16px] h-[16px] bg-transparent border rounded-[1px] flex items-center justify-center text-[9px] font-bold pb-[1px] flex-shrink-0 ${track.isMuted ? 'border-[#e84a4a] text-[#e84a4a] bg-[#e84a4a]/20' : 'border-gray-600 text-gray-500 hover:text-white'}`}
                aria-label={`Mute ${label}`} aria-pressed={!!track.isMuted}
                data-tip={track.isMuted ? 'Unmute audio track' : 'Mute audio track'}
                onClick={() => onUpdateTrack?.(track.id, { isMuted: !track.isMuted })}
              >
                M
              </button>
              <button
                className={`w-[16px] h-[16px] bg-transparent border rounded-[1px] flex items-center justify-center text-[9px] font-bold pb-[1px] flex-shrink-0 ${track.isSoloed ? 'border-[#e8d44a] text-[#e8d44a] bg-[#e8d44a]/20' : 'border-gray-600 text-gray-500 hover:text-white'}`}
                aria-label={`Solo ${label}`} aria-pressed={!!track.isSoloed}
                data-tip={track.isSoloed ? 'Unsolo audio track' : 'Solo audio track'}
                onClick={() => onUpdateTrack?.(track.id, { isSoloed: !track.isSoloed })}
              >
                S
              </button>
              {/* Track Name */}
              <span className="text-[11px] font-medium text-gray-300 truncate ml-1">
                {getDisplayName()}
              </span>
            </>
          )}
        </div>

        {onDeleteTrack && (
          <button
            type="button"
            onClick={() => onDeleteTrack(track.id)}
            aria-label={`Delete ${label} track`}
            disabled={track.isLocked || trackCount <= 1}
            className="mr-2 flex h-[18px] w-[18px] flex-shrink-0 items-center justify-center rounded text-gray-500 transition hover:bg-white/5 hover:text-red-400"
            data-tip={`Delete ${getDisplayName()} track`}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 6h18" />
              <path d="M8 6V4h8v2" />
              <path d="M19 6v14H5V6" />
              <path d="M10 11v6" />
              <path d="M14 11v6" />
            </svg>
          </button>
        )}
      </div>

      {/* Track Content (Timeline) */}
      <div className={`timeline-track-lane flex-grow relative h-full overflow-hidden ${!track.isVisible ? 'opacity-30' : ''}`} style={{ background: isAudioTrack ? 'rgb(var(--color-accent) / .04)' : 'var(--pp-bg-medium)' }}>
        {elements.filter(el => el.trackId === track.id).map((el) => {
          const left = el.startTime * pixelsPerSecond;
          const width = el.duration * pixelsPerSecond;
          const visibleStart = Math.max(0, viewportStart - left);
          const visibleWidth = Math.max(0, Math.min(width, viewportStart + viewportWidth - left) - visibleStart);
          if (visibleWidth <= 0) return null;
          const isSelected = selectedElementId === el.id || selectedElementIds.includes(el.id);

          return (
            <div
              key={el.id}
              data-clip-id={el.id}
              className={`absolute top-[2px] bottom-[2px] rounded-[2px] cursor-grab active:cursor-grabbing select-none overflow-hidden text-[10px] flex items-center px-1.5 whitespace-nowrap
                ${el.props.isCaption ? 'caption-clip' : getClipClass(el.type)}
                ${isSelected ? 'ring-2 ring-white ring-opacity-80 z-10 brightness-110' : 'hover:brightness-110'}
              `}
              style={{ left: `${left}px`, width: `${width}px` }}
              onMouseDown={(e) => onElementInteraction(e, 'MOVE', el.id)}
              onTouchStart={(e) => onElementInteraction(e, 'MOVE', el.id)}
            >
              {/* Audio Waveform - Render the actual visible source section for audio lanes */}
              {isAudioTrack && (el.type === ElementType.AUDIO || el.type === ElementType.VIDEO) && el.props.src && (
                <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden bg-[#35c794]">
                  <div className="absolute inset-x-0 top-0 h-px bg-white/14" />
                  <div className="absolute inset-x-0 bottom-0 h-px bg-black/18" />
                  <Waveform
                    audioUrl={el.props.src}
                    clipDuration={el.duration}
                    mediaOffset={el.mediaOffset}
                    pixelsPerSecond={pixelsPerSecond}
                    visibleStart={visibleStart}
                    visibleWidth={visibleWidth}
                    playbackRate={el.props.playbackRate}
                    isReversed={el.props.isReversed}
                    isFreezeFrame={el.props.isFreezeFrame}
                    scale={waveformScale}
                    color="rgba(6, 76, 60, 0.62)"
                  />
                </div>
              )}

              {/* Clip name */}
              <span className="truncate pointer-events-none relative z-10 text-white/90 font-medium drop-shadow-[0_1px_2px_rgba(0,0,0,0.5)]">
                {el.name}
              </span>

              {/* Clip color label indicator */}
              {el.clipColor && el.clipColor !== 'none' && (
                <div
                  className="absolute bottom-0 left-0 right-0 h-[3px]"
                  style={{ backgroundColor: el.clipColor }}
                />
              )}

              {/* Resize handles */}
              {!track.isLocked && (
                <>
                  <div
                    data-trim-edge="left"
                    className={`absolute left-0 top-0 bottom-0 w-[5px] ${isSelected ? 'bg-white/20' : ''} hover:bg-white/50 cursor-ew-resize z-20`}
                    onMouseDown={(e) => onElementInteraction(e, 'RESIZE_L', el.id)}
                    onTouchStart={(e) => onElementInteraction(e, 'RESIZE_L', el.id)}
                  />
                  <div
                    data-trim-edge="right"
                    className={`absolute right-0 top-0 bottom-0 w-[5px] ${isSelected ? 'bg-white/20' : ''} hover:bg-white/50 cursor-ew-resize z-20`}
                    onMouseDown={(e) => onElementInteraction(e, 'RESIZE_R', el.id)}
                    onTouchStart={(e) => onElementInteraction(e, 'RESIZE_R', el.id)}
                  />
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default React.memo(TimelineTrack);
