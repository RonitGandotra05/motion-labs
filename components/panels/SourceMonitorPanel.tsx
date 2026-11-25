import React, { useState, useRef, useEffect } from 'react';
import { ElementType } from '../../types';
import MonitorTransport from '../ui/MonitorTransport';

export interface SourceClip {
    name: string;
    type: ElementType;
    src: string;
    assetId?: string;
    duration?: number;
}

export interface SourceRange { start: number; end: number }

interface SourceMonitorPanelProps {
    clip?: SourceClip | null;
    onInsertToTimeline?: (clip: SourceClip, range?: SourceRange) => void;
}

const SourceMonitorPanel: React.FC<SourceMonitorPanelProps> = ({ clip, onInsertToTimeline }) => {
    const [monitorZoom, setMonitorZoom] = useState('fit');
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [nativeDuration, setDuration] = useState(0);
    const duration = nativeDuration || clip?.duration || 0;
    const [failed, setFailed] = useState(false);
    const [inPoint, setInPoint] = useState<number | null>(null);
    const [outPoint, setOutPoint] = useState<number | null>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);

    // Reset state when clip changes
    useEffect(() => {
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setFailed(false);
        setInPoint(null);
        setOutPoint(null);
    }, [clip?.src]);

    const togglePlay = () => {
        const media = videoRef.current || audioRef.current;
        if (!media) return;
        if (!media.paused) media.pause();
        else void media.play().catch(() => setFailed(true));
    };

    const handleTimeUpdate = () => {
        const media = videoRef.current || audioRef.current;
        if (media) setCurrentTime(media.currentTime);
    };

    const handleLoadedMetadata = () => {
        const media = videoRef.current || audioRef.current;
        if (media && Number.isFinite(media.duration)) setDuration(media.duration);
    };

    const handleEnded = () => {
        setIsPlaying(false);
    };

    const handleSeek = (time: number) => {
        const media = videoRef.current || audioRef.current;
        if (!media) return;
        media.currentTime = Math.max(0, Math.min(duration, time));
        setCurrentTime(media.currentTime);
    };

    const isVideo = clip?.type === ElementType.VIDEO;
    const isAudio = clip?.type === ElementType.AUDIO;
    const isImage = clip?.type === ElementType.IMAGE;
    const scale = monitorZoom === 'fit' ? 1 : Number(monitorZoom) / 100;
    const zoomStyle = { transform: `scale(${scale})` };

    return (
        <div className="source-monitor relative flex flex-1 flex-col overflow-hidden bg-pp-darkest transition-colors h-full w-full">
            {/* Preview area */}
            <div className="flex flex-1 w-full items-center justify-center overflow-hidden p-4 min-h-0">
                {!clip ? (
                    <div className="source-empty text-pp-text-dim text-[11px]"
                        style={{ width: '80%', aspectRatio: '16/9', maxHeight: '100%' }}
                    >
                        <span>Select media in your project to preview it before adding it to the timeline.</span>
                    </div>
                ) : failed ? (
                    <p role="status" className="text-sm text-pp-text-dim">This source could not be played.</p>
                ) : isVideo ? (
                    <video
                        key={clip.src}
                        ref={videoRef}
                        src={clip.src}
                        className="max-w-full max-h-full bg-black"
                        style={zoomStyle}
                        onTimeUpdate={handleTimeUpdate}
                        onLoadedMetadata={handleLoadedMetadata}
                        onDurationChange={handleLoadedMetadata}
                        onPlay={() => setIsPlaying(true)}
                        onPause={handleEnded}
                        onEnded={handleEnded}
                        onError={() => setFailed(true)}
                        playsInline
                    />
                ) : isAudio ? (
                    <div className="flex flex-col items-center justify-center bg-black text-pp-text-dim"
                        style={{ width: '80%', aspectRatio: '16/9', maxHeight: '100%' }}
                    >
                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mb-3 text-gray-500">
                            <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                        </svg>
                        <span className="text-[11px] text-gray-400">{clip.name}</span>
                        <audio
                            key={clip.src}
                            ref={audioRef}
                            src={clip.src}
                            onTimeUpdate={handleTimeUpdate}
                            onLoadedMetadata={handleLoadedMetadata}
                        onDurationChange={handleLoadedMetadata}
                            onPlay={() => setIsPlaying(true)}
                        onPause={handleEnded}
                        onEnded={handleEnded}
                        onError={() => setFailed(true)}
                        />
                    </div>
                ) : isImage ? (
                    <img src={clip.src} className="max-w-full max-h-full object-contain" style={zoomStyle} onError={() => setFailed(true)} alt={clip.name} />
                ) : (
                    <div className="text-pp-text-dim text-[11px]">Unsupported format</div>
                )}
            </div>

            <MonitorTransport
                currentTime={currentTime}
                duration={duration}
                isPlaying={isPlaying}
                onSeek={handleSeek}
                onTogglePlay={togglePlay}
                disabled={!duration || failed || isImage}
                stepAmount={1 / 30}
                leftControls={clip && !isAudio && !failed && (
                    <select
                        aria-label="Source zoom"
                        value={monitorZoom}
                        onChange={(e) => setMonitorZoom(e.target.value)}
                        className="bg-pp-dark border border-pp-border rounded px-2 py-0.5 text-[11px] text-pp-text outline-none cursor-pointer"
                    >
                        <option value="fit" className="bg-pp-menu-bg">Fit</option>
                        <option value="50" className="bg-pp-menu-bg">50%</option>
                        <option value="200" className="bg-pp-menu-bg">200%</option>
                    </select>
                )}
                rightControls={clip && !failed && onInsertToTimeline && (
                    <button type="button" disabled={!isImage && !duration} onClick={() => onInsertToTimeline(clip,
                      inPoint !== null || outPoint !== null ? { start: inPoint ?? 0, end: outPoint ?? duration } : undefined)}
                      className="pp-btn whitespace-nowrap">Add to timeline</button>
                )}
            />
            {duration > 0 && !failed && (
                <div className="flex flex-wrap items-center gap-1 border-t border-pp-border px-3 py-1 text-xs">
                    <button type="button" className="pp-btn" disabled={currentTime >= (outPoint ?? duration)}
                      onClick={() => setInPoint(currentTime)}>Mark in</button>
                    <button type="button" className="pp-btn" disabled={currentTime <= (inPoint ?? 0)}
                      onClick={() => setOutPoint(currentTime)}>Mark out</button>
                    {(inPoint !== null || outPoint !== null) && <>
                      <output className="text-pp-text-dim">{(inPoint ?? 0).toFixed(2)}–{(outPoint ?? duration).toFixed(2)}s</output>
                      <button type="button" className="pp-btn" onClick={() => { setInPoint(null); setOutPoint(null); }}>Clear range</button>
                    </>}
                </div>
            )}
        </div>
    );
};

export default SourceMonitorPanel;
