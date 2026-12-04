import React, { useState, useRef, useEffect } from 'react';
import { ElementType, type Track } from '../../types';
import { ASSET_DRAG_ID } from '../../constants';
import MonitorTransport from '../ui/MonitorTransport';
import { readVideoFrameRate } from '../../utils/exportQuality';

export interface SourceClip {
    name: string;
    type: ElementType;
    src: string;
    assetId?: string;
    duration?: number;
    hasAudio?: boolean;
    cue?: { time: number };
}

export interface SourceRange { start: number; end: number }
export interface SourcePlacement {
    mode: 'insert' | 'overwrite';
    videoTrack?: number | null;
    audioTrack?: number | null;
}

interface SourceMonitorPanelProps {
    clip?: SourceClip | null;
    tracks: Track[];
    onInsertToTimeline?: (clip: SourceClip, range: SourceRange | undefined, placement: SourcePlacement) => void;
    onDropAsset?: (assetId: string) => void;
}

const SourceMonitorPanel: React.FC<SourceMonitorPanelProps> = ({ clip, tracks, onInsertToTimeline, onDropAsset }) => {
    const [monitorZoom, setMonitorZoom] = useState('fit');
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [nativeDuration, setDuration] = useState(0);
    const duration = nativeDuration || clip?.duration || 0;
    const [failed, setFailed] = useState(false);
    const [inPoint, setInPoint] = useState<number | null>(null);
    const [videoTrack, setVideoTrack] = useState('auto');
    const [audioTrack, setAudioTrack] = useState('auto');
    const [outPoint, setOutPoint] = useState<number | null>(null);
    const [assetOver, setAssetOver] = useState(false);
    const [cadence, setCadence] = useState<{ src: string; fps: number }>();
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

    const lastCue = useRef<SourceClip['cue']>(undefined);
    useEffect(() => {
        if (!clip?.cue || lastCue.current === clip.cue || !duration ||
            !(videoRef.current || audioRef.current)?.readyState) return;
        lastCue.current = clip.cue;
        handleSeek(clip.cue.time);
        setInPoint(null);
        setOutPoint(null);
    }, [clip?.cue, duration, nativeDuration]);

    const isVideo = clip?.type === ElementType.VIDEO;
    const isAudio = clip?.type === ElementType.AUDIO;
    const isImage = clip?.type === ElementType.IMAGE;
    const videoSrc = isVideo ? clip?.src : undefined;
    useEffect(() => {
        if (!videoSrc) return;
        let active = true;
        void readVideoFrameRate(videoSrc).catch(() => 0).then(fps => {
            if (active) setCadence({ src: videoSrc, fps: fps || 30 });
        });
        return () => { active = false; };
    }, [videoSrc]);
    const sourceFps = cadence?.src === videoSrc ? cadence?.fps : undefined;
    const scale = monitorZoom === 'fit' ? 1 : Number(monitorZoom) / 100;
    const zoomStyle = { transform: `scale(${scale})` };

    const hasVideo = isVideo || isImage;
    const hasAudio = isAudio || (isVideo && clip?.hasAudio !== false);
    const canPlace = !!clip?.assetId && !failed && (isImage || duration > 0) &&
        (hasVideo && videoTrack !== 'none' || hasAudio && audioTrack !== 'none');
    const patchTrack = (value: string) => value === 'auto' ? undefined : value === 'none' ? null : Number(value);
    const place = (mode: SourcePlacement['mode']) => {
        if (!clip || !canPlace) return;
        const range = inPoint !== null || outPoint !== null ? { start: inPoint ?? 0, end: outPoint ?? duration } : undefined;
        onInsertToTimeline?.(clip, range, {
            mode,
            videoTrack: hasVideo ? patchTrack(videoTrack) : null,
            audioTrack: hasAudio ? patchTrack(audioTrack) : null
        });
    };
    const validIn = currentTime < (outPoint ?? duration);
    const validOut = currentTime > (inPoint ?? 0);
    const acceptAsset = (event: React.DragEvent) => {
        if (!onDropAsset || !event.dataTransfer.types.includes(ASSET_DRAG_ID)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setAssetOver(true);
    };
    const trackSelect = (type: 'video' | 'audio', value: string, change: (value: string) => void) => (
        <label className="source-target">
            {type === 'video' ? 'Video' : 'Audio'}
            <select value={value} aria-label={type === 'video' ? 'Source video track' : 'Source audio track'}
                onChange={event => change(event.target.value)}>
                <option value="auto">First unlocked</option>
                <option value="none">Skip</option>
                {tracks.filter(track => track.type === type || type === 'video' && track.type === 'overlay').map(track =>
                    <option key={track.id} value={track.id} disabled={track.isLocked}>{track.name}</option>)}
            </select>
        </label>
    );

    return (
        <div className="source-monitor relative flex flex-1 flex-col overflow-x-hidden overflow-y-auto bg-pp-darkest transition-colors h-full w-full"
            role="group" aria-label="Source controls" tabIndex={0}
            data-asset-over={assetOver}
            onDragEnter={acceptAsset}
            onDragOver={acceptAsset}
            onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAssetOver(false);
            }}
            onDrop={event => {
                setAssetOver(false);
                const id = event.dataTransfer.getData(ASSET_DRAG_ID);
                if (!id || !onDropAsset) return;
                event.preventDefault();
                onDropAsset(id);
            }}
            onKeyDown={event => {
                if (!clip || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
                    (event.target as HTMLElement).closest('select')) return;
                const key = event.key.toLowerCase();
                if (!['i', 'o', ',', '.', ' '].includes(key)) return;
                if (key === ' ' && (event.target as HTMLElement).closest('button, input')) return;
                event.preventDefault();
                event.stopPropagation();
                if (key === 'i' && validIn) setInPoint(currentTime);
                if (key === 'o' && validOut) setOutPoint(currentTime);
                if (key === ',' || key === '.') place(key === ',' ? 'insert' : 'overwrite');
                if (key === ' ' && duration > 0 && !failed) togglePlay();
            }}>
            {/* Preview area */}
            <div className="source-preview flex flex-1 w-full items-center justify-center overflow-hidden">
                {!clip ? (
                    <div className="source-empty text-pp-text-dim text-[11px]"
                        style={{ width: '80%', aspectRatio: '16/9', maxHeight: '100%' }}
                    >
                        <span>{onDropAsset ? 'Select a project asset or drop it here to preview it.' : 'Select media in your project to preview it.'}</span>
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
                frameRate={sourceFps}
                frameStepDisabled={isVideo && sourceFps === undefined}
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
            />
            {clip && !failed && duration > 0 && (
                <div className="flex shrink-0 flex-wrap items-center gap-1 border-t border-pp-border px-3 py-1 text-xs">
                    {duration > 0 && <>
                        <button type="button" className="pp-btn" disabled={!validIn}
                            onClick={() => setInPoint(currentTime)}>Mark in</button>
                        <button type="button" className="pp-btn" disabled={!validOut}
                            onClick={() => setOutPoint(currentTime)}>Mark out</button>
                        {(inPoint !== null || outPoint !== null) && <>
                            <output className="text-pp-text-dim">{(inPoint ?? 0).toFixed(2)}–{(outPoint ?? duration).toFixed(2)}s</output>
                            <button type="button" className="pp-btn" onClick={() => { setInPoint(null); setOutPoint(null); }}>Clear range</button>
                        </>}
                    </>}
                </div>
            )}
            {clip && !failed && (duration > 0 || isImage) && onInsertToTimeline && (
                <div className="source-placement">
                    <div className="source-targets">
                        {hasVideo && trackSelect('video', videoTrack, setVideoTrack)}
                        {hasAudio && trackSelect('audio', audioTrack, setAudioTrack)}
                    </div>
                    <div className="source-edit-actions">
                        <button type="button" className="pp-btn" disabled={!canPlace}
                            data-tip="Shift later clips to make room (,)" onClick={() => place('insert')}>Insert</button>
                        <button type="button" className="pp-btn" disabled={!canPlace}
                            data-tip="Replace the destination range (.)" onClick={() => place('overwrite')}>Overwrite</button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default SourceMonitorPanel;
