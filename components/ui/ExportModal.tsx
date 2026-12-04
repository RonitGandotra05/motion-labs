import React, { useEffect, useState, useMemo, useRef } from 'react';
import useDialog from './useDialog';
import ExportPreview from '../preview/ExportPreview';
import { audibleSource } from '../../utils/mediaTiming';
import { audioExportCodecs } from '../../utils/audioExportPlan';
import { isStillClip, youtubeResolution } from '../../utils/videoExportPlan';
import { dominantFrameRate, effectiveFrameRate, qualityBitrate, readVideoFrameRate, supportedFrameRates, type ExportProfile } from '../../utils/exportQuality';
import { DownloadIcon, MusicIcon, VideoIcon } from './Icons';
import {
    ExportFormatOption,
    ExportOptions,
    ExportPreset,
    ExportAudioFormatOption,
    checkVideoExport,
    getExportDimensions,
    getSupportedAudioFormats
} from '../../utils/exportVideo';
import { EditorElement, ElementType, Track } from '../../types';

interface ExportModalProps {
    isOpen: boolean;
    onClose: () => void;
    onExport: (options: ExportOptions) => Promise<void>;
    duration: number;
    aspectRatio: string;
    formats: ExportFormatOption[];
    audioFormats?: ExportAudioFormatOption[];
    presets: ExportPreset[];
    isExporting: boolean;
    progress: number;
    onCancelExport: () => void;
    elements?: EditorElement[];
    tracks?: Track[];
    initialExportType?: 'video' | 'audio';
}

const ExportModal: React.FC<ExportModalProps> = ({
    isOpen,
    onClose,
    onExport,
    duration,
    aspectRatio,
    formats,
    audioFormats,
    presets,
    isExporting,
    progress,
    onCancelExport,
    elements = [],
    tracks = [],
    initialExportType
}) => {
    const dialogRef = useDialog(isOpen, onClose, !isExporting);
    const availableAudioFormats = useMemo(
        () => (audioFormats && audioFormats.length > 0 ? audioFormats : getSupportedAudioFormats()),
        [audioFormats]
    );

    const includesAudio = elements.some(clip => audibleSource(clip, tracks));
    const hasVisualElements = useMemo(() => {
        return elements.some(el =>
            el.type === ElementType.VIDEO ||
            el.type === ElementType.IMAGE ||
            el.type === ElementType.TEXT ||
            el.type === ElementType.SHAPE ||
            el.type === ElementType.LEGACY_HTML ||
            el.type === ElementType.ADJUSTMENT
        );
    }, [elements]);

    const hasAudioElements = useMemo(() => {
        return elements.some(el =>
            el.type === ElementType.AUDIO ||
            (el.type === ElementType.VIDEO && !el.props.isMuted)
        );
    }, [elements]);

    const isAudioOnly = !hasVisualElements && hasAudioElements;
    const isVideoOnly = hasVisualElements && !hasAudioElements;
    const isEmptyTimeline = elements.length === 0;

    const [exportMediaType, setExportMediaType] = useState<'video' | 'audio'>('video');
    const [filename, setFilename] = useState(`project_${new Date().toISOString().slice(0, 10)}`);

    // Video options
    const [includeCaptions, setIncludeCaptions] = useState(true);
    const [copySource, setCopySource] = useState(false);
    const [profile, setProfile] = useState<ExportProfile>('quality');
    const [frameRate, setFrameRate] = useState<number | 'auto'>('auto');
    const [presetId, setPresetId] = useState<ExportPreset['id']>('full-hd');
    const [formatMimeType, setFormatMimeType] = useState(formats[0]?.mimeType || 'video/webm');
    const [automaticFormat, setAutomaticFormat] = useState(false);
    const selectedPreset = presets.find((preset) => preset.id === presetId) || presets[0];
    const outputAspect = profile === 'instagram' ? '9:16' : aspectRatio;
    const dimensions = getExportDimensions(outputAspect, selectedPreset?.id ?? 'uhd-4k');
    const videoClips = useMemo(() => elements.filter(clip => clip.type === ElementType.VIDEO &&
        !clip.props.isFreezeFrame && tracks.find(track => track.id === clip.trackId)?.isVisible !== false), [elements, tracks]);
    const videoSources = useMemo(() => [...new Set(videoClips.flatMap(clip => clip.props.src ? [clip.props.src] : []))], [videoClips]);
    const [analysis, setAnalysis] = useState<{ sources: string[]; rates: Record<string, number> }>();
    useEffect(() => {
        if (!isOpen || exportMediaType !== 'video' || videoSources.length === 0) return;
        let active = true;
        const inspect = async () => {
            const rates: Record<string, number> = {};
            for (const source of videoSources) {
                if (!active) return;
                rates[source] = await readVideoFrameRate(source).catch(() => 0);
            }
            if (active) setAnalysis({ sources: videoSources, rates });
        };
        void inspect();
        return () => { active = false; };
    }, [isOpen, exportMediaType, videoSources]);
    const analyzing = videoSources.length > 0 && analysis?.sources !== videoSources;
    const rates = analysis?.sources === videoSources ? analysis.rates : {};
    const dominant = dominantFrameRate(videoClips, rates);
    const matchedFps = Math.max(1, Math.min(60, dominant || 30));
    const fps = frameRate === 'auto' ? (profile === 'instagram' ? 30 : matchedFps) : frameRate;
    const videoBitrate = selectedPreset ? qualityBitrate(profile, selectedPreset, fps) : 45;
    const embeddedAudioBitrate = profile === 'instagram' ? 128_000 : profile === 'youtube' ? 384_000 : 256_000;
    const holdStills = profile === 'youtube' && frameRate === 'auto' && duration >= 60 && elements.every(clip =>
        clip.type === ElementType.AUDIO || (!includeCaptions && clip.props.isCaption) ||
        tracks.find(track => track.id === clip.trackId)?.isVisible === false || isStillClip(clip));
    const sourceRates = [...new Set(videoClips.map(clip => effectiveFrameRate(clip, rates)).filter(Boolean))].sort((a, b) => a - b);
    const repeats = sourceRates.some(rate => rate < fps - 0.02);
    const drops = sourceRates.some(rate => rate > fps + 0.02);
    const missingRates = videoClips.some(clip => !clip.props.src || !(rates[clip.props.src] > 0));
    const sequenceDimensions = getExportDimensions(aspectRatio, presetId);
    const upscaled = elements.some(clip => {
        if (tracks.find(track => track.id === clip.trackId)?.isVisible === false || clip.type !== ElementType.VIDEO && clip.type !== ElementType.IMAGE) return false;
        const { sourceWidth, sourceHeight } = clip.props;
        const scale = Math.min(dimensions.width / sequenceDimensions.width, dimensions.height / sequenceDimensions.height);
        return sourceWidth && sourceHeight && Math.max(sourceWidth, sourceHeight) < Math.max(sequenceDimensions.width, sequenceDimensions.height) * scale;
    });
    const selectProfile = (next: ExportProfile) => {
        setProfile(next);
        setPresetId(next === 'youtube' ? youtubeResolution(videoClips) : 'full-hd');
        setFrameRate('auto');
        setFormatMimeType(formats[0]?.mimeType ?? 'video/mp4');
        setAutomaticFormat(next === 'youtube');
    };

    // Audio options
    const [audioFormatId, setAudioFormatId] = useState<ExportAudioFormatOption['id']>('wav');
    const [sampleRate, setSampleRate] = useState<44100 | 48000>(48000);
    const [channels, setChannels] = useState<1 | 2>(2);
    const [audioBitrate, setAudioBitrate] = useState<number | 'source'>('source');
    const audioBitrateKbps = audioBitrate === 'source' ? 256 : audioBitrate;

    const selectedAudioFormat = availableAudioFormats.find(f => f.id === audioFormatId) || availableAudioFormats[0];

    const capabilityKey = exportMediaType === 'video'
        ? `${automaticFormat ? 'auto' : formatMimeType}:${dimensions.width}x${dimensions.height}:${fps}:${videoBitrate}:${includesAudio ? embeddedAudioBitrate : 0}`
        : `${audioFormatId}:${sampleRate}:${channels}:${audioBitrateKbps}`;
    const [capability, setCapability] = useState<{ key: string; error?: string }>();
    useEffect(() => {
        if (!isOpen || isExporting || isEmptyTimeline || exportMediaType === 'video' && !formats.length) return;
        let current = true;
        const controller = new AbortController();
        const check = async () => {
            if (exportMediaType === 'audio') {
                const { isAudioEncoderAvailable } = await import('../../utils/audioEncoders');
                if (!await isAudioEncoderAvailable(audioExportCodecs[audioFormatId], { sampleRate, numberOfChannels: channels, bitrate: audioBitrateKbps * 1000 }, controller.signal)) {
                    return 'This audio format and sample rate are unavailable. Choose WAV or a different sample rate.';
                }
                return;
            }
            const checkFormat = (mime: string, nativeAudioOnly = false) => checkVideoExport(mime, dimensions.width, dimensions.height, fps,
                videoBitrate * 1_000_000, includesAudio ? embeddedAudioBitrate : undefined, controller.signal, nativeAudioOnly);
            if (automaticFormat) {
                const results = await Promise.all(formats.map(format => checkFormat(format.mimeType, true).catch(() => 'unavailable')));
                const preferred = formats.find((_, index) => !results[index]);
                if (!current) return;
                if (preferred) {
                    setFormatMimeType(preferred.mimeType);
                    return;
                }
                const mp4 = formats.find(format => format.mimeType === 'video/mp4');
                if (mp4 && !await checkFormat(mp4.mimeType)) {
                    if (current) setFormatMimeType(mp4.mimeType);
                    return;
                }
                return 'No YouTube format is available at these settings. Try a lower resolution or frame rate.';
            }
            return checkFormat(formatMimeType);
        };
        void check().then(error => {
            if (current) setCapability({ key: capabilityKey, error });
        }, () => {
            if (current) setCapability({ key: capabilityKey, error: 'The browser could not check this export format.' });
        });
        return () => { current = false; controller.abort(); };
    }, [isOpen, isExporting, isEmptyTimeline, exportMediaType, formats.length, capabilityKey]);

    // Determine initial export mode when modal opens or timeline composition changes
    useEffect(() => {
        if (!isOpen) return;

        if (initialExportType) {
            setExportMediaType(initialExportType);
        } else if (isAudioOnly) {
            setExportMediaType('audio');
        } else if (isVideoOnly) {
            setExportMediaType('video');
        } else {
            setExportMediaType('video');
        }
    }, [isOpen, initialExportType, isAudioOnly, isVideoOnly]);

    const [renderFailure, setRenderFailure] = useState<{ key: string; message: string }>();
    useEffect(() => { if (!isOpen) setRenderFailure(undefined); }, [isOpen]);

    const checkingFormat = !isEmptyTimeline && (exportMediaType === 'audio' || formats.length > 0) && capability?.key !== capabilityKey;
    const formatError = exportMediaType === 'video' && !formats.length && !isEmptyTimeline
        ? 'Video encoding is unavailable in this browser. You can still export audio, or open this project in Motion Labs Desktop.'
        : capability?.key === capabilityKey ? capability.error : undefined;
    const errorText = !isExporting ? (renderFailure?.key === capabilityKey ? renderFailure.message : formatError) : undefined;
    const errorPanel = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!isOpen || !errorText || !errorPanel.current) return;
        errorPanel.current.scrollIntoView({ block: 'nearest' });
        errorPanel.current.focus({ preventScroll: true });
    }, [isOpen, errorText]);

    if (!isOpen) return null;

    const currentExtension = exportMediaType === 'audio'
        ? `.${selectedAudioFormat?.extension || 'wav'}`
        : `.${formats.find(format => format.mimeType === formatMimeType)?.extension || 'webm'}`;

    const handleExportClick = async () => {
        if (exportMediaType === 'audio') {
            await onExport({
                filename,
                mediaType: 'audio',
                audioFormatId,
                mimeType: selectedAudioFormat?.mimeType || 'audio/wav',
                sampleRate,
                channels,
                matchAudioBitrate: audioBitrate === 'source',
                bitrateKbps: audioBitrateKbps
            });
        } else {
            await onExport({
                filename,
                mediaType: 'video',
                includeCaptions,
                holdStills,
                copySource: copySource && frameRate === 'auto' && profile === 'quality',
                fps,
                presetId,
                mimeType: formatMimeType,
                bitrateMbps: videoBitrate,
                outputAspectRatio: outputAspect,
                videoAudioBitrate: embeddedAudioBitrate
            });
        }
    };

    const attemptExport = () => {
        setRenderFailure(undefined);
        void handleExportClick().catch(error => setRenderFailure({
            key: capabilityKey, message: error instanceof Error ? error.message : 'The export failed. Try again with different settings.'
        }));
    };

    const isExportDisabled = checkingFormat || !!formatError || !filename.trim() || isExporting || isEmptyTimeline ||
        (exportMediaType === 'video' && frameRate === 'auto' && profile !== 'instagram' && analyzing) ||
        (exportMediaType === 'video' && formats.length === 0) ||
        (exportMediaType === 'audio' && availableAudioFormats.length === 0);

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={() => { if (!isExporting) onClose(); }}></div>
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Export settings" tabIndex={-1} className="studio-dialog export-dialog relative bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl shadow-2xl">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center gap-2">
                        {exportMediaType === 'audio' ? (
                            <MusicIcon className="w-5 h-5 text-pp-text-bright dark:text-blue-400" />
                        ) : (
                            <VideoIcon className="w-5 h-5 text-pp-text-bright dark:text-blue-400" />
                        )}
                        {exportMediaType === 'audio' ? 'Export Audio' : 'Export Video'}
                    </h2>
                    {isAudioOnly && (
                        <span className="text-[11px] font-medium bg-pp-light text-pp-text-bright dark:bg-pp-light dark:text-pp-text-bright px-2 py-0.5 rounded-full">
                            Audio-only timeline
                        </span>
                    )}
                </div>

                {/* Media Type Switcher: Video vs Audio */}
                {hasAudioElements && (hasVisualElements || formats.length > 0) && (
                    <div className="mb-4 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg flex gap-1">
                        <button
                            type="button"
                            disabled={isExporting}
                            onClick={() => setExportMediaType('video')}
                            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                                exportMediaType === 'video'
                                    ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                            }`}
                        >
                            <VideoIcon className="w-3.5 h-3.5" />
                            Video
                        </button>
                        <button
                            type="button"
                            disabled={isExporting}
                            onClick={() => setExportMediaType('audio')}
                            className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                                exportMediaType === 'audio'
                                    ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                            }`}
                        >
                            <MusicIcon className="w-3.5 h-3.5" />
                            Audio Only
                        </button>
                    </div>
                )}

                {isEmptyTimeline && (
                    <div className="mb-4 rounded border border-amber-300 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                        The timeline is empty. Add audio or video media to export.
                    </div>
                )}

                <div className="export-workspace">
                    {exportMediaType === 'video' && !isEmptyTimeline && <ExportPreview
                        elements={includeCaptions ? elements : elements.filter(clip => !clip.props.isCaption)}
                        tracks={tracks} duration={duration} aspectRatio={aspectRatio} outputAspect={outputAspect} busy={isExporting} />}
                <fieldset disabled={isExporting} className="export-fields space-y-3">
                    {/* Filename Input */}
                    <div className="space-y-1">
                        <label htmlFor="export-filename" className="text-xs font-semibold text-gray-500 uppercase">Filename</label>
                        <div className="flex items-center">
                            <input
                                id="export-filename"
                                type="text"
                                value={filename}
                                onChange={(e) => setFilename(e.target.value)}
                                className="flex-1 bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-l px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:border-pp-border-light"
                                placeholder={exportMediaType === 'audio' ? 'My Audio' : 'My Video'}
                            />
                            <span className="bg-gray-100 dark:bg-gray-800 border-y border-r border-gray-300 dark:border-gray-700 rounded-r px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-400 min-w-[58px] text-center">
                                {currentExtension}
                            </span>
                        </div>
                    </div>

                    {/* Controls for VIDEO Export */}
                    {exportMediaType === 'video' && (
                        <>
                            <div className="space-y-1">
                                <label htmlFor="export-profile" className="text-xs font-semibold text-gray-500 uppercase">Export preset</label>
                                <select id="export-profile" className="pp-input w-full rounded border px-3 py-2 text-sm"
                                    value={profile} onChange={event => selectProfile(event.target.value as ExportProfile)}>
                                    <option value="quality">Balanced (1080p)</option>
                                    <option value="youtube">YouTube</option>
                                    <option value="instagram">Instagram Reels (vertical 1080p)</option>
                                </select>
                            </div>
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Resolution</label>
                                <div className="grid grid-cols-2 gap-2">
                                    {presets.filter(preset => profile !== 'instagram' || preset.id === 'full-hd' || preset.id === 'qhd').map((preset) => (
                                        <button
                                            key={preset.id}
                                            onClick={() => setPresetId(preset.id)}
                                            aria-pressed={presetId === preset.id}
                                            className={`rounded border px-3 py-2 text-left text-sm transition ${presetId === preset.id
                                                ? 'bg-pp-accent border-pp-border-light text-[var(--pp-on-accent)]'
                                                : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                }`}
                                        >
                                            <div className="font-medium">{preset.label}</div>
                                            <div className="text-[11px] opacity-80">
                                                {getExportDimensions(outputAspect, preset.id).width}x{getExportDimensions(outputAspect, preset.id).height}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-500 uppercase" htmlFor="export-frame-rate">Frame rate</label>
                                <select id="export-frame-rate" className="pp-input w-full rounded border px-3 py-2 text-sm"
                                    value={frameRate} onChange={event => setFrameRate(event.target.value === 'auto' ? 'auto' : Number(event.target.value))}>
                                    <option value="auto">{profile === 'instagram' ? 'Recommended · 30 FPS' :
                                        analyzing ? 'Match footage · Reading source…' : `Match footage · ${matchedFps} FPS`}</option>
                                    {supportedFrameRates.filter(rate => profile !== 'instagram' || rate >= 30).map((rate) => (
                                        <option key={rate} value={rate}>{rate} FPS</option>
                                    ))}
                                </select>
                            </div>

                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Format</label>
                                {formats.length === 0 ? (
                                    <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                                        Video export is unavailable in this browser.
                                    </div>
                                ) : (
                                    <select
                                        aria-label="Video format"
                                        value={formatMimeType}
                                        onChange={(e) => { setAutomaticFormat(false); setFormatMimeType(e.target.value); }}
                                        className="w-full rounded border border-gray-300 bg-gray-50 px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-pp-border-light dark:bg-gray-800 dark:border-gray-700 dark:text-white"
                                    >
                                        {formats.map((format) => (
                                            <option key={format.mimeType} value={format.mimeType}>
                                                {format.label}
                                            </option>
                                        ))}
                                    </select>
                                )}
                            </div>

                            {elements.some(element => element.props.isCaption) && (
                                <label className="flex items-center gap-2 text-sm">
                                    <input type="checkbox" checked={includeCaptions} onChange={event => setIncludeCaptions(event.target.checked)} />
                                    Burn visible captions into video
                                </label>
                            )}

                            {profile === 'quality' && frameRate === 'auto' && videoClips.length === 1 && (
                                <label className="flex items-start gap-2 text-xs text-pp-text">
                                    <input type="checkbox" className="mt-0.5" checked={copySource} onChange={event => setCopySource(event.target.checked)} />
                                    <span>Copy source streams if compatible <span className="text-pp-text-dim">(keeps source bitrate and timing)</span></span>
                                </label>
                            )}
                            <div className="p-3 bg-pp-light rounded text-xs text-pp-text-bright">
                                <p>Duration: {Math.round(duration * 10) / 10} seconds</p>
                                <p className="mt-1">Output: {dimensions.width}x{dimensions.height}{holdStills ? ' · Optimized for still images' : ` at ${fps} FPS`} · {videoBitrate} Mbps target</p>
                                {holdStills && <p>Still frames are held between changes. Select a frame rate to encode every frame.</p>}
                                {includesAudio && <p className="mt-1 opacity-75">Stereo audio · 48 kHz · {embeddedAudioBitrate / 1000} kbps target</p>}
                                {outputAspect !== aspectRatio && <p className="mt-2">Your {aspectRatio} sequence fits inside the {outputAspect} frame with black bars. Change the sequence aspect ratio to fill the frame.</p>}
                                {upscaled && <p className="mt-2">Some source media is smaller than the output. Upscaling preserves framing and cannot add captured detail.</p>}
                                {analyzing ? <p className="mt-2" role="status">Reading source frame rates…</p> : (
                                    <div className="mt-2 space-y-1">
                                        {sourceRates.length > 0 && <p>Footage cadence: {sourceRates.join(', ')} FPS (sampled, after speed changes).</p>}
                                        {sourceRates.length > 1 && frameRate === 'auto' && profile !== 'instagram' && <p>Match footage uses the cadence with the most timeline time.</p>}
                                        {missingRates && <p>Some footage rates could not be measured. Match footage uses detected rates or defaults to 30 FPS.</p>}
                                        {!videoClips.length && frameRate === 'auto' && !holdStills && <p>No moving video on the timeline. Using 30 FPS.</p>}
                                        {(repeats || drops) && <p>The export {repeats && drops ? 'repeats or skips' : repeats ? 'repeats' : 'skips'} source frames to reach {fps} FPS. It does not synthesize motion.</p>}
                                    </div>
                                )}
                                {profile === 'youtube' && automaticFormat && formatMimeType !== 'video/mp4' && <p className="mt-2">YouTube accepts WebM. This device can encode it directly at these settings.</p>}
                                {profile === 'instagram' && formatMimeType !== 'video/mp4' && <p className="mt-2">Instagram recommends MP4 (H.264 + AAC).</p>}
                            </div>
                        </>
                    )}

                    {/* Controls for AUDIO Export */}
                    {exportMediaType === 'audio' && (
                        <>
                            <div className="space-y-1">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Audio Format</label>
                                <div className="grid grid-cols-1 gap-2">
                                    {availableAudioFormats.map((format) => (
                                        <button
                                            key={format.id}
                                            type="button"
                                            onClick={() => setAudioFormatId(format.id)}
                                            className={`rounded border px-3 py-2 text-left text-sm transition ${
                                                audioFormatId === format.id
                                                    ? 'bg-pp-accent border-pp-border-light text-[var(--pp-on-accent)]'
                                                    : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                            }`}
                                        >
                                            <div className="flex items-center justify-between">
                                                <span className="font-medium">{format.label}</span>
                                                <span className="text-[11px] opacity-80 uppercase tracking-wider font-mono">.{format.extension}</span>
                                            </div>
                                            <div className="text-[11px] opacity-80 mt-0.5">{format.description}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-gray-500 uppercase">Sample Rate</label>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {[48000, 44100].map((rate) => (
                                            <button
                                                key={rate}
                                                type="button"
                                                onClick={() => setSampleRate(rate as 44100 | 48000)}
                                                className={`py-2 rounded border text-xs font-medium transition ${
                                                    sampleRate === rate
                                                        ? 'bg-pp-accent border-pp-border-light text-[var(--pp-on-accent)]'
                                                        : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                }`}
                                            >
                                                {rate === 48000 ? '48 kHz' : '44.1 kHz'}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-gray-500 uppercase">Channels</label>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {[2, 1].map((ch) => (
                                            <button
                                                key={ch}
                                                type="button"
                                                onClick={() => setChannels(ch as 1 | 2)}
                                                className={`py-2 rounded border text-xs font-medium transition ${
                                                    channels === ch
                                                        ? 'bg-pp-accent border-pp-border-light text-[var(--pp-on-accent)]'
                                                        : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                }`}
                                            >
                                                {ch === 2 ? 'Stereo' : 'Mono'}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {audioFormatId !== 'wav' && (
                                <div className="space-y-1">
                                    <label className="text-xs font-semibold text-gray-500 uppercase">Bitrate</label>
                                    <div className="grid grid-cols-5 gap-2">
                                        {(['source', 128, 192, 256, 320] as const).map((rate) => (
                                            <button
                                                key={rate}
                                                type="button"
                                                aria-pressed={audioBitrate === rate}
                                                onClick={() => setAudioBitrate(rate)}
                                                className={`py-1.5 rounded border text-xs font-medium transition ${
                                                    audioBitrate === rate
                                                        ? 'bg-pp-accent border-pp-border-light text-[var(--pp-on-accent)]'
                                                        : 'bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                }`}
                                            >
                                                {rate === 'source' ? 'Match source' : `${rate} kbps`}
                                            </button>
                                        ))}
                                    </div>
                                    {audioBitrate === 'source' && <p className="text-xs text-pp-text-dim">Copies compatible audio when possible. Re-encoding targets 256 kbps.</p>}
                                </div>
                            )}

                            <div className="p-3 bg-pp-light rounded text-xs text-pp-text-bright">
                                <p>Duration: {Math.round(duration * 10) / 10} seconds</p>
                                <p className="mt-1 opacity-75">
                                    Output: {selectedAudioFormat?.label || 'WAV'} ({sampleRate / 1000} kHz, {channels === 2 ? 'Stereo' : 'Mono'})
                                </p>
                            </div>
                        </>
                    )}
                </fieldset>
                </div>
                {isExporting && (
                    <div className="mt-4 space-y-2" role="status" aria-live="polite">
                        <div className="flex justify-between text-xs"><span>{progress >= 0.99 ? 'Finalizing file…' : 'Exporting…'}</span><span>{Math.floor(progress * 100)}%</span></div>
                        <progress aria-label="Export progress" max={1} value={progress} className="w-full h-2 accent-emerald-500" />
                    </div>
                )}

                {!isExporting && checkingFormat && <p role="status" className="mt-3 text-sm text-pp-text-dim">Checking export format…</p>}
                {errorText && <div ref={errorPanel} role="alert" tabIndex={-1} className="export-error">
                    <p>{errorText}</p>
                    {exportMediaType === 'video' && formatMimeType === 'video/mp4' && formats.some(format => format.extension === 'webm') &&
                        <button type="button" className="pp-btn" onClick={() => { setAutomaticFormat(false); setFormatMimeType(formats.find(format => format.extension === 'webm')!.mimeType); }}>Try WebM</button>}
                    {!formats.length && hasAudioElements && exportMediaType === 'video' &&
                        <button type="button" className="pp-btn" onClick={() => setExportMediaType('audio')}>Export audio instead</button>}
                </div>}
                <div className="export-actions flex justify-end space-x-3">
                    <button
                        onClick={isExporting ? onCancelExport : onClose}
                        className="px-4 py-2 rounded text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
                    >
                        {isExporting ? 'Cancel export' : 'Cancel'}
                    </button>
                    <button
                        onClick={attemptExport}
                        disabled={isExportDisabled}
                        className={`px-4 py-2 rounded text-sm font-medium text-[var(--pp-on-accent)] transition shadow-sm flex items-center gap-2 ${
                            isExportDisabled ? 'bg-gray-400 cursor-not-allowed' : 'bg-pp-accent hover:bg-pp-accent-hover'
                        }`}
                    >
                        <DownloadIcon className="w-4 h-4" />
                        {isExporting
                            ? (exportMediaType === 'audio' ? 'Exporting Audio...' : 'Exporting Video...')
                            : (exportMediaType === 'audio' ? 'Export Audio' : 'Export Video')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ExportModal;
