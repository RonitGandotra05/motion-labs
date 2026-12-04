import React, { useRef, useState, useEffect, useCallback, useMemo, useLayoutEffect } from 'react';
import { Track, EditorElement, Marker } from '../../types';
import { ASSET_DRAG_ID, ASSET_DRAG_TYPE_PREFIX, TIMELINE_TRACK_HEADER_WIDTH } from '../../constants';
import TimelineTrack from './TimelineTrack';
import { MousePointerIcon, ScissorsIcon, SlipIcon, RollIcon, ZoomInIcon, ZoomOutIcon, MagnetIcon, CompressIcon, FitIcon } from '../ui/Icons';

import { selectedClips, emptySequenceRanges, clipFitsTrack } from '../../utils/editing';
import { trimClips, type TrimMode } from '../../utils/trim';
import type { ToolMode } from '../ui/ToolsPanel';

interface TimelineProps {
  trackHeaderWidth?: number;
  tracks: Track[];
  elements: EditorElement[];
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  onSelectElement: (id: string) => void;
  onToggleSelectElement: (id: string) => void;
  selectedElementId: string | null;
  selectedElementIds: string[];
  onEditClips: (updates: [string, Partial<EditorElement>][], first: boolean) => void;
  onSelectClips: (ids: string[]) => void;
  pixelsPerSecond: number;
  setPixelsPerSecond: (pps: number) => void;
  onAddAsset?: (assetId: string, trackId: number, startTime: number) => void;
  onDeleteTrack?: (trackId: number) => void;
  snapEnabled?: boolean;
  onToggleSnap?: () => void;
  onCloseGaps?: () => void;
  canCloseGaps?: boolean;
  onCloseGap?: (trackId: number, gapStart: number, gapEnd: number) => void;
  markers?: Marker[];
  sequenceMarks?: { in?: number; out?: number };
  onAddMarker?: (time: number) => void;
  onUpdateMarker?: (id: string, updates: Partial<Marker>) => void;
  onDeleteMarker?: (id: string) => void;
  toolMode?: ToolMode;
  onSplitElement?: (elementId: string, time: number) => void;
  onUpdateTrack?: (trackId: number, updates: Partial<Track>) => void;
}

type DragMode = 'MOVE' | 'RESIZE_L' | 'RESIZE_R';

// Magnetic snap threshold in pixels
const SNAP_THRESHOLD_PX = 10;

const Timeline: React.FC<TimelineProps> = ({
  tracks,
  elements,
  currentTime,
  duration,
  onSeek,
  onSelectElement,
  onToggleSelectElement,
  selectedElementId,
  selectedElementIds,
  onEditClips,
  onSelectClips,
  pixelsPerSecond,
  setPixelsPerSecond,
  onAddAsset,
  onDeleteTrack,
  snapEnabled = true,
  onToggleSnap,
  onCloseGaps,
  canCloseGaps,
  onCloseGap,
  markers = [],
  sequenceMarks,
  onAddMarker,
  onUpdateMarker,
  onDeleteMarker,
  toolMode = 'pointer',
  onSplitElement,
  onUpdateTrack,
  trackHeaderWidth = TIMELINE_TRACK_HEADER_WIDTH
}) => {
  const rulerRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollViewportRef = useRef<HTMLDivElement>(null);

  // Playhead Drag State
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);

  // Element Drag State
  const [dragState, setDragState] = useState<{
    mode: 'move' | TrimMode;
    id: string;
    startX: number;
    elements: EditorElement[];
    moving: EditorElement[];
  } | null>(null);
  const didEdit = useRef(false);
  const [pan, setPan] = useState<{ x: number; y: number; left: number; top: number } | null>(null);

  // Snap indicator state
  const [snapIndicator, setSnapIndicator] = useState<{ time: number } | null>(null);
  const [gapContextMenu, setGapContextMenu] = useState<{ x: number; y: number; trackId: number; gapStart: number; gapEnd: number } | null>(null);
  const gapMenuRef = useRef<HTMLDivElement>(null);
  const [selectedGap, setSelectedGap] = useState<{ trackId: number; gapStart: number; gapEnd: number } | null>(null);
  const [assetDrop, setAssetDrop] = useState<{ trackId: number; time: number } | null>(null);

  const getTrackRowHeight = (track: Track) => track.type === 'audio' ? 58 : 40;
  const [waveformScale, setWaveformScale] = useState(1);
  const [scrollLeft, setScrollLeft] = useState(0);
  const previousZoom = useRef(pixelsPerSecond);
  const previousContentEnd = useRef(0);
  const zoomAnchor = useRef<{ time: number; x: number } | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);

  useLayoutEffect(() => {
    const menu = gapMenuRef.current;
    if (!menu || !gapContextMenu) return;
    const placeMenu = () => {
      const { width, height } = menu.getBoundingClientRect();
      const inset = 4;
      menu.style.left = `${Math.max(inset, Math.min(gapContextMenu.x, window.innerWidth - width - inset))}px`;
      menu.style.top = `${Math.max(inset, Math.min(gapContextMenu.y, window.innerHeight - height - inset))}px`;
    };
    placeMenu();
    window.addEventListener('resize', placeMenu);
    return () => window.removeEventListener('resize', placeMenu);
  }, [gapContextMenu]);

  useEffect(() => {
    if (!scrollViewportRef.current) return;

    const updateViewportWidth = () => {
      const width = scrollViewportRef.current?.clientWidth ?? 0;
      setViewportWidth(width);
    };

    updateViewportWidth();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateViewportWidth) : null;
    observer?.observe(scrollViewportRef.current);
    window.addEventListener('resize', updateViewportWidth);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateViewportWidth);
    };
  }, []);

  // Helper: Snap to nearest point
  const snapToNearestPoint = useCallback((time: number, snapPoints: number[], shiftPressed: boolean): { snapped: number; didSnap: boolean } => {
    if (shiftPressed || !snapEnabled) {
      return { snapped: time, didSnap: false };
    }

    const thresholdTime = SNAP_THRESHOLD_PX / pixelsPerSecond;
    let nearestPoint = time;
    let minDistance = Infinity;

    for (const point of snapPoints) {
      const distance = Math.abs(time - point);
      if (distance < minDistance && distance < thresholdTime) {
        minDistance = distance;
        nearestPoint = point;
      }
    }

    return { snapped: nearestPoint, didSnap: minDistance < thresholdTime };
  }, [pixelsPerSecond, snapEnabled]);

  const removeCurrentSnapPoint = (snapPoints: number[], currentPoint: number, deltaTime: number) => {
    if (deltaTime === 0) return snapPoints;
    return snapPoints.filter(point => Math.abs(point - currentPoint) > 0.0001);
  };

  // -- Playhead Logic --
  const handleRulerMouseDown = (e: React.MouseEvent | React.TouchEvent) => {
    if (toolMode === 'zoom') {
      const viewport = scrollViewportRef.current;
      const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
      if (viewport) zoomTo(pixelsPerSecond * (e.altKey ? 1 / 1.5 : 1.5), Math.max(0, clientX - viewport.getBoundingClientRect().left - trackHeaderWidth));
      return;
    }
    setIsDraggingPlayhead(true);
    updateTimeFromMouse(e);
  };

  const updateTimeFromMouse = (e: MouseEvent | React.MouseEvent | TouchEvent | React.TouchEvent) => {
    if (!rulerRef.current) return;
    const clientX = 'touches' in e ? e.touches[0].clientX : (e as MouseEvent).clientX;
    const rect = rulerRef.current.getBoundingClientRect();
    const x = clientX - rect.left - trackHeaderWidth;
    const newTime = Math.max(0, x / pixelsPerSecond);
    onSeek(newTime);
  };

  // -- Element Interaction Logic --
  const handleElementInteraction = (event: React.MouseEvent | React.TouchEvent, type: DragMode, id: string) => {
    if ('button' in event && event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    const clientX = 'touches' in event ? event.touches[0].clientX : event.clientX;
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (toolMode === 'zoom') {
      const viewport = scrollViewportRef.current;
      if (viewport) zoomTo(pixelsPerSecond * (event.altKey ? 1 / 1.5 : 1.5), Math.max(0, clientX - viewport.getBoundingClientRect().left - trackHeaderWidth));
      return;
    }
    if (toolMode === 'blade') {
      onSplitElement?.(id, Math.max(0, (clientX - rect.left - trackHeaderWidth) / pixelsPerSecond));
      return;
    }
    const clip = elements.find(element => element.id === id);
    if (!clip) return;
    if (toolMode === 'track-select') {
      const forward = elements.filter(other => (event.shiftKey || other.trackId === clip.trackId) && other.startTime >= clip.startTime);
      onSelectClips(selectedClips(elements, forward.map(other => other.id), tracks, true).map(other => other.id));
      return;
    }
    if (event.metaKey || event.ctrlKey) {
      onToggleSelectElement(id);
      return;
    }
    const ids = selectedElementIds.includes(id) && type === 'MOVE' && toolMode === 'pointer' ? selectedElementIds : [id];
    if (!selectedElementIds.includes(id)) onSelectElement(id);
    const moving = selectedClips(elements, ids, tracks, true);
    if (!moving.some(item => item.id === id)) return;

    let mode: 'move' | TrimMode = type === 'RESIZE_L' ? 'left' : type === 'RESIZE_R' ? 'right' : 'move';
    if (toolMode === 'slip') mode = 'slip';
    if (toolMode === 'slide') mode = 'slide';
    if (toolMode === 'roll') {
      if (type === 'MOVE') return;
      mode = type === 'RESIZE_L' ? 'roll-left' : 'roll-right';
    }
    if (toolMode === 'ripple-edit') {
      if (type === 'MOVE') return;
      mode = type === 'RESIZE_L' ? 'ripple-left' : 'ripple-right';
    }
    if (toolMode === 'rate-stretch') {
      if (type !== 'RESIZE_R') return;
      mode = 'stretch';
    }
    didEdit.current = false;
    setDragState({ mode, id, startX: clientX, elements, moving });
  };

  useEffect(() => {
    if (!isDraggingPlayhead && !dragState && !pan) return;
    const move = (event: MouseEvent | TouchEvent) => {
      const pointer = 'touches' in event ? event.touches[0] : event;
      if (!pointer) return;
      if ('touches' in event) event.preventDefault();
      if (pan && scrollViewportRef.current) {
        scrollViewportRef.current.scrollLeft = pan.left - pointer.clientX + pan.x;
        scrollViewportRef.current.scrollTop = pan.top - pointer.clientY + pan.y;
        return;
      }
      if (isDraggingPlayhead) updateTimeFromMouse(event);
      if (!dragState) return;
      const { id, mode, elements: original, moving } = dragState;
      const clip = moving.find(element => element.id === id)!;
      let delta = (pointer.clientX - dragState.startX) / pixelsPerSecond;
      if (mode !== 'slip' && mode !== 'slide') {
        const edge = clip.startTime + (['right', 'roll-right', 'ripple-right', 'stretch'].includes(mode) ? clip.duration : 0);
        const movingIds = new Set(moving.map(element => element.id));
        const points = [0, currentTime, ...markers.map(marker => marker.time),
          ...original.filter(element => !movingIds.has(element.id)).flatMap(element => [element.startTime, element.startTime + element.duration])];
        const snap = snapToNearestPoint(edge + delta, removeCurrentSnapPoint(points, edge, delta), event.shiftKey);
        delta = snap.snapped - edge;
        setSnapIndicator(snap.didSnap ? { time: snap.snapped } : null);
      }
      let updates: [string, Partial<EditorElement>][];
      if (mode === 'move') {
        const minimum = Math.min(...moving.map(element => element.startTime));
        delta = Math.max(-minimum, delta);
        const target = document.elementFromPoint(pointer.clientX, pointer.clientY)?.closest('[data-track-id]');
        const destination = tracks.find(track => track.id === Number(target?.getAttribute('data-track-id')));
        const trackId = destination && !destination.isLocked && clipFitsTrack(clip, destination)
          ? destination.id : clip.trackId;
        updates = moving.map(element => [element.id, {
          startTime: element.startTime + delta,
          trackId: element.id === id && moving.every(other => other === clip || other.groupId === clip.groupId && other.type !== clip.type)
            ? trackId : element.trackId
        }]);
      } else {
        updates = trimClips(original, tracks, id, mode, delta);
      }
      updates = updates.filter(([clipId, patch]) => {
        const current = elements.find(element => element.id === clipId);
        return current && Object.entries(patch).some(([key, value]) =>
          key === 'props' ? patch.props?.playbackRate !== current.props.playbackRate : current[key as keyof EditorElement] !== value);
      });
      if (updates.length) {
        onEditClips(updates, !didEdit.current);
        didEdit.current = true;
      }
    };
    const stop = () => {
      if (dragState?.mode === 'move' && !didEdit.current && selectedElementIds.length > 1) {
        onSelectElement(dragState.id);
      }
      setDragState(null);
      setPan(null);
      setIsDraggingPlayhead(false);
      setSnapIndicator(null);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', stop);
    window.addEventListener('touchcancel', stop);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', stop);
      window.removeEventListener('touchcancel', stop);
    };
  }, [isDraggingPlayhead, dragState, pan, pixelsPerSecond, currentTime, elements, tracks, markers,
    selectedElementIds, onSelectElement, onSeek, onEditClips, snapToNearestPoint]);

  // -- Library Asset Drop Logic --
  const canDropAsset = (event: React.DragEvent, track: Track) => {
    const { types } = event.dataTransfer;
    if (!onAddAsset || !types.includes(ASSET_DRAG_ID) || track.isLocked ||
      (event.target as Element).closest('.pp-track-header')) return false;
    if (track.type === 'audio') return types.includes(ASSET_DRAG_TYPE_PREFIX + 'audio');
    return (track.type === 'video' || track.type === 'overlay') &&
      (types.includes(ASSET_DRAG_TYPE_PREFIX + 'video') || types.includes(ASSET_DRAG_TYPE_PREFIX + 'image'));
  };

  const getAssetDropTime = (event: React.DragEvent) => {
    const { left } = event.currentTarget.getBoundingClientRect();
    const time = Math.max(0, (event.clientX - left - trackHeaderWidth) / pixelsPerSecond);
    const points = [0, currentTime, ...markers.map(marker => marker.time),
      ...elements.flatMap(element => [element.startTime, element.startTime + element.duration])];
    return snapToNearestPoint(time, points, event.shiftKey).snapped;
  };

  const handleDragOver = (event: React.DragEvent, track: Track) => {
    if (!event.dataTransfer.types.includes(ASSET_DRAG_ID)) return;
    event.preventDefault();
    const accepted = canDropAsset(event, track);
    event.dataTransfer.dropEffect = accepted ? 'copy' : 'none';
    const time = accepted ? getAssetDropTime(event) : undefined;
    setAssetDrop(previous => time === undefined ? null : previous?.trackId === track.id && previous.time === time
      ? previous : { trackId: track.id, time });
  };

  const handleDrop = (event: React.DragEvent, track: Track) => {
    setAssetDrop(null);
    if (!canDropAsset(event, track)) return;
    event.preventDefault();
    const assetId = event.dataTransfer.getData(ASSET_DRAG_ID);
    if (!assetId) return;
    onAddAsset?.(assetId, track.id, getAssetDropTime(event));
  };

  const formatTimecode = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const f = Math.floor((seconds % 1) * 30);
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${f.toString().padStart(2, '0')}`;
  };

  const formatTime = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const formatRulerTime = (seconds: number, interval: number) => {
    if (interval >= 1) {
      return formatTime(seconds);
    }

    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    const fractional = Math.floor((seconds - Math.floor(seconds)) * 100);

    if (h > 0) {
      return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${fractional.toString().padStart(2, '0')}`;
    }

    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${fractional.toString().padStart(2, '0')}`;
  };

  // Generate V/A track labels
  const getTrackLabel = (track: Track) => {
    const videoTracks = tracks.filter(t => t.type === 'video' || t.type === 'overlay');
    const audioTracks = tracks.filter(t => t.type === 'audio');
    if (track.type === 'caption') {
      const captions = tracks.filter(track => track.type === 'caption');
      return `CC${captions.indexOf(track) + 1}`;
    }
    if (track.type === 'audio') {
      const audioIndex = audioTracks.indexOf(track);
      return `A${audioIndex + 1}`;
    } else {
      const videoIndex = videoTracks.indexOf(track);
      return `V${videoIndex + 1}`;
    }
  };

  // Calculate dynamic tick interval based on zoom to prevent DOM bloat
  const getTickInterval = (pps: number) => {
    const targetPx = 60; // target space between ticks in pixels
    const seconds = targetPx / pps;
    if (seconds <= 0.05) return 0.05;
    if (seconds <= 0.1) return 0.1;
    if (seconds <= 0.25) return 0.25;
    if (seconds <= 0.5) return 0.5;
    if (seconds <= 1) return 1;
    if (seconds <= 2) return 2;
    if (seconds <= 5) return 5;
    if (seconds <= 10) return 10;
    if (seconds <= 15) return 15;
    if (seconds <= 30) return 30;
    if (seconds <= 60) return 60; // 1 min
    if (seconds <= 300) return 300; // 5 min
    if (seconds <= 600) return 600; // 10 min
    if (seconds <= 1800) return 1800; // 30 min
    return 3600; // 1 hour
  };

  const rulerTicks = [];
  const contentEndTime = elements.reduce((maxEnd, el) => Math.max(maxEnd, el.startTime + el.duration), 0);
  const maxTime = Math.max(contentEndTime || duration, 1);
  const totalWidth = Math.max(maxTime * pixelsPerSecond + 80, viewportWidth - trackHeaderWidth);
  const tickInterval = getTickInterval(pixelsPerSecond);
  const maxZoomPps = 2000;
  const minZoomPps = useMemo(() => {
    const drawableWidth = Math.max(140, viewportWidth - trackHeaderWidth - 40);
    return Math.max(0.01, Math.min(maxZoomPps, drawableWidth / maxTime));
  }, [maxTime, viewportWidth, trackHeaderWidth]);

  useEffect(() => {
    if (pixelsPerSecond < minZoomPps) {
      setPixelsPerSecond(minZoomPps);
    }
  }, [minZoomPps, pixelsPerSecond, setPixelsPerSecond]);

  useEffect(() => {
    if (!previousContentEnd.current && contentEndTime > 0 && viewportWidth > 0) {
      zoomAnchor.current = { time: 0, x: 0 }; setPixelsPerSecond(minZoomPps);
    }
    previousContentEnd.current = contentEndTime;
  }, [contentEndTime, viewportWidth, minZoomPps]);

  const toZoomSliderValue = useCallback((pps: number) => {
    if (maxZoomPps <= minZoomPps) return 100;
    const clamped = Math.max(minZoomPps, Math.min(maxZoomPps, pps));
    const ratio = (Math.log(clamped) - Math.log(minZoomPps)) / (Math.log(maxZoomPps) - Math.log(minZoomPps));
    return ratio * 100;
  }, [maxZoomPps, minZoomPps]);

  const fromZoomSliderValue = useCallback((value: number) => {
    if (maxZoomPps <= minZoomPps) return maxZoomPps;
    const t = Math.max(0, Math.min(100, value)) / 100;
    const expValue = Math.exp(Math.log(minZoomPps) + t * (Math.log(maxZoomPps) - Math.log(minZoomPps)));
    return Math.max(minZoomPps, Math.min(maxZoomPps, expValue));
  }, [maxZoomPps, minZoomPps]);

  const zoomTo = (pps: number, pointerX?: number) => {
    const viewport = scrollViewportRef.current;
    if (viewport && pointerX !== undefined) {
      zoomAnchor.current = { time: (viewport.scrollLeft + pointerX) / pixelsPerSecond, x: pointerX };
    }
    setPixelsPerSecond(Math.max(minZoomPps, Math.min(maxZoomPps, pps)));
  };
  useLayoutEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport || previousZoom.current === pixelsPerSecond) return;
    const oldZoom = previousZoom.current;
    const width = Math.max(1, viewport.clientWidth - trackHeaderWidth);
    const playheadX = currentTime * oldZoom - viewport.scrollLeft;
    const x = playheadX >= 0 && playheadX <= width ? playheadX : width / 2;
    const anchor = zoomAnchor.current || { time: (viewport.scrollLeft + x) / oldZoom, x };
    viewport.scrollLeft = Math.max(0, anchor.time * pixelsPerSecond - anchor.x);
    setScrollLeft(viewport.scrollLeft); previousZoom.current = pixelsPerSecond; zoomAnchor.current = null;
  }, [pixelsPerSecond, currentTime, trackHeaderWidth]);
  useEffect(() => {
    const viewport = scrollViewportRef.current;
    if (!viewport) return;
    const wheel = (event: WheelEvent) => {
      if (!event.altKey && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(pixelsPerSecond * Math.exp(-event.deltaY * 0.01), Math.max(0, event.clientX - viewport.getBoundingClientRect().left - trackHeaderWidth));
    };
    const keydown = (event: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
      if ((event.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]') || event.metaKey || event.ctrlKey || event.altKey) return;
      if (['+', '=', '-'].includes(event.key)) { event.preventDefault(); zoomTo(pixelsPerSecond * (event.key === '-' ? 1 / 1.3 : 1.3)); }
      if (event.key === '\\') { event.preventDefault(); zoomAnchor.current = { time: 0, x: 0 }; setPixelsPerSecond(minZoomPps); if (viewport) viewport.scrollLeft = 0; }
    };
    viewport.addEventListener('wheel', wheel, { passive: false }); window.addEventListener('keydown', keydown);
    return () => { viewport.removeEventListener('wheel', wheel); window.removeEventListener('keydown', keydown); };
  }, [pixelsPerSecond, minZoomPps, trackHeaderWidth]);

  const availableGaps = useMemo(() => emptySequenceRanges(elements).filter(([, end]) =>
    !elements.some(clip => clip.startTime >= end && tracks.some(track => track.id === clip.trackId && track.isLocked))
  ), [elements, tracks]);
  const visibleGaps = availableGaps.filter(([start, end]) => end * pixelsPerSecond >= scrollLeft &&
    start * pixelsPerSecond <= scrollLeft + viewportWidth)
    .map(([gapStart, gapEnd]) => ({ gapStart, gapEnd }));

  const visibleSeconds = Math.max(1, viewportWidth - trackHeaderWidth) / pixelsPerSecond;
  const navigatorDuration = Math.max(maxTime, scrollLeft / pixelsPerSecond + visibleSeconds);
  const navigate = (event: React.PointerEvent, mode: 'pan' | 'start' | 'end') => {
    event.preventDefault(); event.stopPropagation();
    const bar = event.currentTarget.closest('[data-timeline-navigator]')!.getBoundingClientRect();
    const initialX = event.clientX;
    const from = scrollLeft / pixelsPerSecond;
    const to = from + visibleSeconds;
    const move = (moveEvent: PointerEvent) => {
      const delta = (moveEvent.clientX - initialX) / bar.width * navigatorDuration;
      const minSpan = Math.max(1, viewportWidth - trackHeaderWidth) / maxZoomPps;
      const a = mode === 'end' ? from : Math.max(0, Math.min(mode === 'start' ? to - minSpan : navigatorDuration - visibleSeconds, from + delta));
      const b = mode === 'start' ? to : mode === 'pan' ? a + visibleSeconds : Math.max(from + minSpan, Math.min(navigatorDuration, to + delta));
      const scale = Math.max(minZoomPps, Math.min(maxZoomPps, (viewportWidth - trackHeaderWidth) / (b - a)));
      zoomAnchor.current = { time: a, x: 0 }; setPixelsPerSecond(scale);
      if (scrollViewportRef.current) { scrollViewportRef.current.scrollLeft = a * scale; setScrollLeft(scrollViewportRef.current.scrollLeft); }
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true });
  };

  const majorTickHeightClass = 'h-[24px]';
  const minorTickHeightClass = 'h-[12px]';
  const minorDivisions = tickInterval < 1 ? 5 : pixelsPerSecond >= 180 ? 10 : pixelsPerSecond >= 80 ? 5 : pixelsPerSecond >= 28 ? 4 : 2;
  const tickCount = Math.ceil(maxTime / tickInterval);

  for (let tickIndex = Math.max(0, Math.floor(scrollLeft / pixelsPerSecond / tickInterval) - 1); tickIndex <= Math.min(tickCount, Math.ceil((scrollLeft + viewportWidth) / pixelsPerSecond / tickInterval) + 1); tickIndex++) {
    const i = tickIndex * tickInterval;
    if (i > maxTime) break;

    rulerTicks.push(
      <React.Fragment key={i}>
        <div
          className={`absolute top-0 border-l border-pp-border-light text-[9px] text-pp-text-dim pl-0.5 select-none font-pp-mono ${majorTickHeightClass}`}
          style={{ left: i * pixelsPerSecond }}
        >
          {formatRulerTime(i, tickInterval)}
        </div>
        {Array.from({ length: minorDivisions - 1 }, (_, minorIndex) => {
          const minorStep = tickInterval / minorDivisions;
          const minorTime = i + ((minorIndex + 1) * minorStep);
          if (minorTime >= maxTime) return null;
          return (
            <div
              key={`${i}-${minorIndex}`}
              className={`absolute top-0 border-l border-white/15 ${minorTickHeightClass}`}
              style={{ left: minorTime * pixelsPerSecond }}
            />
          );
        })}
      </React.Fragment>
    );
  }

  // Separate video and audio tracks
  const videoTracks = tracks.filter(t => t.type === 'video' || t.type === 'overlay');
  const audioTracks = tracks.filter(t => t.type === 'audio');
  const captionTracks = tracks.filter(track => track.type === 'caption');
  const orderedTracks = [...captionTracks, ...videoTracks.reverse(), ...audioTracks]; // V tracks reversed so V1 is at bottom
  const totalTrackHeight = orderedTracks.reduce((sum, track) => sum + getTrackRowHeight(track), 0);

  return (
    <div
      tabIndex={0}
      className="timeline-panel flex flex-col h-full bg-pp-darkest text-pp-text select-none"
      ref={containerRef}
      onClick={() => {
        setGapContextMenu(null);
        setSelectedGap(null);
      }}
    >

      {/* Timeline Header Tab Bar - Premiere Pro style */}
      <div className="timeline-heading h-[28px] border-b border-[var(--pp-border)] bg-[var(--pp-bg-dark)] flex items-end px-2 justify-between flex-shrink-0 relative z-10 w-full">
        <div className="flex items-center h-full">
          {/* Sequence tab */}
          <div className="pp-panel-tab active h-full flex items-center shrink-0 gap-2 border-r border-[var(--pp-border)]" data-tip="Timeline Panel">
            <span>Main sequence</span>
          </div>
        </div>

        {/* Essential right-side Timeline display tools (zoom) */}
        <div className="flex items-center space-x-1 pb-1">
          {onCloseGaps && (
            <button
              onClick={onCloseGaps}
              disabled={!canCloseGaps}
              className="gap-action pp-btn mr-2 h-[20px] px-2 py-0 text-[10px]"
              data-tip="Close gaps on every unlocked track"
            >
              Delete Gaps
            </button>
          )}
          {audioTracks.length > 0 && <select className="waveform-scale pp-input" aria-label="Waveform scale"
            data-tip="Change waveform height without changing volume" value={waveformScale}
            onChange={event => setWaveformScale(Number(event.target.value))}>
            <option value={0.5}>Wave ½×</option>
            <option value={1}>Wave 1×</option>
            <option value={2}>Wave 2×</option>
            <option value={4}>Wave 4×</option>
          </select>}
          <button className="pp-icon-btn w-[20px] h-[20px]" aria-label="Fit sequence to timeline" data-tip="Fit sequence (\\)" onClick={() => { zoomAnchor.current = { time: 0, x: 0 }; setPixelsPerSecond(minZoomPps); if (scrollViewportRef.current) scrollViewportRef.current.scrollLeft = 0; }}><FitIcon className="w-3 h-3" /></button>
          <button onClick={() => zoomTo(pixelsPerSecond / 1.3)} className="pp-icon-btn w-[20px] h-[20px]" aria-label="Zoom timeline out" data-tip="Zoom Out">
            <ZoomOutIcon className="w-3 h-3" />
          </button>
          <input
            type="range"
            min="0"
            max="100"
            step="0.1"
            value={toZoomSliderValue(pixelsPerSecond)}
            onChange={(e) => zoomTo(fromZoomSliderValue(Number(e.target.value)))}
            className="pp-slider w-16"
            aria-label="Timeline zoom"
            data-tip="Timeline zoom (+/−); Alt/Option + wheel zooms at pointer"
          />
          <button onClick={() => zoomTo(pixelsPerSecond * 1.3)} className="pp-icon-btn w-[20px] h-[20px]" aria-label="Zoom timeline in" data-tip="Zoom In">
            <ZoomInIcon className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div ref={scrollViewportRef}
        onMouseDownCapture={event => {
          if (toolMode !== 'hand' || event.button !== 0 || (event.target as HTMLElement).closest('button, input')) return;
          event.preventDefault(); event.stopPropagation();
          const viewport = event.currentTarget;
          setPan({ x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop });
        }}
        style={toolMode === 'hand' ? { cursor: pan ? 'grabbing' : 'grab' } : undefined}
        onScroll={event => setScrollLeft(event.currentTarget.scrollLeft)} className="flex-grow relative overflow-x-scroll overflow-y-scroll custom-scrollbar pb-6">
        <div className="relative min-w-full" style={{ width: `${totalWidth + trackHeaderWidth}px` }}>

          {/* Ruler - Premiere Pro style */}
          <div
            ref={rulerRef}
            className="h-[56px] bg-[var(--pp-bg-dark)] border-b border-black/40 relative cursor-pointer"
            onMouseDown={handleRulerMouseDown}
            onTouchStart={handleRulerMouseDown}
            onDoubleClick={(e) => {
              if (onAddMarker && rulerRef.current) {
                const rect = rulerRef.current.getBoundingClientRect();
                const x = e.clientX - rect.left - trackHeaderWidth;
                const time = Math.max(0, x / pixelsPerSecond);
                onAddMarker(time);
              }
            }}
          >
            {/* Top-Left Fixed Timecode Block */}
            <div
              className="timeline-ruler-header h-full border-r border-black/40 sticky left-0 bg-[var(--pp-bg-darkest)] z-20 flex flex-col justify-center px-4 pt-1 cursor-default"
              style={{ width: `${trackHeaderWidth}px` }}
              onMouseDown={e => e.stopPropagation()}
            >
              <div className="text-pp-accent font-pp-mono text-[16px] tracking-wider mb-2">
                {formatTimecode(currentTime)}
              </div>
              <div className="timeline-display-tools flex items-center gap-1 text-pp-text-dim">
                {/* 2. Magnet (Snap) */}
                <button
                  onClick={onToggleSnap}
                  className={`flex items-center justify-center outline-none ${snapEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'hover:text-white'} cursor-pointer bg-transparent border-none p-0`}
                  aria-label="Snap in timeline"
                  aria-pressed={snapEnabled}
                  data-tip="Snap in Timeline (S)"
                >
                  <MagnetIcon className="w-3.5 h-3.5" />
                </button>
                {/* 4. Marker */}
                <button onClick={() => onAddMarker && onAddMarker(currentTime)} aria-label="Add marker" data-tip="Add Marker (M)" className="flex items-center justify-center outline-none hover:text-white cursor-pointer bg-transparent border-none p-0">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-3-6 3V5a1 1 0 0 1 1-1z" />
                  </svg>
                </button>
              </div>
            </div>

            <div
              className="absolute right-0 bottom-0 h-[24px]"
              style={{ left: `${trackHeaderWidth}px` }}
            >
              {sequenceMarks?.in !== undefined && sequenceMarks.out !== undefined && (
                <div aria-hidden="true" className="sequence-range"
                  style={{ left: sequenceMarks.in * pixelsPerSecond, width: (sequenceMarks.out - sequenceMarks.in) * pixelsPerSecond }} />
              )}
              {(['in', 'out'] as const).map(edge => {
                const time = sequenceMarks?.[edge];
                return time === undefined ? null : <span key={edge} className="sequence-range-edge"
                  style={{ left: time * pixelsPerSecond }}
                  aria-label={`Sequence ${edge} at ${formatTimecode(time)}`} data-tip={`Sequence ${edge}`} />;
              })}
              {rulerTicks}
              {/* Markers */}
              {markers.map(marker => (
                <div
                  key={marker.id}
                  className="absolute bottom-0 w-3 h-3 -ml-1.5 z-30 cursor-pointer hover:scale-125 transition-transform"
                  style={{
                    left: marker.time * pixelsPerSecond,
                    backgroundColor: marker.color,
                    clipPath: 'polygon(50% 100%, 0% 0%, 100% 0%)'
                  }}
                  data-tip={`${marker.name} at ${formatTime(marker.time)}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (onUpdateMarker) {
                      const newName = prompt("Edit Marker Name:", marker.name);
                      if (newName !== null) {
                        onUpdateMarker(marker.id, { name: newName });
                      }
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (onDeleteMarker && confirm(`Delete marker "${marker.name}"?`)) {
                      onDeleteMarker(marker.id);
                    }
                  }}
                />
              ))}
            </div>
          </div>

          {/* Tracks */}
          <div className="relative">
            {/* Playhead */}
            <div
              className="absolute top-0 w-px bg-pp-playhead z-30 pointer-events-none"
              style={{ left: `${(currentTime * pixelsPerSecond) + trackHeaderWidth}px`, height: `${totalTrackHeight}px` }}
            >
              {/* Red triangle at top */}
              <div className="absolute -top-[10px] left-1/2 -translate-x-1/2 w-0 h-0"
                style={{
                  borderLeft: '5px solid transparent',
                  borderRight: '5px solid transparent',
                  borderTop: '8px solid #ff0000'
                }}
              />
            </div>

            {snapIndicator && (
              <div
                className="absolute top-0 w-0.5 bg-green-400 z-40 pointer-events-none"
                style={{ left: `${(snapIndicator.time * pixelsPerSecond) + trackHeaderWidth}px`, height: `${totalTrackHeight}px` }}
              >
                <div className="w-2 h-2 bg-green-400 rounded-full transform -translate-x-1/2 absolute top-0" />
              </div>
            )}

            {orderedTracks.map((track) => {
              const gaps = visibleGaps;

              return (
              <React.Fragment key={track.id}>
                <div
                  data-track-id={track.id}
                  data-asset-drop={assetDrop?.trackId === track.id}
                  onDragEnter={event => handleDragOver(event, track)}
                  onDragOver={event => handleDragOver(event, track)}
                  onDragLeave={event => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setAssetDrop(previous => previous?.trackId === track.id ? null : previous);
                    }
                  }}
                  onDrop={event => handleDrop(event, track)}
                  className="relative"
                >
                  <TimelineTrack
                    waveformScale={waveformScale}
                    viewportStart={scrollLeft}
                    viewportWidth={Math.max(1, viewportWidth - trackHeaderWidth)}
                    trackHeaderWidth={trackHeaderWidth}
                    selectedElementIds={selectedElementIds}
                    track={track}
                    elements={elements}
                    pixelsPerSecond={pixelsPerSecond}
                    selectedElementId={selectedElementId}
                    onElementInteraction={handleElementInteraction}
                    onDeleteTrack={onDeleteTrack}
                    onUpdateTrack={onUpdateTrack}
                    trackCount={tracks.length}
                    trackLabel={getTrackLabel(track)}
                  />

                  {assetDrop?.trackId === track.id && (
                    <div aria-hidden="true" className="absolute inset-y-0 z-30 w-0.5 bg-pp-accent pointer-events-none"
                      style={{ left: trackHeaderWidth + assetDrop.time * pixelsPerSecond }} />
                  )}

                  {gaps.map((gap, gapIndex) => (
                    <button
                      key={`${track.id}-${gap.gapStart}-${gap.gapEnd}-${gapIndex}`}
                      type="button"
                      aria-label={`Sequence gap at ${formatTime(gap.gapStart)}`}
                      className={`absolute top-[2px] bottom-[2px] rounded-sm border transition-colors ${selectedGap?.trackId === track.id && selectedGap.gapStart === gap.gapStart && selectedGap.gapEnd === gap.gapEnd
                        ? 'border-pp-accent bg-pp-accent/15'
                        : 'border-dashed border-white/10 bg-white/[0.04] hover:border-white/30 hover:bg-white/[0.08]'
                        }`}
                      style={{
                        left: `${gap.gapStart * pixelsPerSecond + trackHeaderWidth}px`,
                        width: `${Math.max(8, (gap.gapEnd - gap.gapStart) * pixelsPerSecond)}px`
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedGap({ trackId: track.id, gapStart: gap.gapStart, gapEnd: gap.gapEnd });
                        onSeek(gap.gapStart);
                        setGapContextMenu(null);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedGap({ trackId: track.id, gapStart: gap.gapStart, gapEnd: gap.gapEnd });
                        setGapContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          trackId: track.id,
                          gapStart: gap.gapStart,
                          gapEnd: gap.gapEnd
                        });
                      }}
                      data-tip={`Gap ${formatTime(gap.gapEnd - gap.gapStart)}`}
                    >
                      <span className="pointer-events-none sr-only">Gap</span>
                    </button>
                  ))}
                </div>

              </React.Fragment>
            )})}

            {/* Video/Audio divider line */}
            {videoTracks.length > 0 && audioTracks.length > 0 && (
              <div
                className="absolute left-0 right-0 h-[2px] bg-pp-border z-20"
                style={{ top: `${(videoTracks.length + captionTracks.length) * 40}px` }}
              />
            )}
          </div>
        </div>
      </div>

      <div data-timeline-navigator className="relative h-[16px] flex-shrink-0 bg-pp-darkest border-t border-pp-border" style={{ marginLeft: trackHeaderWidth }} aria-label="Timeline zoom scroll bar">
        <div className="absolute top-[3px] bottom-[3px] rounded bg-pp-lighter border border-pp-border-light cursor-grab" style={{ left: `${scrollLeft / pixelsPerSecond / navigatorDuration * 100}%`, width: `${Math.min(100, visibleSeconds / navigatorDuration * 100)}%` }} onPointerDown={event => navigate(event, 'pan')}>
          <button type="button" aria-label="Zoom timeline from start" className="absolute left-0 top-[-3px] bottom-[-3px] w-2 rounded bg-pp-text-dim cursor-ew-resize" onPointerDown={event => navigate(event, 'start')} />
          <button type="button" aria-label="Zoom timeline from end" className="absolute right-0 top-[-3px] bottom-[-3px] w-2 rounded bg-pp-text-dim cursor-ew-resize" onPointerDown={event => navigate(event, 'end')} />
        </div>
      </div>

      {gapContextMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setGapContextMenu(null)} />
          <div
            ref={gapMenuRef}
            className="fixed z-50 min-w-[140px] rounded border border-black/40 bg-pp-dark py-1 shadow-xl"
          >
            <button
              type="button"
              className="block w-full px-3 py-1.5 text-left text-[11px] text-pp-text hover:bg-pp-menu-hover"
              onClick={() => {
                onCloseGap?.(gapContextMenu.trackId, gapContextMenu.gapStart, gapContextMenu.gapEnd);
                setGapContextMenu(null);
                setSelectedGap(null);
              }}
            >
              Delete
            </button>
            {onCloseGaps && (
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left text-[11px] text-pp-text hover:bg-pp-menu-hover"
                onClick={() => {
                  onCloseGaps();
                  setGapContextMenu(null);
                  setSelectedGap(null);
                }}
              >
                Delete All Gaps
              </button>
            )}
          </div>
        </>
      )}
    </div >
  );
};

export default Timeline;
