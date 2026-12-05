import React, { useState, useEffect, useCallback, useRef, useMemo, useLayoutEffect } from 'react';
import { LayersIcon, PlusIcon, ScissorsIcon, TrashIcon, VideoIcon, FolderOpenIcon } from './components/ui/Icons';
import AssetsPanel from './components/panels/AssetsPanel';
import PropertiesPanel from './components/panels/PropertiesPanel';
import CaptionsPanel from './components/panels/CaptionsPanel';
import { type CaptionCue } from './utils/captions';
import ColorPanel from './components/panels/ColorPanel';
import SourceMonitorPanel, { type SourceClip, type SourceRange, type SourcePlacement } from './components/panels/SourceMonitorPanel';
import EffectsPanel from './components/panels/EffectsPanel';
import AudioMixerPanel from './components/panels/AudioMixerPanel';
import VideoPreview from './components/preview/VideoPreview';
import Timeline from './components/timeline/Timeline';
import WorkspaceDivider from './components/ui/WorkspaceDivider';
import MenuBar, { type EditorMenus, type WorkspaceMode } from './components/ui/MenuBar';
import PanelDialog from './components/ui/PanelDialog';
import { selectedClips, cloneClips, pasteClips, deleteClips, canRippleDelete, splitClips, splittableClips, emptySequenceRanges, compactTrackGaps, editSequenceRange, type EditRange } from './utils/editing';
import ToolsPanel from './components/ui/ToolsPanel';
import type { ToolMode } from './components/ui/ToolsPanel';
import { ProjectState, Track, EditorElement, ElementType, ElementProps, Marker, type SequenceMarks } from './types';
import { DEFAULT_TRACKS, INITIAL_DURATION, PIXELS_PER_SECOND_DEFAULT, TIMELINE_TRACK_HEADER_WIDTH } from './constants';
import { getAssetById, saveProjectState, loadProjectState, loadArchivedProject, switchProject, renameProject, defaultProjectIdentity, withoutBlobUrls, type ProjectIdentity, type MediaAsset, type ProjectSnapshot } from './utils/db';
import { saveProjectToFile, openProjectFilePicker, loadProjectFromFile } from './utils/projectFile';
import { probeMedia, type MediaMetadata } from './utils/probeMedia';
import { timelineEnd, sourceTimeAt, renderOrder } from './utils/mediaTiming';
import { historyManager, HistoryState } from './utils/history';
import KeyboardShortcutsModal from './components/ui/KeyboardShortcutsModal';
import ExportModal from './components/ui/ExportModal';
import ProjectsDialog from './components/ui/ProjectsDialog';
import DesktopUpdates from './components/ui/DesktopUpdates';
import { useDesktopUpdates } from './utils/useDesktopUpdates';
import {
  exportProjectVideo,
  exportProjectAudio,
  getExportPresets,
  getSupportedExportFormats,
  getSupportedAudioFormats,
  type ExportOptions
} from './utils/exportVideo';

const OLD_STORAGE_KEY = 'reactframe_project'; // For migration from localStorage
const DEFAULT_PREVIEW_ASPECT_RATIO = 16 / 9;

const WORKSPACE_PRESETS = {
  edit: { inspector: 'properties', libraryWidth: 290, inspectorWidth: 288, timelineRatio: 0.43 },
  color: { inspector: 'color', libraryWidth: 258, inspectorWidth: 352, timelineRatio: 0.32 },
  audio: { inspector: 'mixer', libraryWidth: 258, inspectorWidth: 330, timelineRatio: 0.50 }
} as const;

type InspectorTab = typeof WORKSPACE_PRESETS[WorkspaceMode]['inspector'];

function App() {
  const desktopWorkspaceRef = useRef<HTMLDivElement>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportInitialType, setExportInitialType] = useState<'video' | 'audio' | undefined>(undefined);
  const [exportProgress, setExportProgress] = useState(0);
  const exportController = useRef<AbortController | null>(null);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(PIXELS_PER_SECOND_DEFAULT);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const saved = localStorage.getItem('theme');
    return saved ? saved === 'dark' : true; // Default to dark mode
  });
  const [isRestoring, setIsRestoring] = useState(true);
  const [storageStatus, setStorageStatus] = useState<'saving' | 'saved' | 'error'>('saved');
  const [storageError, setStorageError] = useState('');
  const [missingMediaCount, setMissingMediaCount] = useState(0);
  const revision = useRef<string | null>(null);
  const currentWrite = useRef(Promise.resolve());
  const autosaveReady = useRef(false);
  const [projectIdentity, setProjectIdentity] = useState(defaultProjectIdentity);
  const [projectDialog, setProjectDialog] = useState<'open' | 'new' | 'rename' | null>(null);
  const [showUpdates, setShowUpdates] = useState(false);
  const { bridge: updateBridge, state: updateState } = useDesktopUpdates();
  const openUpdates = () => {
    setShowUpdates(true);
    if (updateBridge && (!updateState || ['idle', 'current', 'error'].includes(updateState.status))) void updateBridge.check().catch(() => {});
  };
  const [saveNotice, setSaveNotice] = useState('');
  useEffect(() => {
    if (!saveNotice) return;
    const timeout = window.setTimeout(() => setSaveNotice(''), 2600);
    return () => window.clearTimeout(timeout);
  }, [saveNotice]);
  const switchingProject = useRef(false);
  const assetUrls = useRef(new Map<string, string>());
  const assetMetadata = useRef(new Map<string, Promise<MediaMetadata>>());
  const timelineGeneration = useRef(0);
  const pendingAssets = useRef(new Map<string, number>());
  const getAssetUrl = (asset: MediaAsset) => {
    let url = assetUrls.current.get(asset.id);
    if (!url) {
      url = URL.createObjectURL(asset.blob);
      assetUrls.current.set(asset.id, url);
    }
    return url;
  };
  const loadProjectSources = async (elements: EditorElement[], projectId: string) => {
    const ids = [...new Set(elements.flatMap(clip => clip.assetId ? [clip.assetId] : []))];
    const assets: MediaAsset[] = [];
    for (const id of ids) {
      const asset = await getAssetById(id, projectId).catch(() => undefined);
      if (asset) assets.push(asset);
    }
    return assets;
  };
  const restoreMedia = (elements: EditorElement[], assets: MediaAsset[]) => {
    const byId = new Map(assets.map(asset => [asset.id, asset]));
    return elements.map(clip => {
      const asset = clip.assetId ? byId.get(clip.assetId) : undefined;
      return asset ? { ...clip, mediaOffset: Math.max(0, clip.mediaOffset || 0), props: { ...clip.props, src: getAssetUrl(asset) } } : clip;
    });
  };
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('edit');
  const [workspaceSize, setWorkspaceSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  const [workspaceOverrides, setWorkspaceOverrides] = useState<{ libraryWidth?: number; inspectorWidth?: number; timelineHeight?: number }>({});
  const preset = WORKSPACE_PRESETS[workspaceMode];
  const libraryMax = Math.max(230, Math.min(420, Math.floor(workspaceSize.width * 0.32)));
  const inspectorMax = Math.max(232, Math.min(440, Math.floor(workspaceSize.width * 0.34)));
  const timelineMin = Math.max(120, Math.min(220, Math.floor(workspaceSize.height * 0.35)));
  const timelineMax = Math.max(timelineMin, workspaceSize.height - 212);
  const libraryWidth = Math.min(libraryMax, workspaceOverrides.libraryWidth ?? preset.libraryWidth);
  const inspectorWidth = Math.min(inspectorMax, workspaceOverrides.inspectorWidth ?? preset.inspectorWidth);
  const defaultTimelineHeight = Math.max(workspaceMode === 'edit' ? 300 : timelineMin,
    Math.round(workspaceSize.height * preset.timelineRatio));
  const timelineHeight = Math.min(timelineMax, Math.max(timelineMin, workspaceOverrides.timelineHeight ?? defaultTimelineHeight));
  const [audioLevels, setAudioLevels] = useState<[number, number]>([0, 0]);
  const [snapEnabled, setSnapEnabled] = useState(true); // Magnetic snap toggle
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('properties');
  const [activeLeftBottomTab, setActiveLeftBottomTab] = useState<'project' | 'effects' | 'captions'>('project');
  const [clipboardClips, setClipboardClips] = useState<EditorElement[]>(() => {
    try {
      const data = JSON.parse(localStorage.getItem('reactframe_clipboard') || '[]');
      return (Array.isArray(data) ? data : [data]).filter(clip => clip && typeof clip.id === 'string' && typeof clip.name === 'string' && clip.props && Number.isFinite(clip.startTime) && Number.isFinite(clip.duration) && clip.duration > 0);
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem('reactframe_clipboard', JSON.stringify(withoutBlobUrls(clipboardClips))); } catch { /* Keep the in-memory clipboard available when storage is full. */ }
  }, [clipboardClips]);
  const [floatingPanel, setFloatingPanel] = useState<'source' | 'effects' | 'audio' | 'captions' | 'rename' | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [sequenceMarks, setSequenceMarks] = useState<SequenceMarks>({});
  const [sourceClip, setSourceClip] = useState<SourceClip | null>(null);
  const [activeMobileTab, setActiveMobileTab] = useState<'timeline' | 'assets' | 'properties'>('timeline');
  const [toolMode, setToolMode] = useState<ToolMode>('pointer');
  const [isMobile, setIsMobile] = useState(window.innerWidth < 960);
  const [previewAspectRatio, setPreviewAspectRatio] = useState('16:9');
  const exportPresets = getExportPresets();
  const supportedExportFormats = useMemo(getSupportedExportFormats, []);
  const supportedAudioFormats = useMemo(getSupportedAudioFormats, []);

  const parseAspectRatio = (ratio: string) => {
    const [width, height] = ratio.split(':').map(Number);
    if (!width || !height) return DEFAULT_PREVIEW_ASPECT_RATIO;
    return width / height;
  };

  const fitMediaToFrame = (sourceAspectRatio: number, frameAspectRatio: number) => {
    if (sourceAspectRatio >= frameAspectRatio) {
      return {
        width: 100,
        height: (frameAspectRatio / sourceAspectRatio) * 100
      };
    }

    return {
      width: (sourceAspectRatio / frameAspectRatio) * 100,
      height: 100
    };
  };

  const getMediaFrameLayout = (
    sourceAspectRatio: number,
    frameAspectRatio: number,
    fitMode: ElementProps['mediaFitMode'] = 'fit'
  ) => {
    if (fitMode === 'fill' || fitMode === 'stretch') {
      return {
        width: 100,
        height: 100,
        x: 0,
        y: 0
      };
    }

    const fitted = fitMediaToFrame(sourceAspectRatio, frameAspectRatio);
    return {
      width: fitted.width,
      height: fitted.height,
      x: (100 - fitted.width) / 2,
      y: (100 - fitted.height) / 2
    };
  };

  const applyPreviewAspectRatio = (ratio: string) => {
    if (ratio === previewAspectRatio) return;
    saveToHistory();
    const frameAspectRatio = parseAspectRatio(ratio);
    setPreviewAspectRatio(ratio);
    setProject(prev => ({
      ...prev,
      elements: prev.elements.map(el => {
        if (
          (el.type !== ElementType.VIDEO && el.type !== ElementType.IMAGE) ||
          !el.props.sourceAspectRatio
        ) {
          return el;
        }
        const previousLayout = getMediaFrameLayout(el.props.sourceAspectRatio, parseAspectRatio(previewAspectRatio), el.props.mediaFitMode);
        if ((['x', 'y', 'width', 'height'] as const).some(key => Math.abs(el[key] - previousLayout[key]) > 0.01)) return el;
        const layout = getMediaFrameLayout(
          el.props.sourceAspectRatio,
          frameAspectRatio,
          el.props.mediaFitMode
        );
        return {
          ...el,
          x: layout.x,
          y: layout.y,
          width: layout.width,
          height: layout.height
        };
      })
    }));
  };

  const resetSelectedMediaToFrame = (ratio?: string) => {
    if (!selectedElement || !editableSelection.some(clip => clip.id === selectedElement.id)) return;
    saveToHistory();
    const targetRatio = parseAspectRatio(ratio || previewAspectRatio);

    setProject(prev => ({
      ...prev,
      elements: prev.elements.map(el => {
        if (
          el.id !== prev.selectedElementId ||
          (el.type !== ElementType.VIDEO && el.type !== ElementType.IMAGE) ||
          !el.props.sourceAspectRatio
        ) {
          return el;
        }

        const layout = getMediaFrameLayout(
          el.props.sourceAspectRatio,
          targetRatio,
          el.props.mediaFitMode
        );

        return {
          ...el,
          x: layout.x,
          y: layout.y,
          width: layout.width,
          height: layout.height,
          rotation: 0
        };
      })
    }));
  };

  const normalizeTrackTypes = useCallback((tracks: Track[]) => {
    const normalizedTracks = tracks.map(track => ({
      ...track,
      type: track.type === 'overlay' ? 'video' : track.type
    }));

    const videoTracks = normalizedTracks.filter(track => track.type === 'video').sort((a, b) => a.id - b.id);
    const audioTracks = normalizedTracks.filter(track => track.type === 'audio').sort((a, b) => a.id - b.id);
    const videoNameMap = new Map(videoTracks.map((track, index) => [track.id, `Video ${index + 1}`]));
    const audioNameMap = new Map(audioTracks.map((track, index) => [track.id, `Audio ${index + 1}`]));

    return normalizedTracks.map(track => ({
      ...track,
      name: track.type === 'audio'
        ? (audioNameMap.get(track.id) || track.name)
        : (videoNameMap.get(track.id) || track.name)
    }));
  }, []);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 960);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const [project, setProject] = useState<ProjectState>({
    currentTime: 0,
    duration: INITIAL_DURATION,
    isPlaying: false,
    zoomLevel: 1,
    elements: [],
    tracks: normalizeTrackTypes(DEFAULT_TRACKS),
    markers: [], // Timeline markers
    selectedElementId: null,
    selectedElementIds: [],
    videoSrc: null,
    isExporting: false,
  });

  const latestProject = useRef(project);
  useLayoutEffect(() => { latestProject.current = project; }, [project]);

  useEffect(() => {
    let canceled = false;
    async function restore() {
      try {
        let snapshot = await loadProjectState();
        if (canceled) return;
        if (!snapshot) {
          const raw = localStorage.getItem(OLD_STORAGE_KEY);
          const legacy: ProjectSnapshot | null = raw ? JSON.parse(raw) : null;
          const baseline = legacy ?? { elements: [], tracks: DEFAULT_TRACKS, markers: [], aspectRatio: '16:9' };
          try {
            await saveProjectState(baseline, null);
            if (legacy) localStorage.removeItem(OLD_STORAGE_KEY);
          } catch (error) {
            if (!await loadProjectState()) throw error;
          }
          snapshot = await loadProjectState();
        }
        if (canceled || !snapshot) return;
        const identity = snapshot;
        const assets = await loadProjectSources([...snapshot.elements, ...clipboardClips], identity.projectId);
        if (canceled) return;
        revision.current = snapshot.revision ?? null;
        setProjectIdentity({ projectId: identity.projectId, name: identity.name, createdAt: identity.createdAt });
        setStorageStatus('saved');
        setStorageError('');
        const elements = restoreMedia(snapshot.elements, assets);
        setMissingMediaCount(new Set(elements.filter(clip => clip.assetId && !clip.props.src).map(clip => clip.assetId)).size);
        setProject(prev => ({
          ...prev, elements,
          duration: Math.max(INITIAL_DURATION, timelineEnd(elements)),
          tracks: normalizeTrackTypes(snapshot.tracks.length ? snapshot.tracks : DEFAULT_TRACKS),
          markers: snapshot.markers ?? []
        }));
        setPreviewAspectRatio(snapshot.aspectRatio ?? '16:9');
        setSequenceMarks(snapshot.sequenceMarks ?? {});
        setClipboardClips(clips => restoreMedia(clips, assets).filter(clip => !clip.assetId || !!clip.props.src));
      } catch (error) {
        if (!canceled) {
          setStorageStatus('error');
          setStorageError(error instanceof Error ? error.message : 'Reload to retry.');
        }
        console.error('Failed to load project from IndexedDB:', error);
        return;
      }
      if (!canceled) setIsRestoring(false);
    }
    const blocked = () => {
      setStorageStatus('error');
      setStorageError('Close other Motion Labs tabs to finish updating saved project storage.');
    };
    window.addEventListener('motionlabs-storage-blocked', blocked);
    void restore();
    const urls = assetUrls.current;
    return () => {
      canceled = true;
      window.removeEventListener('motionlabs-storage-blocked', blocked);
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      assetMetadata.current.clear();
    };
  }, [normalizeTrackTypes]);

  // Start a transaction after each committed edit. Slow pointer gestures can
  // update the view between frames, but a reload should never have to wait for
  // a debounce timer before the last visible edit begins saving.
  useEffect(() => {
    if (isRestoring) return;
    if (!autosaveReady.current) {
      autosaveReady.current = true;
      return;
    }
    let current = true;
    setStorageStatus('saving');
    const snapshot: ProjectSnapshot = {
      elements: project.elements, tracks: project.tracks, markers: project.markers, aspectRatio: previewAspectRatio, sequenceMarks
    };
    currentWrite.current = currentWrite.current.then(async () => {
      if (!current || switchingProject.current) return;
      try {
        revision.current = await saveProjectState(snapshot, revision.current, projectIdentity);
        if (current) setStorageStatus('saved');
      } catch (error) {
        if (current) {
          setStorageStatus('error');
          setStorageError(error instanceof Error ? error.message : 'Use File → Save project to keep a backup.');
        }
        console.error('Failed to save project to IndexedDB:', error);
      }
    });
    return () => { current = false; };
  }, [project.elements, project.tracks, project.markers, previewAspectRatio, sequenceMarks, isRestoring, projectIdentity]);

  useEffect(() => {
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (storageStatus === 'saved' || isRestoring) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnIfUnsaved);
    return () => window.removeEventListener('beforeunload', warnIfUnsaved);
  }, [storageStatus, isRestoring]);

  const sequenceEnd = useMemo(() => timelineEnd(project.elements), [project.elements]);
  // Handle Theme
  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDarkMode]);

  const toggleTheme = () => {
    setIsDarkMode(prev => {
      const newValue = !prev;
      localStorage.setItem('theme', newValue ? 'dark' : 'light');
      return newValue;
    });
  };

  // Handle Playback Timer
  useEffect(() => {
    let animationFrame: number;
    let lastTime = performance.now();

    const updateLoop = () => {
      const now = performance.now();
      const delta = (now - lastTime) / 1000;
      if (delta < 1 / 30) { animationFrame = requestAnimationFrame(updateLoop); return; }
      lastTime = now;

      if (project.isPlaying) {
        setProject(prev => {
          const currentTime = Math.min(sequenceEnd, prev.currentTime + delta);
          return { ...prev, currentTime, isPlaying: currentTime < sequenceEnd };
        });
        animationFrame = requestAnimationFrame(updateLoop);
      }
    };

    if (project.isPlaying) {
      lastTime = performance.now();
      animationFrame = requestAnimationFrame(updateLoop);
    }

    return () => cancelAnimationFrame(animationFrame);
  }, [project.isPlaying, sequenceEnd]);

  const togglePlay = useCallback(() => {
    setProject(prev => sequenceEnd ? ({
      ...prev, isPlaying: !prev.isPlaying,
      currentTime: !prev.isPlaying && prev.currentTime >= sequenceEnd ? 0 : prev.currentTime
    }) : prev);
  }, [sequenceEnd]);

  useLayoutEffect(() => {
    const workspace = desktopWorkspaceRef.current;
    if (!workspace) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setWorkspaceSize({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(workspace);
    return () => observer.disconnect();
  }, [isMobile, isRestoring]);

  // Save current state to history (call before making changes)
  const saveToHistory = useCallback(() => {
    const { elements, tracks, markers } = latestProject.current;
    historyManager.push({ elements, tracks, markers, aspectRatio: previewAspectRatio });
  }, [previewAspectRatio]);

  // Undo/Redo handlers
  const handleUndo = useCallback(() => {
    const previousState = historyManager.undo({
      elements: project.elements,
      tracks: project.tracks,
      markers: project.markers, aspectRatio: previewAspectRatio
    });
    if (previousState) {
      setPreviewAspectRatio(previousState.aspectRatio ?? '16:9');
      setProject(prev => ({
        ...prev,
        elements: previousState.elements,
        duration: Math.max(INITIAL_DURATION, timelineEnd(previousState.elements)),
        tracks: previousState.tracks,
        markers: previousState.markers,
        selectedElementIds: [],
        selectedElementId: null
      }));
    }
  }, [project.elements, project.tracks, project.markers, previewAspectRatio]);

  const handleRedo = useCallback(() => {
    const nextState = historyManager.redo({
      elements: project.elements,
      tracks: project.tracks,
      markers: project.markers, aspectRatio: previewAspectRatio
    });
    if (nextState) {
      setPreviewAspectRatio(nextState.aspectRatio ?? '16:9');
      setProject(prev => ({
        ...prev,
        elements: nextState.elements,
        duration: Math.max(INITIAL_DURATION, timelineEnd(nextState.elements)),
        tracks: nextState.tracks,
        markers: nextState.markers,
        selectedElementIds: [],
        selectedElementId: null
      }));
    }
  }, [project.elements, project.tracks, project.markers, previewAspectRatio]);

  const selectionIds = project.selectedElementIds.length ? project.selectedElementIds : project.selectedElementId ? [project.selectedElementId] : [];
  const selection = selectedClips(project.elements, selectionIds, project.tracks);
  const editableSelection = selectedClips(project.elements, selectionIds, project.tracks, true);
  const handleCopySelection = () => { if (selection.length) setClipboardClips(structuredClone(selection)); };
  const handleDeleteSelection = (ripple = false) => {
    if (!editableSelection.length || (ripple && !canRippleDelete(project.elements, editableSelection))) return;
    saveToHistory();
    setProject(prev => ({ ...prev, elements: deleteClips(prev.elements, editableSelection, ripple), selectedElementId: null, selectedElementIds: [] }));
  };
  const handleCutSelection = () => {
    if (!editableSelection.length) return;
    setClipboardClips(structuredClone(editableSelection));
    handleDeleteSelection();
  };
  const handlePasteSelection = (insert = false) => {
    if (!clipboardClips.length) return;
    saveToHistory();
    setProject(prev => {
      const pasted = pasteClips(prev.elements, prev.tracks, clipboardClips, prev.currentTime, insert);
      return { ...prev, elements: pasted.elements, tracks: normalizeTrackTypes(pasted.tracks),
        duration: Math.max(prev.duration, ...pasted.elements.map(clip => clip.startTime + clip.duration)),
        selectedElementId: pasted.pastedIds[0] || null, selectedElementIds: pasted.pastedIds };
    });
  };
  const handleDuplicateSelection = () => {
    if (!editableSelection.length) return;
    saveToHistory();
    const copies = cloneClips(editableSelection, timelineEnd(editableSelection));
    setProject(prev => ({ ...prev, elements: [...prev.elements, ...copies], duration: Math.max(prev.duration, timelineEnd(copies)), selectedElementId: copies[0].id, selectedElementIds: copies.map(clip => clip.id) }));
  };
  const handleSelectAll = () => setProject(prev => ({ ...prev, selectedElementIds: prev.elements.map(clip => clip.id), selectedElementId: prev.elements[0]?.id || null }));
  const handleDeselectAll = () => setProject(prev => ({ ...prev, selectedElementId: null, selectedElementIds: [] }));
  const handleNavigateMarker = (direction: 'next' | 'previous') => {
    const markers = [...project.markers].sort((a, b) => a.time - b.time);
    const marker = direction === 'next' ? markers.find(marker => marker.time > project.currentTime + 0.001) : markers.reverse().find(marker => marker.time < project.currentTime - 0.001);
    if (marker) setProject(prev => ({ ...prev, currentTime: marker.time }));
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement)?.closest('[role="dialog"], [role="menu"], [contenteditable="true"]')) return;
      // Ignore if typing in an input
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if (!isMobile && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && /^Digit[1-7]$/.test(e.code)) {
        e.preventDefault();
        const panel = ['project-panel', 'source-panel', 'timeline-panel', 'program-panel',
          'inspector-panel', 'inspector-panel', 'project-panel'][Number(e.code.at(-1)) - 1];
        if (e.code === 'Digit1') setActiveLeftBottomTab('project');
        if (e.code === 'Digit5') setInspectorTab('properties');
        if (e.code === 'Digit6') setInspectorTab('mixer');
        if (e.code === 'Digit7') setActiveLeftBottomTab('effects');
        (e.code === 'Digit2' ? document.querySelector<HTMLElement>('#source-panel .source-monitor') : document.getElementById(panel))?.focus();
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setShowKeyboardShortcuts(true);
        return;
      }
      // Let focused controls keep their native keyboard activation.
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as HTMLElement)?.closest('button, a')) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveProject();
        return;
      }
      // Undo/Redo: Cmd+Z / Cmd+Shift+Z
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }

      // Play/Pause: Spacebar
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        togglePlay();
        return;
      }

      const unmodified = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      if (unmodified && ['i', 'o', ';', "'", 'f'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        if (e.key === 'i' || e.key === 'o') markSequence(e.key === 'i' ? 'in' : 'out');
        if (e.key === ';' || e.key === "'") editMarkedSequence(e.key === ';' ? 'lift' : 'extract');
        if (e.key.toLowerCase() === 'f') void matchFrame();
        return;
      }
      if (unmodified && ['ArrowUp', 'ArrowDown'].includes(e.key) &&
        (e.target as HTMLElement)?.closest('#timeline-panel, .timeline-panel')) {
        e.preventDefault();
        jumpToEdit(e.key === 'ArrowDown' ? 'next' : 'previous');
        return;
      }

      // Tool selection shortcuts (match Premiere Pro)
      const toolShortcuts: Record<string, ToolMode> = {
        'v': 'pointer',
        'a': 'track-select',
        'b': 'ripple-edit',
        'y': 'slip',
        'u': 'slide',
        'n': 'roll',
        'x': 'rate-stretch',
        'h': 'hand',
        'z': 'zoom',
      };
      const toolKey = e.key.toLowerCase();
      if (toolKey === 'c' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setToolMode('blade');
        return;
      }
      if (toolKey === 't' && !e.altKey && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleAddElement(ElementType.TEXT);
        showProperties();
        return;
      }
      if (toolShortcuts[toolKey] && !e.metaKey && !e.ctrlKey) {
        setToolMode(toolShortcuts[toolKey]);
        return;
      }

      // Split: S (Command)
      if (toolKey === 's' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setSnapEnabled(value => !value);
        return;
      }

      const commandKey = e.metaKey || e.ctrlKey;
      if (commandKey && ['c', 'x', 'v', 'a'].includes(toolKey)) {
        e.preventDefault();
        if (toolKey === 'c') handleCopySelection();
        if (toolKey === 'x') handleCutSelection();
        if (toolKey === 'v') handlePasteSelection(e.shiftKey);
        if (toolKey === 'a') e.shiftKey ? handleDeselectAll() : handleSelectAll();
        return;
      }
      if (!commandKey && (toolKey === 'm' || (e.altKey && e.shiftKey && e.code === 'KeyM'))) {
        e.preventDefault();
        if (e.shiftKey) handleNavigateMarker(e.altKey ? 'previous' : 'next');
        else handleAddMarker(project.currentTime);
        return;
      }
      if (commandKey && toolKey === 'k') { e.preventDefault(); handleSplit(); return; }

      if ((e.key === '+' || e.key === '=') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPixelsPerSecond(prev => Math.min(prev * 1.2, 2000));
        return;
      }

      if (e.key === '-' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPixelsPerSecond(prev => Math.max(prev / 1.2, 0.01));
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelection(e.shiftKey);
        return;
      }
      if (toolKey === 'd' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault(); handleDuplicateSelection(); return;
      }

      // Export Media: Ctrl+M / Cmd+M
      if ((e.metaKey || e.ctrlKey) && (e.key === 'm' || e.key === 'M') && !e.shiftKey) {
        e.preventDefault();
        handleExport();
        return;
      }

      // Export Audio: Ctrl+Shift+M / Cmd+Shift+M
      if ((e.metaKey || e.ctrlKey) && (e.key === 'm' || e.key === 'M') && e.shiftKey) {
        e.preventDefault();
        handleExportAudio();
        return;
      }

      // Arrow keys nudge the selected visual clip outside the timeline transport shortcuts.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) &&
        !e.altKey && !commandKey && effectTarget && effectTarget.type !== ElementType.AUDIO) {
        e.preventDefault();
        const amount = e.shiftKey ? 10 : 1;
        const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        const axis = horizontal ? 'x' : 'y';
        const movement = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -amount : amount;
        const position = Math.max(0, Math.min(100, effectTarget[axis] + movement));
        if (position !== effectTarget[axis]) {
          saveToHistory();
          handleUpdateElement(effectTarget.id, { [axis]: position });
        }
        return;
      }


      // Home: Jump to start
      if (e.key === 'Home') {
        e.preventDefault();
        setProject(prev => ({ ...prev, currentTime: 0 }));
        return;
      }

      // End: Jump to end
      if (e.key === 'End') {
        e.preventDefault();
        setProject(prev => ({ ...prev, currentTime: sequenceEnd }));
        return;
      }

      // J/K/L shuttle control (DaVinci style)
      if (e.key === 'j') {
        // Rewind - go back 5 seconds
        setProject(prev => ({ ...prev, currentTime: Math.max(0, prev.currentTime - 5) }));
        return;
      }
      if (e.key === 'k') {
        // Pause
        setProject(prev => ({ ...prev, isPlaying: false }));
        return;
      }
      if (e.key === 'l') {
        // Forward - go forward 5 seconds or play
        setProject(prev => ({
          ...prev,
          currentTime: Math.min(prev.duration, prev.currentTime + 5),
          isPlaying: true
        }));
        return;
      }
      // Group: Cmd+G
      if ((e.metaKey || e.ctrlKey) && e.key === 'g' && !e.shiftKey) {
        e.preventDefault();
        if (project.selectedElementIds.length > 1) {
          handleGroupElements(project.selectedElementIds);
        } else if (project.selectedElementId) {
          // Fallback: If single element selected, try to find continuous block on same track?
          // Or just do nothing. Standard behavior is to need selection.
          // Maybe select all on track? No, that's Cmd+A.
          console.log("Select multiple elements to group.");
        }
        return;
      }

      // Ungroup: Cmd+Shift+G
      if ((e.metaKey || e.ctrlKey) && toolKey === 'g' && e.shiftKey && project.selectedElementId) {
        e.preventDefault();
        const el = project.elements.find(e => e.id === project.selectedElementId);
        if (el && el.groupId) {
          handleUngroupElements(el.groupId);
        }
        return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // Group helpers
  const handleGroupElements = (elementIds: string[]) => {
    elementIds = selectedClips(project.elements, elementIds, project.tracks, true).map(clip => clip.id);
    if (elementIds.length < 2) return;
    const groupId = Math.random().toString(36).substr(2, 9);
    saveToHistory();
    setProject(prev => ({
      ...prev,
      elements: prev.elements.map(el => elementIds.includes(el.id) ? { ...el, groupId } : el)
    }));
  };

  const handleUngroupElements = (groupId: string) => {
    if (project.elements.some(clip => clip.groupId === groupId && project.tracks.find(track => track.id === clip.trackId)?.isLocked)) return;
    saveToHistory();
    setProject(prev => ({
      ...prev,
      elements: prev.elements.map(el => el.groupId === groupId ? { ...el, groupId: undefined } : el)
    }));
  };

  const handleSeek = useCallback((time: number) => {
    setProject(prev => ({ ...prev, currentTime: Math.max(0, Math.min(time, prev.duration)) }));
  }, []);

  const readVideoAudioTrack = async (blob: Blob) => {
    const { Input, BlobSource, ALL_FORMATS } = await import('mediabunny');
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
      return !!await input.getPrimaryAudioTrack();
    } finally {
      input.dispose();
    }
  };

  const createTrackRecord = (id: number, type: Track['type']): Track => ({
    id,
    name: type === 'audio' ? 'Audio' : 'Video',
    isVisible: true,
    isLocked: false,
    type
  });

  const isTrackTypeCompatible = (track: Track, desiredType: Track['type']) => {
    if (desiredType === 'audio') return track.type === 'audio';
    return track.type === 'video' || track.type === 'overlay';
  };

  const findAvailableTrackId = (
    tracks: Track[],
    elements: EditorElement[],
    desiredType: Track['type'],
    startTime: number,
    duration: number,
    preferredTrackId?: number
  ) => {
    const endTime = startTime + duration;

    if (preferredTrackId !== undefined) {
      const preferredTrack = tracks.find(track => track.id === preferredTrackId);
      if (preferredTrack && !preferredTrack.isLocked && isTrackTypeCompatible(preferredTrack, desiredType)) {
        return preferredTrackId;
      }
    }

    const compatibleTracks = [...tracks]
      .filter(track => !track.isLocked && isTrackTypeCompatible(track, desiredType))
      .sort((a, b) => a.id - b.id);

    for (const track of compatibleTracks) {
      const hasOverlap = elements.some(el =>
        el.trackId === track.id &&
        (el.startTime < endTime && (el.startTime + el.duration) > startTime)
      );

      if (!hasOverlap) {
        return track.id;
      }
    }

    return null;
  };

  const handleAddElement = async (type: Exclude<ElementType, ElementType.LEGACY_HTML>, customProps?: any, overrideTrackId?: number, overrideStartTime?: number, placement?: SourcePlacement) => {
    const id = crypto.randomUUID();
    const startTime = Math.max(0, overrideStartTime ?? latestProject.current.currentTime);

    let defaultProps: ElementProps = {};
    let width = 20;
    let height = 10;
    let name = "New Element";
    let duration = 5;

    // Config based on type
    switch (type) {
      case ElementType.TEXT:
        name = "Text Layer";
        defaultProps = { text: "Your title here", color: "#ffffff", fontSize: 24, backgroundColor: "transparent" };
        break;
      case ElementType.SHAPE:
        name = "Rectangle";
        defaultProps = { backgroundColor: "#ef4444", borderRadius: 4, opacity: 1 };
        height = 20;
        break;
      case ElementType.VIDEO:
        name = customProps?.name || "Video Clip";
        defaultProps = { src: customProps?.src, volume: 1, isMuted: false, mediaFitMode: 'fit', hasSourceAudio: customProps?.hasAudio };
        width = 100; height = 100;
        duration = 10;
        break;
      case ElementType.AUDIO:
        name = customProps?.name || "Audio Track";
        defaultProps = { src: customProps?.src, volume: 1, isMuted: false };
        duration = 30;
        break;
      case ElementType.IMAGE:
        name = customProps?.name || "Image";
        defaultProps = { src: customProps?.src, mediaFitMode: 'fit' };
        width = 100; height = 100; // Full size by default
        break;
      case ElementType.ADJUSTMENT:
        name = "Adjustment Layer";
        defaultProps = { opacity: 1, brightness: 1, contrast: 1, saturation: 1 };
        width = 100; height = 100; // Full frame
        duration = 10;
        break;
    }

    const metadata = customProps?.metadata as MediaMetadata | undefined;
    const range = customProps?.range as SourceRange | undefined;
    const mediaOffset = range?.start ?? 0;
    if (metadata?.duration) {
      defaultProps.sourceDuration = metadata.duration;
      duration = range ? Math.min(metadata.duration, range.end) - mediaOffset : metadata.duration;
    }
    if (metadata?.width && metadata?.height) {
      const sourceAspectRatio = metadata.width / metadata.height;
      const layout = getMediaFrameLayout(sourceAspectRatio, parseAspectRatio(previewAspectRatio), defaultProps.mediaFitMode);
      width = layout.width;
      height = layout.height;
      Object.assign(defaultProps, {
        sourceWidth: metadata.width, sourceHeight: metadata.height, sourceAspectRatio, mediaZoom: 1
      });
    }

    const prev = latestProject.current;
    const desiredTrackType: Track['type'] = type === ElementType.AUDIO ? 'audio' : 'video';
    const tracksToAdd: Track[] = [];
    const resolveDestination = (kind: Track['type'], requested: number | undefined) => {
      if (placement && requested !== undefined) {
        const track = prev.tracks.find(item => item.id === requested && isTrackTypeCompatible(item, kind) && !item.isLocked);
        if (!track) throw new Error('That destination track is locked or unavailable. Choose an unlocked track.');
        return track.id;
      }
      const trackId = placement
        ? prev.tracks.filter(track => !track.isLocked && isTrackTypeCompatible(track, kind)).sort((a, b) => a.id - b.id)[0]?.id
        : findAvailableTrackId(prev.tracks, prev.elements, kind, startTime, duration, requested);
      if (trackId != null) return trackId;
      const id = Math.max(-1, ...prev.tracks.map(track => track.id), ...tracksToAdd.map(track => track.id)) + 1;
      tracksToAdd.push(createTrackRecord(id, kind));
      return id;
    };
    const target = desiredTrackType === 'audio' ? placement?.audioTrack : placement?.videoTrack;
    const trackId = resolveDestination(desiredTrackType, target ?? overrideTrackId);
    const newElements: EditorElement[] = [{
      id,
      type,
      trackId,
      name,
      startTime,
      duration,
      mediaOffset,
      x: type === ElementType.VIDEO || type === ElementType.IMAGE ? (100 - width) / 2 : 50 - (width / 2),
      y: type === ElementType.VIDEO || type === ElementType.IMAGE ? (100 - height) / 2 : 50 - (height / 2),
      width,
      height,
      rotation: 0,
      zIndex: prev.elements.length,
      lockAspectRatio: type === ElementType.VIDEO || type === ElementType.IMAGE,
      props: defaultProps,
      ...(customProps?.assetId && { assetId: customProps.assetId })
    } as EditorElement];

    if (type === ElementType.VIDEO && customProps?.src && customProps.hasAudio && placement?.audioTrack !== null) {
      const audioTrackId = resolveDestination('audio', placement?.audioTrack);

      const groupId = id;
      newElements[0] = {
        ...newElements[0],
        groupId,
        props: {
          ...newElements[0].props,
          isMuted: true
        }
      };

      newElements.push({
        id: id + '-audio',
        type: ElementType.AUDIO,
        trackId: audioTrackId,
        name: `${name} (Audio)`,
        startTime,
        duration,
        mediaOffset,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        rotation: 0,
        zIndex: prev.elements.length + 1,
        groupId,
        props: {
          src: customProps.src,
          sourceDuration: defaultProps.sourceDuration,
          volume: 1,
          isMuted: false
        },
        ...(customProps?.assetId && { assetId: customProps.assetId })
      });
    }

    if (type === ElementType.VIDEO && placement?.audioTrack === null) newElements[0].props = { ...defaultProps, isMuted: true };
    const end = startTime + duration;
    const existing = placement
      ? editSequenceRange(prev.elements, prev.tracks, { start: startTime, end }, placement.mode,
        new Set(newElements.map(element => element.trackId)))
      : prev.elements;
    if (!existing) throw new Error('The edit would touch a clip linked to a locked track.');
    const elements = [...existing, ...newElements];
    saveToHistory();
    const updates = {
      tracks: tracksToAdd.length ? normalizeTrackTypes([...prev.tracks, ...tracksToAdd].sort((a, b) => a.id - b.id)) : prev.tracks,
      duration: Math.max(prev.duration, timelineEnd(elements)),
      elements,
      markers: placement?.mode === 'insert'
        ? prev.markers.map(marker => marker.time >= startTime ? { ...marker, time: marker.time + duration } : marker)
        : prev.markers,
      selectedElementId: newElements[0].id,
      selectedElementIds: newElements.map(element => element.id)
    };
    latestProject.current = { ...prev, ...updates };
    setProject(current => ({ ...current, ...updates }));
  };

  const getAssetMetadata = (asset: MediaAsset) => {
    let metadata = assetMetadata.current.get(asset.id);
    if (!metadata) {
      metadata = probeMedia(getAssetUrl(asset), asset.type, asset.blob).then(async metadata => ({
        ...metadata,
        hasAudio: asset.type === ElementType.VIDEO
          ? await readVideoAudioTrack(asset.blob).catch(() => metadata.hasAudio)
          : metadata.hasAudio
      })).catch(error => {
        assetMetadata.current.delete(asset.id);
        throw error;
      });
      assetMetadata.current.set(asset.id, metadata);
    }
    return metadata;
  };

  const handleAddAssetToTrack = async (assetId: string, trackId?: number, time = latestProject.current.currentTime, range?: SourceRange, placement?: SourcePlacement) => {
    const generation = timelineGeneration.current;
    const pending = pendingAssets.current;
    pending.set(assetId, (pending.get(assetId) ?? 0) + 1);
    try {
      const asset = await getAssetById(assetId, projectIdentity.projectId);
      if (!asset || asset.type === ElementType.LEGACY_HTML) throw new Error('This media is no longer in the project library.');
      const src = getAssetUrl(asset);
      const metadata = await getAssetMetadata(asset);
      if (generation !== timelineGeneration.current) return false;
      if (trackId !== undefined) {
        const kind = asset.type === ElementType.AUDIO ? 'audio' : 'video';
        const track = latestProject.current.tracks.find(item => item.id === trackId);
        if (!track || track.isLocked || !isTrackTypeCompatible(track, kind)) {
          throw new Error('Drop the media onto a compatible unlocked track.');
        }
      }
      if (range && (!metadata.duration || range.start < 0 || range.start >= Math.min(metadata.duration, range.end))) {
        throw new Error('Set a source range with the out point after the in point.');
      }
      const audioOnly = asset.type === ElementType.VIDEO && placement?.videoTrack === null;
      if (placement && (asset.type === ElementType.AUDIO || audioOnly) && placement.audioTrack === null) {
        throw new Error('Choose an audio destination track.');
      }
      if (audioOnly && !metadata.hasAudio) throw new Error('This source has no audio track.');
      await handleAddElement(audioOnly ? ElementType.AUDIO : asset.type,
        { src, metadata, hasAudio: metadata.hasAudio, range, name: asset.name, assetId }, trackId, time, placement);
      return true;
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not add media to the timeline.');
      return false;
    } finally {
      const count = pending.get(assetId)! - 1;
      if (count) pending.set(assetId, count);
      else pending.delete(assetId);
    }
  };

  const handleInsertSource = async (clip: SourceClip, range: SourceRange | undefined, placement: SourcePlacement) => {
    if (clip.assetId && await handleAddAssetToTrack(clip.assetId, undefined, latestProject.current.currentTime, range, placement) && isMobile) {
      setFloatingPanel(null);
      setActiveMobileTab('timeline');
    }
  };

  const handlePreviewAsset = (asset: MediaAsset, cue?: SourceClip["cue"]) => {
    setSourceClip({ src: getAssetUrl(asset), assetId: asset.id, name: asset.name, type: asset.type, cue });
    if (isMobile) setFloatingPanel('source');
    void getAssetMetadata(asset).then(({ duration, hasAudio }) => {
      setSourceClip(clip => clip?.assetId === asset.id ? { ...clip, duration, hasAudio } : clip);
    }).catch(() => {});
  };

  const handleDropSource = async (assetId: string) => {
    const generation = timelineGeneration.current;
    try {
      const asset = await getAssetById(assetId, projectIdentity.projectId);
      if (!asset) throw new Error('This media is no longer in the project library.');
      if (generation === timelineGeneration.current) handlePreviewAsset(asset);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not preview media.');
    }
  };

  const frameAtPlayhead = (() => {
    const at = project.currentTime;
    const candidates = project.elements.filter(clip => clip.assetId &&
      clip.startTime <= at && clip.startTime + clip.duration > at &&
      project.tracks.find(track => track.id === clip.trackId)?.isVisible !== false);
    return candidates.filter(clip => clip.type !== ElementType.AUDIO).sort(renderOrder).at(-1) ??
      candidates.sort(renderOrder).at(-1);
  })();

  async function matchFrame() {
    if (!frameAtPlayhead?.assetId) return;
    try {
      const media = await getAssetById(frameAtPlayhead.assetId, projectIdentity.projectId);
      if (!media) throw new Error('The source media is unavailable.');
      handlePreviewAsset(media, { time: sourceTimeAt(frameAtPlayhead, project.currentTime) });
      if (!isMobile) document.querySelector<HTMLElement>('#source-panel .source-monitor')?.focus();
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Could not match the source frame.');
    }
  }

  const markedRange: EditRange | undefined = sequenceMarks.in !== undefined && sequenceMarks.out !== undefined &&
    sequenceMarks.out > sequenceMarks.in ? { start: sequenceMarks.in, end: sequenceMarks.out } : undefined;

  function markSequence(edge: 'in' | 'out') {
    const time = Math.max(0, Math.min(sequenceEnd, latestProject.current.currentTime));
    setSequenceMarks(previous => {
      if (edge === 'in' && previous.out !== undefined && time >= previous.out) return { in: time };
      if (edge === 'out' && previous.in !== undefined && time <= previous.in) return { out: time };
      return { ...previous, [edge]: time };
    });
  }

  function editMarkedSequence(mode: 'lift' | 'extract') {
    if (!markedRange) return;
    const elements = editSequenceRange(project.elements, project.tracks, markedRange, mode);
    if (!elements || elements.length === project.elements.length &&
      elements.every((clip, index) => clip === project.elements[index])) return;
    const { start, end } = markedRange;
    saveToHistory();
    setProject(prev => ({
      ...prev, elements, duration: Math.max(INITIAL_DURATION, timelineEnd(elements)), currentTime: start, isPlaying: false,
      selectedElementId: null, selectedElementIds: [],
      markers: mode === 'extract' ? prev.markers.filter(marker => marker.time < start || marker.time >= end)
        .map(marker => marker.time < end ? marker : { ...marker, time: marker.time - end + start }) : prev.markers
    }));
    setSequenceMarks({});
  }

  function jumpToEdit(direction: 'previous' | 'next') {
    const time = project.currentTime;
    const positions = [0, sequenceEnd, ...project.elements.flatMap(clip => [clip.startTime, clip.startTime + clip.duration])];
    const next = direction === 'next' ? Math.min(...positions.filter(position => position > time + 0.001)) :
      Math.max(...positions.filter(position => position < time - 0.001));
    if (Number.isFinite(next)) handleSeek(next);
  }

  const addCaptionCues = (cues: CaptionCue[], name: string, existingTrackId?: number) => {
    const current = latestProject.current;
    const existing = current.tracks.find(track => track.id === existingTrackId && track.type === 'caption');
    if (existing?.isLocked || !cues.length) return;
    const id = existing?.id ?? Math.max(-1, ...current.tracks.map(track => track.id)) + 1;
    const track: Track = existing ?? { id, name, type: 'caption', isVisible: true, isLocked: false };
    const added: EditorElement[] = cues.map(cue => ({
      id: crypto.randomUUID(), type: ElementType.TEXT, trackId: id,
      name: cue.text.split('\n')[0].slice(0, 45),
      startTime: cue.start, duration: cue.end - cue.start, mediaOffset: 0,
      x: 8, y: 83, width: 84, height: 12, rotation: 0, zIndex: 0,
      props: { isCaption: true, text: cue.text, color: '#ffffff', backgroundColor: '#000000b3', fontSize: 44, fontWeight: 600 }
    }));
    saveToHistory();
    const elements = [...current.elements, ...added];
    setProject(prev => ({
      ...prev, elements, tracks: existing ? prev.tracks : [...prev.tracks, track],
      duration: Math.max(prev.duration, timelineEnd(elements)), selectedElementId: added[0].id, selectedElementIds: [added[0].id]
    }));
  };

  const addCaptionAtPlayhead = (trackId?: number) => {
    const start = project.currentTime;
    const captions = project.elements.filter(clip => clip.trackId === trackId && clip.props.isCaption);
    const existing = captions.find(clip => clip.startTime <= start && clip.startTime + clip.duration > start);
    if (existing) {
      selectCaption(existing);
      return;
    }
    const end = Math.min(start + 2, ...captions.filter(clip => clip.startTime > start).map(clip => clip.startTime));
    addCaptionCues([{ start, end, text: 'New caption' }], 'Captions', trackId);
    if (!isMobile) showProperties();
  };

  const selectCaption = (clip: EditorElement) => {
    handleSelectElement(clip.id);
    handleSeek(clip.startTime);
    if (isMobile) setFloatingPanel(null);
    showProperties();
  };

  const handleRemovedAsset = (assetId: string) => {
    const url = assetUrls.current.get(assetId);
    if (url) URL.revokeObjectURL(url);
    assetUrls.current.delete(assetId);
    assetMetadata.current.delete(assetId);
    historyManager.forgetAsset(assetId);
    if (sourceClip?.assetId === assetId) setSourceClip(null);
    setClipboardClips(clips => clips.filter(clip => clip.assetId !== assetId));
  };

  const assetInUse = (assetId: string) => pendingAssets.current.has(assetId) ||
    latestProject.current.elements.some(clip => clip.assetId === assetId);

  const handleSelectElement = (id: string | null) => {
    setProject(prev => ({
      ...prev,
      selectedElementId: id,
      selectedElementIds: id ? [id] : []
    }));
  };

  const handleToggleSelectElement = (id: string) => {
    setProject(prev => {
      const isSelected = prev.selectedElementIds.includes(id);
      let newIds: string[];
      let newPrimary = prev.selectedElementId;

      if (isSelected) {
        newIds = prev.selectedElementIds.filter(eid => eid !== id);
        if (newPrimary === id) {
          newPrimary = newIds.length > 0 ? newIds[newIds.length - 1] : null;
        }
      } else {
        newIds = [...prev.selectedElementIds, id];
        newPrimary = id;
      }

      return {
        ...prev,
        selectedElementId: newPrimary,
        selectedElementIds: newIds
      };
    });
  };

  const handleUpdateTrack = (id: number, updates: Partial<Track>) => {
    saveToHistory();
    setProject(prev => ({ ...prev, tracks: prev.tracks.map(track => track.id === id ? { ...track, ...updates } : track) }));
  };

  const handleSelectClips = (ids: string[]) =>
    setProject(prev => ({ ...prev, selectedElementId: ids[0] ?? null, selectedElementIds: ids }));

  const handleTimelineEdit = (updates: [string, Partial<EditorElement>][], first: boolean) => {
    if (first) saveToHistory();
    const byId = new Map(updates);
    setProject(prev => {
      const elements = prev.elements.map(clip => byId.has(clip.id) ? { ...clip, ...byId.get(clip.id) } : clip);
      return { ...prev, elements, duration: Math.max(INITIAL_DURATION, timelineEnd(elements)) };
    });
  };

  const handleUpdateElement = (id: string, updates: Partial<EditorElement>) => {
    setProject(prev => ({
      ...prev,
      elements: prev.elements.map(clip =>
        clip.id === id && !prev.tracks.find(track => track.id === clip.trackId)?.isLocked ? { ...clip, ...updates } : clip)
    }));
  };

  const handlePropertyUpdate = (id: string, updates: Partial<EditorElement>) => {
    const clip = project.elements.find(element => element.id === id);
    if (!clip || !editableSelection.some(element => element.id === id)) return;
    const timing: Partial<ElementProps> = {};
    for (const key of ['playbackRate', 'isReversed', 'isFreezeFrame'] as const) {
      if (updates.props && updates.props[key] !== clip.props[key]) Object.assign(timing, { [key]: updates.props[key] });
    }
    if (!Object.keys(timing).length) {
      saveToHistory();
      handleUpdateElement(id, updates);
      return;
    }
    const linked = selectedClips(project.elements, [id], project.tracks, true)
      .filter(element => element.id === id || !!clip.assetId && clip.assetId === element.assetId);
    const durations = linked.map(element => timing.playbackRate
      ? element.duration * (element.props.playbackRate ?? 1) / timing.playbackRate : element.duration);
    saveToHistory();
    setProject(prev => {
      const elements = prev.elements.map(element => {
        const index = linked.findIndex(item => item.id === element.id);
        if (index < 0) return element;
        return { ...element, ...(element.id === id ? updates : {}), duration: durations[index],
          props: { ...(element.id === id ? updates.props : element.props), ...timing } };
      });
      return { ...prev, elements, duration: Math.max(INITIAL_DURATION, timelineEnd(elements)) };
    });
  };

  const handleDeleteElement = (id: string) => {
    const clips = selectedClips(project.elements, [id], project.tracks, true);
    if (!clips.length) return;
    saveToHistory();
    setProject(prev => ({
      ...prev,
      elements: deleteClips(prev.elements, clips),
      selectedElementId: null,
      selectedElementIds: []
    }));
  };

  const splitAt = (time: number, ids: string[]) => {
    const clips = splittableClips(project.elements, project.tracks, time, ids);
    if (!clips.length) return;
    saveToHistory();
    setProject(prev => ({
      ...prev, elements: splitClips(prev.elements, clips, time),
      selectedElementId: null, selectedElementIds: []
    }));
  };
  const canSplit = splittableClips(project.elements, project.tracks, project.currentTime, selectionIds).length > 0;
  const handleSplit = () => splitAt(project.currentTime, selectionIds);
  const handleSplitElement = (id: string, time: number) => splitAt(time, [id]);

  // Split Audio from Video - extracts audio to a new track below the video
  const handleSplitAudio = (videoElementId: string) => {
    const video = project.elements.find(clip => clip.id === videoElementId);
    if (!video || video.props.hasSourceAudio === false || video.props.isMuted || project.tracks.find(track => track.id === video.trackId)?.isLocked) return;
    saveToHistory();
    setProject(prev => {
      const videoElement = prev.elements.find(el => el.id === videoElementId);
      if (!videoElement || videoElement.type !== ElementType.VIDEO) {
        return prev;
      }

      // Find the video's track
      const videoTrackId = videoElement.trackId;

      // Create a new track ID that will be inserted below the video track
      // We need to shift all tracks with id > videoTrackId up by 1
      const newAudioTrackId = videoTrackId + 1;

      // Update existing tracks: shift IDs for tracks below the video track
      const updatedTracks = prev.tracks.map(track => {
        if (track.id > videoTrackId) {
          return { ...track, id: track.id + 1 };
        }
        return track;
      });

      // Update elements on shifted tracks
      const updatedElements = prev.elements.map(el => {
        if (el.trackId > videoTrackId) {
          return { ...el, trackId: el.trackId + 1 };
        }
        return el;
      });

      // Create the new audio track with proper naming
      const newLayerNumber = prev.tracks.length + 1;
      const newAudioTrack: Track = {
        id: newAudioTrackId,
        name: `Audio ${newLayerNumber}`,
        isVisible: true,
        isLocked: false,
        type: 'audio'
      };

      // Insert the new track at the correct position
      const trackIndex = updatedTracks.findIndex(t => t.id > videoTrackId);
      if (trackIndex === -1) {
        updatedTracks.push(newAudioTrack);
      } else {
        updatedTracks.splice(trackIndex, 0, newAudioTrack);
      }

      // Create the audio element with the same timing as the video
      const newAudioId = Math.random().toString(36).substr(2, 9);
      const audioElement: EditorElement = {
        id: newAudioId,
        type: ElementType.AUDIO,
        trackId: newAudioTrackId,
        name: `${videoElement.name} (Audio)`,
        startTime: videoElement.startTime,
        duration: videoElement.duration,
        mediaOffset: videoElement.mediaOffset,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        rotation: 0,
        zIndex: updatedElements.length, // Add zIndex
        props: {
          src: videoElement.props.src,
          sourceDuration: videoElement.props.sourceDuration,
          playbackRate: videoElement.props.playbackRate,
          isReversed: videoElement.props.isReversed,
          isFreezeFrame: videoElement.props.isFreezeFrame,
          volume: videoElement.props.volume ?? 1,
          isMuted: false
        },
        assetId: videoElement.assetId // Preserve asset reference
      };

      // Mute the original video
      const finalElements = updatedElements.map(el => {
        if (el.id === videoElementId) {
          return { ...el, props: { ...el.props, isMuted: true } };
        }
        return el;
      });

      // Add the new audio element
      finalElements.push(audioElement);

      // Sort tracks by ID
      updatedTracks.sort((a, b) => a.id - b.id);

      return {
        ...prev,
        tracks: updatedTracks,
        elements: finalElements,
        selectedElementId: newAudioId,
        selectedElementIds: [newAudioId]
      };
    });
  };

  // Delete a track and all its elements
  const handleDeleteTrack = (trackId: number) => {
    if (project.tracks.length <= 1 || project.tracks.find(track => track.id === trackId)?.isLocked) return;
    saveToHistory();
    setProject(prev => {
      // Don't allow deleting if only one track remains
      if (prev.tracks.length <= 1) {
        return prev;
      }

      // Remove elements on this track
      const remainingElements = prev.elements.filter(el => el.trackId !== trackId);

      // Remove the track
      const remainingTracks = prev.tracks.filter(t => t.id !== trackId);

      return {
        ...prev,
        tracks: normalizeTrackTypes(remainingTracks),
        elements: remainingElements,
        duration: Math.max(INITIAL_DURATION, timelineEnd(remainingElements)),
        selectedElementId: null,
        selectedElementIds: []
      };
    });
  };

  const closeTimeRanges = (ranges: [number, number][]) => {
    if (!ranges.length) return;
    const locked = new Set(project.tracks.filter(track => track.isLocked).map(track => track.id));
    const patches = project.elements.flatMap(clip => {
      const shift = ranges.reduce((total, [start, end]) => total + (end <= clip.startTime + 1e-7 ? end - start : 0), 0);
      return shift > 0 ? [[clip.id, { startTime: Math.max(0, clip.startTime - shift) }] as [string, Partial<EditorElement>]] : [];
    });
    // Sequence gaps shift all later tracks together, or leave the sequence intact if a locked clip would move.
    if (project.elements.some(clip => locked.has(clip.trackId) && patches.some(([id]) => id === clip.id))) return;
    handleTimelineEdit(patches, true);
  };

  const sequenceGaps = () => emptySequenceRanges(project.elements).filter(([, end]) =>
    !project.elements.some(clip => clip.startTime >= end && project.tracks.some(track => track.id === clip.trackId && track.isLocked))
  );
  const compactedClips = useMemo(() => compactTrackGaps(project.elements, project.tracks), [project.elements, project.tracks]);
  const handleCloseGaps = () => handleTimelineEdit(compactedClips, true);
  const handleCloseGap = (_trackId: number, gapStart: number, gapEnd: number) =>
    closeTimeRanges(sequenceGaps().filter(([start, end]) => start >= gapStart - 1e-7 && end <= gapEnd + 1e-7));

  // Timeline Markers Handlers
  const handleAddMarker = (time: number) => {
    const newMarker: Marker = {
      id: Math.random().toString(36).substr(2, 9),
      time,
      name: 'Marker',
      color: 'blue'
    };
    saveToHistory();
    setProject(prev => ({
      ...prev,
      markers: [...prev.markers, newMarker].sort((a, b) => a.time - b.time)
    }));
  };

  const handleUpdateMarker = (id: string, updates: Partial<Marker>) => {
    saveToHistory();
    setProject(prev => ({
      ...prev,
      markers: prev.markers.map(m => m.id === id ? { ...m, ...updates } : m).sort((a, b) => a.time - b.time)
    }));
  };

  const handleDeleteMarker = (id: string) => {
    saveToHistory();
    setProject(prev => ({
      ...prev,
      markers: prev.markers.filter(m => m.id !== id)
    }));
  };

  const handleExport = (mode?: 'video' | 'audio') => {
    setExportInitialType(mode);
    setIsExportModalOpen(true);
  };

  const handleExportAudio = () => {
    handleExport('audio');
  };

  const startExport = async (options: ExportOptions) => {
    if (exportController.current) return;
    const isAudioExport = options.mediaType === 'audio';
    const duration = timelineEnd(project.elements);
    if (duration <= 0) return;
    if (!isAudioExport && supportedExportFormats.length === 0) {
      alert('Video export requires a browser with WebCodecs support, such as a recent Chrome, Edge, or Safari.');
      return;
    }
    const controller = new AbortController();
    exportController.current = controller;
    setExportProgress(0);
    try {
      setProject(prev => ({ ...prev, isExporting: true, isPlaying: false }));
      if (isAudioExport) {
        await exportProjectAudio({
          elements: project.elements, tracks: project.tracks, duration, signal: controller.signal,
          options: { filename: options.filename, formatId: options.audioFormatId || 'wav', mimeType: options.mimeType || 'audio/wav', sampleRate: options.sampleRate || 48000, channels: options.channels || 2, bitrateKbps: options.bitrateKbps || 256, matchBitrate: options.matchAudioBitrate },
          onProgress: setExportProgress
        });
      } else {
        await exportProjectVideo({
          elements: project.elements, tracks: project.tracks, duration, signal: controller.signal,
          aspectRatio: previewAspectRatio, options,
          onProgress: time => setExportProgress(time / duration)
        });
      }
      setIsExportModalOpen(false); setExportInitialType(undefined);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        console.error(error);
        if (error instanceof DOMException && error.name === 'OperationError') {
          throw new Error('The browser encoder stopped while rendering. Try a lower resolution or frame rate, or choose another format.');
        }
        throw error;
      }
    } finally {
      exportController.current = null;
      setProject(prev => ({ ...prev, isExporting: false, isPlaying: false }));
    }
  };

  const activeSnapshot = (): ProjectSnapshot => ({
    elements: latestProject.current.elements, tracks: latestProject.current.tracks,
    markers: latestProject.current.markers, aspectRatio: previewAspectRatio, sequenceMarks
  });

  const handleSaveProject = async () => {
    if (switchingProject.current || isRestoring) return false;
    const snapshot = activeSnapshot();
    let saved = false;
    setSaveNotice('');
    setStorageStatus('saving');
    currentWrite.current = currentWrite.current.then(async () => {
      try {
        revision.current = await saveProjectState(snapshot, revision.current, projectIdentity);
        setStorageStatus('saved');
        setStorageError('');
        setSaveNotice('Project saved locally');
        saved = true;
      } catch (error) {
        setStorageStatus('error');
        setStorageError(error instanceof Error ? error.message : 'Could not save the project.');
      }
    });
    await currentWrite.current;
    return saved;
  };

  const renameLocalProject = async (id: string, name: string) => {
    if (id !== projectIdentity.projectId) {
      await renameProject(id, name);
      return;
    }
    const renaming = currentWrite.current.then(async () => {
      const renamed = await renameProject(id, name, revision.current);
      revision.current = renamed.revision ?? null;
      setProjectIdentity({ projectId: id, name: renamed.name, createdAt: renamed.createdAt });
    });
    currentWrite.current = renaming.catch(() => {});
    await renaming;
    if (projectDialog === 'rename') setProjectDialog(null);
  };

  const switchLocalProject = async (destination: Parameters<typeof switchProject>[3], assets: MediaAsset[] = []) => {
    if (switchingProject.current || exportController.current) throw new Error('Finish the current operation before switching projects.');
    switchingProject.current = true;
    timelineGeneration.current++;
    try {
      await currentWrite.current;
      const next = await switchProject(activeSnapshot(), projectIdentity, revision.current, destination);
      historyManager.clear();
      for (const url of assetUrls.current.values()) URL.revokeObjectURL(url);
      assetUrls.current.clear();
      assetMetadata.current.clear();
      const elements = restoreMedia(next.elements, assets);
      setMissingMediaCount(new Set(elements.filter(clip => clip.assetId && !clip.props.src).map(clip => clip.assetId)).size);
      revision.current = next.revision ?? null;
      setProjectIdentity({ projectId: next.projectId, name: next.name, createdAt: next.createdAt });
      setProject(prev => ({
        ...prev, elements, tracks: normalizeTrackTypes(next.tracks.length ? next.tracks : DEFAULT_TRACKS),
        markers: next.markers ?? [], selectedElementId: null, selectedElementIds: [],
        duration: Math.max(INITIAL_DURATION, timelineEnd(elements)), isPlaying: false, currentTime: 0
      }));
      setClipboardClips([]);
      setPixelsPerSecond(PIXELS_PER_SECOND_DEFAULT);
      setToolMode('pointer');
      setPreviewAspectRatio(next.aspectRatio ?? '16:9');
      setSourceClip(null);
      setSequenceMarks(next.sequenceMarks ?? {});
      setFloatingPanel(null);
      setStorageStatus('saved');
      setStorageError('');
      setProjectDialog(null);
    } finally {
      switchingProject.current = false;
    }
  };

  const createLocalProject = (name: string) => switchLocalProject({
    name, snapshot: { elements: [], tracks: DEFAULT_TRACKS, markers: [], aspectRatio: '16:9' }
  });

  const openLocalProject = async (id: string) => {
    const archive = await loadArchivedProject(id);
    const assets = await loadProjectSources(archive.elements, id);
    await switchLocalProject(id, assets);
  };

  const importLocalProject = async () => {
    const file = await openProjectFilePicker();
    if (!file) return;
    const loaded = await loadProjectFromFile(file);
    await switchLocalProject(loaded, loaded.files.map(asset => ({ ...asset, createdAt: Date.now() })));
  };

  const backupLocalProject = async (id: string) => {
    if (id === projectIdentity.projectId) {
      await saveProjectToFile(activeSnapshot(), projectIdentity.name, id);
    } else {
      const archive = await loadArchivedProject(id);
      const { elements, tracks, markers, aspectRatio, sequenceMarks } = archive;
      await saveProjectToFile({ elements, tracks, markers, aspectRatio, sequenceMarks }, archive.name, id);
    }
  };

  const assetPanelProps = {
    onAddElement: handleAddElement,
    onPreviewAsset: handlePreviewAsset,
    onRemoveAsset: handleRemovedAsset,
    isAssetInUse: assetInUse,
    projectId: projectIdentity.projectId
  };

  const selectedElement = project.elements.find(el => el.id === project.selectedElementId) || null;

  const effectTarget = selectedElement && editableSelection.some(clip => clip.id === selectedElement.id) ? selectedElement : null;
  const showProperties = () => { setInspectorTab('properties'); if (isMobile) setActiveMobileTab('properties'); };
  const fitTimeline = () => {
    const width = document.querySelector('.timeline-panel')?.clientWidth || window.innerWidth;
    const end = Math.max(1, ...project.elements.map(clip => clip.startTime + clip.duration));
    setPixelsPerSecond(Math.max(0.01, Math.min(2000, (width - (isMobile ? 156 : TIMELINE_TRACK_HEADER_WIDTH) - 40) / end)));
  };
  const changeWorkspace = (mode: WorkspaceMode) => {
    setWorkspaceMode(mode);
    setWorkspaceOverrides({});
    setInspectorTab(WORKSPACE_PRESETS[mode].inspector);
    if (mode === 'edit') setActiveLeftBottomTab('project');
  };
  const resetWorkspace = () => {
    changeWorkspace('edit');
    setActiveMobileTab('timeline');
    setToolMode('pointer');
  };
  const showMixer = () => isMobile ? setFloatingPanel('audio') : setInspectorTab('mixer');
  const showSource = () => {
    if (isMobile) setFloatingPanel('source');
    else document.querySelector<HTMLElement>('#source-panel .source-monitor')?.focus();
  };
  const mixerTracks = useMemo(() => project.tracks.filter(track => track.type === 'audio' ||
    project.elements.some(clip => clip.trackId === track.id && clip.type === ElementType.VIDEO &&
    !clip.props.isMuted && clip.props.hasSourceAudio !== false)), [project.tracks, project.elements]);
  const commandMenus: EditorMenus = {
    Edit: [
      { label: 'Undo', shortcut: '⌘/Ctrl Z', action: handleUndo, disabled: !historyManager.canUndo() },
      { label: 'Redo', shortcut: '⇧ ⌘/Ctrl Z', action: handleRedo, disabled: !historyManager.canRedo() },
      { label: 'Cut', shortcut: '⌘/Ctrl X', action: handleCutSelection, disabled: !editableSelection.length },
      { label: 'Copy', shortcut: '⌘/Ctrl C', action: handleCopySelection, disabled: !selection.length },
      { label: 'Paste', shortcut: '⌘/Ctrl V', action: () => handlePasteSelection(), disabled: !clipboardClips.length },
      { label: 'Paste insert', shortcut: '⇧ ⌘/Ctrl V', action: () => handlePasteSelection(true), disabled: !clipboardClips.length },
      { label: 'Select all', shortcut: '⌘/Ctrl A', action: handleSelectAll, disabled: !project.elements.length },
      { label: 'Deselect all', shortcut: '⇧ ⌘/Ctrl A', action: handleDeselectAll, disabled: !selection.length }
    ],
    Clip: [
      { label: 'Rename…', action: () => { setRenameValue(selectedElement?.name || ''); setFloatingPanel('rename'); }, disabled: !selectedElement || !editableSelection.some(clip => clip.id === selectedElement.id) },
      { label: 'Duplicate', shortcut: 'D', action: handleDuplicateSelection, disabled: !editableSelection.length },
      { label: 'Delete', shortcut: 'Delete', action: () => handleDeleteSelection(), disabled: !editableSelection.length },
      { label: 'Ripple delete', shortcut: '⇧ Delete', action: () => handleDeleteSelection(true), disabled: !canRippleDelete(project.elements, editableSelection) },
      { label: 'Split at playhead', shortcut: '⌘/Ctrl K', action: handleSplit, disabled: !canSplit },
      { label: 'Match source frame', shortcut: 'F', action: matchFrame, disabled: !frameAtPlayhead },
      { label: 'Speed and duration controls', action: showProperties, disabled: !selectedElement },
      { label: 'Group clips', action: () => handleGroupElements(editableSelection.map(clip => clip.id)), disabled: editableSelection.length < 2 },
      { label: 'Ungroup clips', action: () => { saveToHistory(); setProject(prev => ({ ...prev, elements: prev.elements.map(clip => editableSelection.some(selected => selected.id === clip.id) ? { ...clip, groupId: undefined } : clip) })); }, disabled: !editableSelection.some(clip => clip.groupId) }
    ],
    Sequence: [
      { label: 'Add video track', action: () => { saveToHistory(); setProject(prev => ({ ...prev, tracks: normalizeTrackTypes([...prev.tracks, createTrackRecord(Math.max(-1, ...prev.tracks.map(track => track.id)) + 1, 'video')]) })); } },
      { label: 'Add audio track', action: () => { saveToHistory(); setProject(prev => ({ ...prev, tracks: normalizeTrackTypes([...prev.tracks, createTrackRecord(Math.max(-1, ...prev.tracks.map(track => track.id)) + 1, 'audio')]) })); } },
      { label: 'Delete selected clip’s track', action: () => selectedElement && handleDeleteTrack(selectedElement.trackId), disabled: !selectedElement || project.tracks.length <= 1 || !!project.tracks.find(track => track.id === selectedElement?.trackId)?.isLocked },
      { label: 'Snap in timeline', checked: snapEnabled, action: () => setSnapEnabled(value => !value) },
      { label: 'Close gaps', action: handleCloseGaps, disabled: !compactedClips.length },
      { label: 'Mark sequence in', shortcut: 'I', action: () => markSequence('in'), disabled: !sequenceEnd },
      { label: 'Mark sequence out', shortcut: 'O', action: () => markSequence('out'), disabled: !sequenceEnd },
      { label: 'Clear sequence marks', action: () => setSequenceMarks({}), disabled: sequenceMarks.in === undefined && sequenceMarks.out === undefined },
      { label: 'Lift marked range', shortcut: ';', action: () => editMarkedSequence('lift'), disabled: !markedRange },
      { label: 'Extract marked range', shortcut: "'", action: () => editMarkedSequence('extract'), disabled: !markedRange }
    ],
    Markers: [
      { label: 'Add marker', shortcut: 'M', action: () => handleAddMarker(project.currentTime) },
      { label: 'Next marker', shortcut: '⇧ M', action: () => handleNavigateMarker('next'), disabled: !project.markers.some(marker => marker.time > project.currentTime + 0.001) },
      { label: 'Previous marker', shortcut: '⌥/Alt ⇧ M', action: () => handleNavigateMarker('previous'), disabled: !project.markers.some(marker => marker.time < project.currentTime - 0.001) },
      { label: 'Clear all markers', action: () => { saveToHistory(); setProject(prev => ({ ...prev, markers: [] })); }, disabled: !project.markers.length }
    ],
    Graphics: [
      { label: 'New text layer', action: () => { void handleAddElement(ElementType.TEXT); } },
      { label: 'New shape layer', action: () => { void handleAddElement(ElementType.SHAPE); } },
      { label: 'New adjustment layer', action: () => { void handleAddElement(ElementType.ADJUSTMENT); } },
      { label: 'Captions', action: () => isMobile ? setFloatingPanel('captions') : setActiveLeftBottomTab('captions') }
    ],
    View: [
      { label: 'Zoom timeline in', action: () => setPixelsPerSecond(value => Math.min(2000, value * 1.2)) },
      { label: 'Zoom timeline out', action: () => setPixelsPerSecond(value => Math.max(0.01, value / 1.2)) },
      { label: 'Fit sequence in timeline', action: fitTimeline }
    ],
    Window: [
      { label: 'Source monitor', action: showSource },
      { label: 'Project', action: () => { setActiveLeftBottomTab('project'); if (isMobile) setActiveMobileTab('assets'); } },
      { label: 'Effects', action: () => isMobile ? setFloatingPanel('effects') : setActiveLeftBottomTab('effects') },
      { label: 'Effect controls', action: showProperties },
      { label: 'Color', action: () => { setInspectorTab('color'); if (isMobile) setActiveMobileTab('properties'); } },
      { label: 'Audio mixer', action: showMixer },
      { label: 'Reset workspace', action: resetWorkspace }
    ],
    Help: [
      { label: 'Keyboard shortcuts', action: () => setShowKeyboardShortcuts(true) },
      updateBridge ? { label: 'Check for updates', action: openUpdates } : {
        label: 'Download Motion Labs Desktop', action: () => { window.open('https://github.com/RonitGandotra05/motion-labs/releases/latest', '_blank', 'noopener,noreferrer'); }
      }
    ]
  };

  const preview = (
    <VideoPreview
      tracks={project.tracks}
      currentTime={project.currentTime}
      isPlaying={project.isPlaying}
      elements={project.elements}
      selectedElementId={project.selectedElementId}
      onSelectElement={handleSelectElement}
      onBeginGeometryEdit={saveToHistory}
      onUpdateElement={handleUpdateElement}
      onTimeUpdate={handleSeek}
      togglePlay={togglePlay}
      aspectRatio={previewAspectRatio}
      onAspectRatioChange={applyPreviewAspectRatio}
      onResetSelectedMediaToFrame={resetSelectedMediaToFrame}
      duration={sequenceEnd}
      onAudioLevels={setAudioLevels}
    />
  );
  const timeline = (
    <Timeline key={projectIdentity.projectId}
      trackHeaderWidth={isMobile ? 156 : undefined}
      tracks={project.tracks}
      elements={project.elements}
      currentTime={project.currentTime}
      duration={project.duration}
      onSeek={handleSeek}
      onSelectElement={handleSelectElement}
      onToggleSelectElement={handleToggleSelectElement}
      selectedElementId={project.selectedElementId}
      selectedElementIds={project.selectedElementIds}
      onEditClips={handleTimelineEdit}
      onSelectClips={handleSelectClips}
      pixelsPerSecond={pixelsPerSecond}
      setPixelsPerSecond={setPixelsPerSecond}
      onAddAsset={handleAddAssetToTrack}
      onDeleteTrack={handleDeleteTrack}
      onUpdateTrack={handleUpdateTrack}
      snapEnabled={snapEnabled}
      onToggleSnap={() => setSnapEnabled(!snapEnabled)}
      onCloseGaps={handleCloseGaps}
      canCloseGaps={compactedClips.length > 0}
      onCloseGap={handleCloseGap}
      markers={project.markers}
      onAddMarker={handleAddMarker}
      onUpdateMarker={handleUpdateMarker}
      onDeleteMarker={handleDeleteMarker}
      toolMode={toolMode}
      sequenceMarks={sequenceMarks}
      onSplitElement={handleSplitElement}
    />
  );
  const captionsPanel = (
    <CaptionsPanel tracks={project.tracks} elements={project.elements} selectedId={project.selectedElementId}
      onImport={(cues, name) => addCaptionCues(cues, name.replace(/\.srt$/i, '') || 'Captions')}
      onAdd={addCaptionAtPlayhead} onSelect={selectCaption} />
  );
  const inspector = inspectorTab === 'mixer' ? (
    <AudioMixerPanel levels={audioLevels} tracks={mixerTracks} onUpdateTrack={handleUpdateTrack} />
  ) : inspectorTab === 'color' ? (
    <ColorPanel element={effectTarget} onUpdate={handlePropertyUpdate} />
  ) : (
    <PropertiesPanel element={effectTarget} onUpdate={handlePropertyUpdate} onDelete={handleDeleteElement}
      onSplitAudio={handleSplitAudio} frameAspectRatio={previewAspectRatio} />
  );

  if (isRestoring) return (
    <main className="editor-shell grid place-items-center bg-pp-darkest text-pp-text">
      <div role="status">{storageStatus === 'error' ? storageError || 'Local project storage is unavailable. Reload to retry.' : 'Restoring project…'}</div>
    </main>
  );

  return (
    <div className="editor-shell flex flex-col overflow-hidden bg-pp-darkest text-pp-text">
      <div className="sr-only" role="status" aria-label="Project autosave">{storageStatus === 'saving' ? 'Saving project' : storageStatus === 'saved' ? 'Project saved locally' : 'Autosave failed'}</div>
      {saveNotice && <div className="editor-save-notice" role="status">{saveNotice}</div>}
      {storageStatus === 'error' && <div role="alert" className="bg-red-950 px-3 py-2 text-sm text-red-100">Project autosave failed. {storageError}</div>}
      {missingMediaCount > 0 && <div role="alert" className="bg-red-950 px-3 py-2 text-sm text-red-100">
        {missingMediaCount} source {missingMediaCount === 1 ? 'file is' : 'files are'} unavailable in this browser. Your timeline has been preserved.
      </div>}
      <MenuBar
        commandMenus={commandMenus}
        onNew={() => setProjectDialog('new')}
        onSave={handleSaveProject}
        onBackup={() => void backupLocalProject(projectIdentity.projectId).catch(error => alert(String(error.message ?? error)))}
        onRename={() => setProjectDialog('rename')}
        onLoad={() => setProjectDialog('open')}
        projectName={projectIdentity.name}
        onExport={() => handleExport()}
        onExportAudio={handleExportAudio}
        onToggleTheme={toggleTheme}
        isDarkMode={isDarkMode}
        activeWorkspace={workspaceMode}
        onWorkspaceChange={changeWorkspace}
        onUpdateAvailable={updateState && ['available', 'downloading', 'ready'].includes(updateState.status) ? openUpdates : undefined}
      />

      {isMobile ? (
        /* ========================= MOBILE LAYOUT ========================= */
        <div className="compact-editor flex flex-1 flex-col overflow-hidden">
          {/* Mobile Tab Bar */}
          <div role="tablist" aria-label="Editor panels" className="mobile-tabs flex h-10 border-b border-black/30 bg-pp-dark z-10 shrink-0">
            <button
              role="tab" aria-selected={activeMobileTab === 'timeline'} aria-controls="compact-panel" onClick={() => setActiveMobileTab('timeline')}
              className={`flex-1 text-[11px] font-medium transition-colors ${activeMobileTab === 'timeline' ? 'text-pp-accent border-b-2 border-pp-accent' : 'text-pp-text-dim'}`}
            >
              <VideoIcon /> Timeline
            </button>
            <button
              role="tab" aria-selected={activeMobileTab === 'assets'} aria-controls="compact-panel" onClick={() => setActiveMobileTab('assets')}
              className={`flex-1 text-[11px] font-medium transition-colors ${activeMobileTab === 'assets' ? 'text-pp-accent border-b-2 border-pp-accent' : 'text-pp-text-dim'}`}
            >
              <FolderOpenIcon /> Media
            </button>
            <button
              role="tab" aria-selected={activeMobileTab === 'properties'} aria-controls="compact-panel" onClick={() => { setActiveMobileTab('properties'); setInspectorTab('properties'); }}
              className={`flex-1 text-[11px] font-medium transition-colors ${activeMobileTab === 'properties' ? 'text-pp-accent border-b-2 border-pp-accent' : 'text-pp-text-dim'}`}
            >
              <LayersIcon /> Properties
            </button>
          </div>

          {/* Mobile Preview */}
          <div className="compact-preview h-[40vh] shrink-0 border-b border-black/30 flex flex-col bg-pp-darkest relative min-w-0">
            {preview}
          </div>

          <div className="compact-tools" aria-label="Quick editing actions">
            <button onClick={() => setActiveMobileTab('assets')}><PlusIcon /> Add media</button>
            <button onClick={() => handleAddElement(ElementType.TEXT)}><span aria-hidden="true">T</span> Add text</button>
            <button onClick={handleSplit} disabled={!canSplit}><ScissorsIcon /> Split</button>
            <button onClick={() => handleDeleteSelection()} disabled={!editableSelection.length}><TrashIcon /> Delete</button>
          </div>

          {activeMobileTab === 'assets' && (
            <div id="compact-panel" role="tabpanel" aria-label="Media" className="compact-panel flex-1 overflow-hidden bg-pp-dark">
              <AssetsPanel key={projectIdentity.projectId}
                {...assetPanelProps}
                onAddElement={type => { void handleAddElement(type); setActiveMobileTab('timeline'); }}
                onAddAsset={async id => { if (await handleAddAssetToTrack(id)) setActiveMobileTab('timeline'); }}
              />
            </div>
          )}

          {activeMobileTab === 'properties' && (
            <div id="compact-panel" role="tabpanel" aria-label="Properties" className="compact-panel flex flex-1 flex-col overflow-hidden bg-pp-dark">
              <div className="panel-heading h-[28px] border-b border-black/30 bg-pp-medium flex items-center px-2 space-x-1 flex-shrink-0">
                <button type="button"
                  onClick={() => setInspectorTab('properties')}
                  className={`pp-panel-tab ${inspectorTab === 'properties' ? 'active' : ''}`}
                >
                  Properties
                </button>
                <button type="button"
                  onClick={() => setInspectorTab('color')}
                  className={`pp-panel-tab ${inspectorTab === 'color' ? 'active' : ''}`}
                >
                  Color
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                {inspector}
              </div>
            </div>
          )}

          {activeMobileTab === 'timeline' && (
            <div id="compact-panel" role="tabpanel" aria-label="Timeline" className="compact-panel flex-1 w-full bg-pp-darkest relative">
              {timeline}
            </div>
          )}
        </div>
      ) : (
        <div ref={desktopWorkspaceRef} className="desktop-workspace" data-workspace={workspaceMode}
          style={{ gridTemplateColumns: `${libraryWidth}px minmax(0, 1fr) ${inspectorWidth}px`, gridTemplateRows: `minmax(0, 1fr) 8px ${timelineHeight}px` }}>
          <section id="source-panel" aria-labelledby="source-heading" tabIndex={-1} className="editor-panel dock dock-source">
            <div className="dock-heading"><h2 id="source-heading">Source Monitor</h2></div>
            <div className="dock-body">
              <SourceMonitorPanel clip={sourceClip} tracks={project.tracks} onInsertToTimeline={handleInsertSource}
                onDropAsset={handleDropSource} />
            </div>
          </section>

          <section id="program-panel" aria-labelledby="program-heading" tabIndex={-1} className="editor-panel dock dock-program">
            <div className="dock-heading program-heading">
              <h2 id="program-heading">Program Monitor</h2>
              <div className="program-range-actions" role="group" aria-label="Sequence range">
                <button type="button" aria-label="Mark sequence in" data-tip="Mark sequence in (I)" disabled={!sequenceEnd}
                  onClick={() => markSequence('in')}>In</button>
                <button type="button" aria-label="Mark sequence out" data-tip="Mark sequence out (O)" disabled={!sequenceEnd}
                  onClick={() => markSequence('out')}>Out</button>
                {!!markedRange && <>
                  <button type="button" aria-label="Lift marked range" onClick={() => editMarkedSequence('lift')}>Lift</button>
                  <button type="button" aria-label="Extract marked range" onClick={() => editMarkedSequence('extract')}>Extract</button>
                </>}
              </div>
            </div>
            <div className="dock-body">{preview}</div>
          </section>

          <section id="inspector-panel" aria-label="Clip inspector" tabIndex={-1} className="editor-panel dock dock-inspector">
            <div className="dock-heading" role="group" aria-label="Inspector panels">
              {([['properties', 'Properties'], ['color', 'Color'], ['mixer', 'Mixer']] as const).map(([tab, label]) => (
                <button type="button" key={tab} aria-pressed={inspectorTab === tab} onClick={() => setInspectorTab(tab)}>{label}</button>
              ))}
            </div>
            <div className="dock-body">{inspector}</div>
          </section>

          <WorkspaceDivider axis="vertical" label="Resize source and project panels" controls="source-panel project-panel"
            className="dock-divider-library" min={230} max={libraryMax} value={libraryWidth}
            onResize={value => setWorkspaceOverrides(previous => ({ ...previous, libraryWidth: value }))} />
          <WorkspaceDivider axis="vertical" label="Resize inspector" controls="inspector-panel" reversed
            className="dock-divider-inspector" min={232} max={inspectorMax} value={inspectorWidth}
            onResize={value => setWorkspaceOverrides(previous => ({ ...previous, inspectorWidth: value }))} />
          <WorkspaceDivider axis="horizontal" label="Resize timeline" controls="timeline-panel" reversed
            className="dock-divider-timeline" min={timelineMin} max={timelineMax} value={timelineHeight}
            onResize={value => setWorkspaceOverrides(previous => ({ ...previous, timelineHeight: value }))} />

          <section id="project-panel" aria-label="Project and effects" tabIndex={-1} className="editor-panel dock dock-project">
            <div className="dock-heading" role="group" aria-label="Project panels">
              <button type="button" aria-pressed={activeLeftBottomTab === 'project'} onClick={() => setActiveLeftBottomTab('project')}>Project</button>
              <button type="button" aria-pressed={activeLeftBottomTab === 'effects'} onClick={() => setActiveLeftBottomTab('effects')}>Effects</button>
              <button type="button" aria-pressed={activeLeftBottomTab === 'captions'} onClick={() => setActiveLeftBottomTab('captions')}>Captions</button>
            </div>
            <div className="dock-body">
              {activeLeftBottomTab === 'project'
                ? <AssetsPanel key={projectIdentity.projectId} {...assetPanelProps} onAddAsset={handleAddAssetToTrack} />
                : activeLeftBottomTab === 'effects' ? <EffectsPanel element={effectTarget} onApply={handlePropertyUpdate} />
                  : captionsPanel}
            </div>
          </section>

          <section id="timeline-panel" aria-label="Timeline" tabIndex={-1} className="editor-panel dock dock-timeline">
            <ToolsPanel activeTool={toolMode} onToolChange={setToolMode}
              onAddText={() => { void handleAddElement(ElementType.TEXT); showProperties(); }} />
            <div className="dock-timeline-content">
              <div className="dock-body">{timeline}</div>
              {inspectorTab !== 'mixer' && <div className="dock-meters"><AudioMixerPanel levels={audioLevels} /></div>}
            </div>
          </section>
        </div>
      )}

      {floatingPanel && <PanelDialog title={{ source: 'Source monitor', effects: 'Effects', audio: 'Audio mixer', captions: 'Captions', rename: 'Rename clip' }[floatingPanel]} onClose={() => setFloatingPanel(null)}>
        {floatingPanel === 'source' && <SourceMonitorPanel clip={sourceClip} tracks={project.tracks} onInsertToTimeline={handleInsertSource} />}
        {floatingPanel === 'captions' && captionsPanel}
        {floatingPanel === 'effects' && <EffectsPanel element={effectTarget} onApply={handlePropertyUpdate} />}
        {floatingPanel === 'audio' && <AudioMixerPanel levels={audioLevels}
          tracks={mixerTracks}
          onUpdateTrack={handleUpdateTrack} />}
        {floatingPanel === 'rename' && <form className="p-4 flex flex-col gap-3" onSubmit={event => {
          event.preventDefault(); if (!selectedElement || !renameValue.trim() || !editableSelection.some(clip => clip.id === selectedElement.id)) return;
          saveToHistory(); handleUpdateElement(selectedElement.id, { name: renameValue.trim() }); setFloatingPanel(null);
        }}><label className="flex flex-col gap-2">Clip name<input className="pp-input" value={renameValue} onChange={event => setRenameValue(event.target.value)} /></label><button className="pp-btn self-end" disabled={!renameValue.trim()} type="submit">Rename</button></form>}
      </PanelDialog>}

      {projectDialog && <ProjectsDialog key={projectDialog} mode={projectDialog} onClose={() => setProjectDialog(null)}
        project={projectIdentity} onRename={renameLocalProject}
        onCreate={createLocalProject} onOpen={openLocalProject} onImport={importLocalProject} onBackup={backupLocalProject} />}
      {showUpdates && updateBridge && <DesktopUpdates state={updateState} close={() => setShowUpdates(false)} beforeInstall={async () => {
        if (exportController.current) throw new Error('Finish or cancel the current export before restarting.');
        if (!await handleSaveProject()) throw new Error('The current project could not be saved. Resolve the storage error before restarting.');
        // Give the renderer a chance to clear its beforeunload guard after the successful write.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }} />}
      <KeyboardShortcutsModal
        isOpen={showKeyboardShortcuts}
        onClose={() => setShowKeyboardShortcuts(false)}
      />
      <ExportModal key={projectIdentity.projectId}
        isOpen={isExportModalOpen}
        onClose={() => {
          setIsExportModalOpen(false);
          setExportInitialType(undefined);
        }}
        onExport={startExport}
        progress={exportProgress}
        onCancelExport={() => exportController.current?.abort()}
        duration={timelineEnd(project.elements)}
        aspectRatio={previewAspectRatio}
        formats={supportedExportFormats}
        audioFormats={supportedAudioFormats}
        presets={exportPresets}
        isExporting={project.isExporting}
        elements={project.elements}
        tracks={project.tracks}
        initialExportType={exportInitialType}
      />
    </div>
  );
};

export default App;
