import React, { useState, useEffect, useRef } from 'react';
import { TypeIcon, SquareIcon, UploadIcon, SparklesIcon, VideoIcon, MusicIcon, ImageIcon, PlusIcon, PlayIcon, LayersIcon, TrashIcon, MonitorIcon, CameraIcon } from '../ui/Icons';
import { ElementType } from '../../types';
import { generateComponentConfig, generateImage, getStoredApiKey } from '../../services/geminiService';
import { saveAsset, getAssets, deleteAsset, MediaAsset } from '../../utils/db';
import { probeMedia } from '../../utils/probeMedia';
import { ConfirmDialog, InputDialog } from '../ui/Modal';

interface AssetsPanelProps {
  onAddElement: (type: ElementType, props?: any) => void;
  onAddAsset: (id: string) => void;
  onPreviewAsset: (asset: MediaAsset) => void;
  onRemoveAsset: (id: string) => void;
  isAssetInUse: (id: string) => boolean;
  mediaVersion: number;
  panelWidth?: number;
  onOpenSettings?: () => void;
}

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'mpeg', 'mpg', '3gp', 'ogv', 'wmv', 'flv', 'f4v', 'ts', 'm2ts', 'mts', 'asf', 'qt', 'vob'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'aiff', 'aif', 'weba', 'wma', 'alac', 'amr', 'opus', 'mid', 'midi', 'mp2', 'ac3'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'heic', 'heif', 'tif', 'tiff', 'ico', 'raw', 'dng'];

const AssetsPanel: React.FC<AssetsPanelProps> = ({ onAddElement, onAddAsset, onPreviewAsset, onRemoveAsset, isAssetInUse, mediaVersion, panelWidth, onOpenSettings }) => {
  const [activeTab, setActiveTab] = useState<'library' | 'image'>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);
  const [assetViewMode, setAssetViewMode] = useState<'sequence' | 'grid'>('sequence');
  const [libraryAssets, setLibraryAssets] = useState<MediaAsset[]>([]);
  const [assetPreviewUrls, setAssetPreviewUrls] = useState<Record<string, string>>({});
  const assetPreviewUrlsRef = useRef<Record<string, string>>({});
  const [importProgress, setImportProgress] = useState<{ current: number; total: number } | null>(null);
  const [assetPreviewSize, setAssetPreviewSize] = useState(64);

  // Recorder State
  const [isRecording, setIsRecording] = useState(false);
  const [isCapturingPhoto, setIsCapturingPhoto] = useState(false);
  const [recordingType, setRecordingType] = useState<ElementType.VIDEO | ElementType.AUDIO | null>(null);
  const [recordingMode, setRecordingMode] = useState<'camera' | 'screen' | null>(null);
  const captureBusy = useRef(false);
  const captureGeneration = useRef(0);
  const recordingCleanup = useRef<(() => void) | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const photoStreamRef = useRef<MediaStream | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement>(null);
  const activePreviewStreamRef = useRef<MediaStream | null>(null);
  const [recordingTime, setRecordingTime] = useState(0);

  // Generator State
  const [prompt, setPrompt] = useState('');
  const [imgPrompt, setImgPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);

  // Modal States
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; assetId: string | null }>({ isOpen: false, assetId: null });
  const [errorModal, setErrorModal] = useState<{ isOpen: boolean; title: string; message: string }>({ isOpen: false, title: '', message: '' });

  useEffect(() => {
    void refreshLibrary().catch(() => showError('Project media', 'The browser could not read the local media library.'));
  }, [mediaVersion]);

  useEffect(() => {
    const urls = assetPreviewUrlsRef.current;
    const activeIds = new Set(libraryAssets.map(asset => asset.id));
    for (const asset of libraryAssets) {
      urls[asset.id] ??= URL.createObjectURL(asset.blob);
    }
    for (const [id, url] of Object.entries(urls)) {
      if (!activeIds.has(id)) {
        URL.revokeObjectURL(url);
        delete urls[id];
      }
    }
    setAssetPreviewUrls({ ...urls });
  }, [libraryAssets]);

  useEffect(() => () => {
    const urls = assetPreviewUrlsRef.current;
    Object.values(urls).forEach(url => URL.revokeObjectURL(url));
    assetPreviewUrlsRef.current = {};
  }, []);

  const clearRecordingPreview = () => {
    if (videoPreviewRef.current) {
      videoPreviewRef.current.pause();
      videoPreviewRef.current.srcObject = null;
    }
    activePreviewStreamRef.current = null;
  };

  const attachPreviewStream = async () => {
    const videoEl = videoPreviewRef.current;
    const previewStream = activePreviewStreamRef.current;
    if (!videoEl || !previewStream) return;

    if (videoEl.srcObject !== previewStream) {
      videoEl.srcObject = previewStream;
    }
    videoEl.muted = true;
    videoEl.playsInline = true;
    try {
      await videoEl.play();
    } catch {
      // Keep silent: user already initiated recording and browser may still gate autoplay.
    }
  };

  useEffect(() => {
    const shouldShowVideoPreview = isCapturingPhoto || (isRecording && recordingType === ElementType.VIDEO);
    if (!shouldShowVideoPreview) {
      return;
    }

    const raf = requestAnimationFrame(() => {
      void attachPreviewStream();
    });
    return () => cancelAnimationFrame(raf);
  }, [isRecording, isCapturingPhoto, recordingType]);

  const getRecorderMimeType = (type: ElementType.VIDEO | ElementType.AUDIO) => {
    if (typeof MediaRecorder === 'undefined') {
      return '';
    }

    const preferredTypes = type === ElementType.AUDIO
      ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
      : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];

    return preferredTypes.find(mimeType => MediaRecorder.isTypeSupported(mimeType)) || '';
  };

  const getRecordingErrorMessage = (
    error: unknown,
    mode: 'camera' | 'screen',
    type: ElementType.VIDEO | ElementType.AUDIO
  ) => {
    if (error instanceof DOMException) {
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        if (mode === 'screen') {
          return 'Screen sharing was blocked. Allow screen access in your browser and try again.';
        }

        return type === ElementType.AUDIO
          ? 'Microphone access was blocked. Allow microphone access in your browser and try again.'
          : 'Camera or microphone access was blocked. Allow both in your browser and try again.';
      }

      if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        return type === ElementType.AUDIO
          ? 'No microphone was found on this device.'
          : 'No camera or microphone was found on this device.';
      }

      if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
        return 'The selected camera, microphone, or screen is busy in another app. Close the other app and retry.';
      }

      if (error.name === 'NotSupportedError') {
        return 'This browser cannot record with the current media settings. Try Chrome or Edge on desktop.';
      }
    }

    return mode === 'screen'
      ? 'Could not share your screen. Please check your browser permissions or try a different browser.'
      : 'Could not access your camera or microphone. Please check your browser permissions.';
  };

  const getPermissionState = async (name: 'microphone' | 'camera') => {
    if (!('permissions' in navigator) || !navigator.permissions?.query) {
      return 'unknown';
    }

    try {
      const status = await navigator.permissions.query({ name } as PermissionDescriptor);
      return status.state;
    } catch {
      return 'unknown';
    }
  };

  const getBlockedPermissionMessage = (type: ElementType.VIDEO | ElementType.AUDIO, mode: 'camera' | 'screen') => {
    if (mode === 'screen') {
      return 'Screen sharing is not available right now. Please allow it and try again.';
    }

    return type === ElementType.AUDIO
      ? 'Microphone access is blocked. Please allow it and try again.'
      : 'Camera or microphone access is blocked. Please allow it and try again.';
  };

  const ensurePermissionsReady = async (
    type: ElementType.VIDEO | ElementType.AUDIO,
    mode: 'camera' | 'screen'
  ) => {
    if (!window.isSecureContext) {
      setErrorModal({
        isOpen: true,
        title: 'Secure Context Required',
        message: 'Recording is not available right now in this browser tab.'
      });
      return false;
    }

    if (mode === 'screen') {
      return true;
    }

    const microphoneState = await getPermissionState('microphone');
    if (microphoneState === 'denied') {
      setErrorModal({
        isOpen: true,
        title: 'Microphone Blocked',
        message: getBlockedPermissionMessage(type, mode)
      });
      return false;
    }

    if (type === ElementType.VIDEO) {
      const cameraState = await getPermissionState('camera');
      if (cameraState === 'denied') {
        setErrorModal({
          isOpen: true,
          title: 'Camera Blocked',
          message: getBlockedPermissionMessage(type, mode)
        });
        return false;
      }
    }

    return true;
  };

  const refreshLibrary = async () => {
    const assets = await getAssets();
    setLibraryAssets(assets);
  };

  const getAssetTypeForFile = (file: File) => {
    const normalizedType = file.type.toLowerCase();
    if (normalizedType.startsWith('video/') || normalizedType.includes('video')) return ElementType.VIDEO;
    if (normalizedType.startsWith('audio/') || normalizedType.includes('audio') || normalizedType === 'application/ogg') return ElementType.AUDIO;
    if (normalizedType.startsWith('image/') || normalizedType.includes('image')) return ElementType.IMAGE;

    const lowerName = file.name.toLowerCase();
    const extension = lowerName.includes('.') ? lowerName.split('.').pop() : '';
    if (!extension) return null;

    if (VIDEO_EXTENSIONS.includes(extension)) return ElementType.VIDEO;
    if (AUDIO_EXTENSIONS.includes(extension)) return ElementType.AUDIO;
    if (IMAGE_EXTENSIONS.includes(extension)) return ElementType.IMAGE;

    return null;
  };

  const stopPhotoCapture = () => {
    photoStreamRef.current?.getTracks().forEach(track => track.stop());
    photoStreamRef.current = null;
    captureBusy.current = false;
    clearRecordingPreview();
    setIsCapturingPhoto(false);
  };

  const showError = (title: string, message: string) => setErrorModal({ isOpen: true, title, message });
  const importing = useRef(false);

  const importFiles = async (files: File[]) => {
    if (!files.length || importing.current) return;
    importing.current = true;
    const failures: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        setImportProgress({ current: index + 1, total: files.length });
        const type = getAssetTypeForFile(file);
        if (!type) {
          failures.push(`${file.name} — choose a video, audio, or image file.`);
          continue;
        }
        const url = URL.createObjectURL(file);
        try {
          await probeMedia(url, type, file);
          await saveAsset(file, type, file.name);
        } catch (error) {
          const reason = error instanceof DOMException && error.name === 'QuotaExceededError'
            ? 'Browser storage is full.' : error instanceof Error ? error.message : 'Import failed.';
          failures.push(`${file.name} — ${reason}`);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      await refreshLibrary();
    } catch {
      failures.push('The browser could not refresh the project library.');
    } finally {
      setImportProgress(null);
      importing.current = false;
    }
    if (failures.length) showError('Could not import media', failures.join(' '));
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    void importFiles(files);
  };

  const renderAssetPreview = (asset: MediaAsset) => {
    const previewUrl = assetPreviewUrls[asset.id];
    const previewSize = `${assetPreviewSize}px`;

    if (asset.type === ElementType.VIDEO && previewUrl) {
      return (
        <video
          src={previewUrl}
          className="h-full w-full object-cover"
          muted
          playsInline
          preload="metadata"
        />
      );
    }

    if (asset.type === ElementType.IMAGE && previewUrl) {
      return <img src={previewUrl} alt={asset.name} className="h-full w-full object-cover" />;
    }

    return (
      <div
        className={`flex h-full w-full items-center justify-center ${asset.type === ElementType.AUDIO ? 'bg-gradient-to-br from-[#173422] via-[#1f5a37] to-[#2b7a52]' : 'bg-gradient-to-br from-[#20242b] via-[#2d4058] to-[#4a6a8f]'}`}
        style={{ width: previewSize, height: previewSize }}
      >
        {asset.type === ElementType.VIDEO && <VideoIcon className="h-6 w-6 text-white/75" />}
        {asset.type === ElementType.AUDIO && <MusicIcon className="h-6 w-6 text-white/75" />}
        {asset.type === ElementType.IMAGE && <ImageIcon className="h-6 w-6 text-white/75" />}
      </div>
    );
  };

  // OS File Drag & Drop
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void importFiles(Array.from(event.dataTransfer.files));
  };

  const handleDragStart = (e: React.DragEvent, asset: MediaAsset) => {
    e.dataTransfer.setData('application/react-frame-asset-id', asset.id);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleDeleteAsset = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeleteConfirm({ isOpen: true, assetId: id });
  };

  const confirmDeleteAsset = async () => {
    const id = deleteConfirm.assetId;
    if (!id) return;
    if (isAssetInUse(id)) {
      showError('Media is in use', 'Remove this media’s clips from the timeline before deleting it.');
      return;
    }
    try {
      await deleteAsset(id);
      onRemoveAsset(id);
      await refreshLibrary();
    } catch (error) {
      showError('Could not delete media', error instanceof Error ? error.message : 'Local storage could not remove this file.');
    }
  };

  useEffect(() => () => {
    captureGeneration.current++;
    recordingCleanup.current?.();
    photoStreamRef.current?.getTracks().forEach(track => track.stop());
  }, []);

  // -- Recorder Logic --
  const startRecording = async (type: ElementType.VIDEO | ElementType.AUDIO, mode: 'camera' | 'screen' = 'camera') => {
    if (captureBusy.current) return;
    captureBusy.current = true;
    const generation = ++captureGeneration.current;
    const tracks = new Set<MediaStreamTrack>();
    let audioContext: AudioContext | undefined;
    let interval: number | undefined;
    let recorder: MediaRecorder | undefined;
    const keep = (stream: MediaStream) => {
      stream.getTracks().forEach(track => tracks.add(track));
      if (generation !== captureGeneration.current) {
        stopCapture();
        throw new DOMException('Capture closed', 'AbortError');
      }
      return stream;
    };
    const stopCapture = () => {
      window.clearInterval(interval);
      if (recorder) {
        recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      tracks.forEach(track => track.stop());
      if (audioContext && audioContext.state !== 'closed') void audioContext.close().catch(() => {});
      mediaRecorderRef.current = null;
      recordingCleanup.current = null;
      clearRecordingPreview();
      captureBusy.current = false;
    };
    const reset = () => {
      setIsRecording(false);
      setRecordingType(null);
      setRecordingMode(null);
      setRecordingTime(0);
    };
    recordingCleanup.current = stopCapture;

    try {
      if (!navigator.mediaDevices) throw new Error('MediaDevicesUnavailable');
      if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorderUnavailable');
      if (!await ensurePermissionsReady(type, mode)) {
        stopCapture();
        return;
      }
      let stream: MediaStream;
      if (mode === 'screen') {
        // Call the picker before another await consumes transient user activation.
        stream = keep(await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }));
        activePreviewStreamRef.current = stream;
        try {
          const microphone = keep(await navigator.mediaDevices.getUserMedia({ audio: true }));
          audioContext = new AudioContext();
          const destination = audioContext.createMediaStreamDestination();
          for (const input of [stream, microphone]) {
            if (input.getAudioTracks().length) audioContext.createMediaStreamSource(input).connect(destination);
          }
          stream = keep(new MediaStream([...stream.getVideoTracks(), ...destination.stream.getAudioTracks()]));
          void audioContext.resume().catch(() => {});
        } catch (error) {
          if (generation !== captureGeneration.current) throw error;
          // Screen recording can continue with the captured screen audio alone.
        }
      } else {
        stream = keep(await navigator.mediaDevices.getUserMedia({ audio: true, video: type === ElementType.VIDEO }));
        if (type === ElementType.VIDEO) activePreviewStreamRef.current = stream;
      }

      const mimeType = getRecorderMimeType(type);
      const activeRecorder = recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      activeRecorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      activeRecorder.onerror = () => {
        stopCapture();
        reset();
        showError('Recording failed', 'The browser could not finish recording.');
      };
      activeRecorder.onstop = async () => {
        const blob = new Blob(chunks, { type: activeRecorder.mimeType || mimeType });
        stopCapture();
        reset();
        if (generation !== captureGeneration.current) return;
        const label = mode === 'screen' ? 'Screen' : type === ElementType.AUDIO ? 'Microphone' : 'Camera';
        try {
          if (!blob.size) throw new Error('The recording contains no media.');
          await saveAsset(blob, type, `${label} recording ${new Date().toLocaleTimeString()}`);
          await refreshLibrary();
        } catch (error) {
          showError('Could not save recording', error instanceof Error ? error.message : 'Local storage is unavailable.');
        }
      };
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
        if (activeRecorder.state !== 'inactive') activeRecorder.stop();
      }, { once: true });

      activeRecorder.start(1000);
      mediaRecorderRef.current = activeRecorder;
      setRecordingType(type);
      setRecordingMode(mode);
      setIsRecording(true);
      interval = window.setInterval(() => setRecordingTime(time => time + 1), 1000);
    } catch (error) {
      stopCapture();
      if (generation !== captureGeneration.current) return;
      reset();
      const message = error instanceof Error && error.message === 'MediaDevicesUnavailable'
        ? 'Camera or microphone access is unavailable.'
        : error instanceof Error && error.message === 'MediaRecorderUnavailable'
          ? 'Recording is unsupported in this browser.'
          : getRecordingErrorMessage(error, mode, type);
      showError('Recording error', message);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
  };

  const startPhotoCapture = async () => {
    try {
      if (!navigator.mediaDevices) {
        throw new Error('MediaDevicesUnavailable');
      }

      if (captureBusy.current) return;
      captureBusy.current = true;
      const generation = ++captureGeneration.current;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user'
        },
        audio: false
      });

      if (generation !== captureGeneration.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      photoStreamRef.current = stream;
      setIsCapturingPhoto(true);
      activePreviewStreamRef.current = stream;
      await attachPreviewStream();
    } catch (err) {
      console.error('Error accessing camera for photo capture:', err);
      stopPhotoCapture();
      const errorMessage =
        err instanceof Error && err.message === 'MediaDevicesUnavailable'
          ? 'Camera access is not available right now.'
          : 'Could not access your camera for photo capture. Please check your browser permissions.';
      setErrorModal({ isOpen: true, title: 'Photo Capture Error', message: errorMessage });
    }
  };

  const capturePhoto = async () => {
    const video = videoPreviewRef.current;
    if (!video?.videoWidth || !video.videoHeight) {
      showError('Camera is starting', 'Wait for the camera preview before taking a photo.');
      return;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext('2d');
    if (!context) {
      setErrorModal({ isOpen: true, title: 'Photo Capture Error', message: 'Could not capture a frame from the camera preview.' });
      return;
    }

    context.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>(resolve => {
      canvas.toBlob(resolve, 'image/png');
    });

    if (!blob) {
      setErrorModal({ isOpen: true, title: 'Photo Capture Error', message: 'The browser could not generate an image file from this frame.' });
      return;
    }

    const name = `Photo ${new Date().toLocaleTimeString()}.png`;
    try {
      await saveAsset(blob, ElementType.IMAGE, name);
      await refreshLibrary();
    } catch (error) {
      showError('Could not save photo', error instanceof Error ? error.message : 'Local storage is unavailable.');
    } finally {
      stopPhotoCapture();
    }
  };

  // -- Generators --
  const handleComponentGenerate = async () => {
    if (!prompt.trim()) return;
    if (!getStoredApiKey()) {
      setErrorModal({ isOpen: true, title: 'API Key Required', message: 'Please add your Gemini API key in Settings to use AI generation.' });
      if (onOpenSettings) onOpenSettings();
      return;
    }
    setIsGenerating(true);
    const config = await generateComponentConfig(prompt);
    if (config) {
      onAddElement(ElementType.AI_GENERATED, { ...config.props, name: config.name || 'AI Component' });
      setPrompt('');
    } else {
      showError('Generation failed', 'Gemini did not return a component. Check your API key and quota, then try again.');
    }
    setIsGenerating(false);
  };

  const handleImageGenerate = async () => {
    if (!imgPrompt.trim()) return;
    if (!getStoredApiKey()) {
      setErrorModal({ isOpen: true, title: 'API Key Required', message: 'Please add your Gemini API key in Settings to use Image Generation.' });
      if (onOpenSettings) onOpenSettings();
      return;
    }
    setIsGenerating(true);
    try {
      const base64 = await generateImage(imgPrompt);
      if (base64) {
        // Convert base64 to blob for storage
        const response = await fetch(base64);
        const blob = await response.blob();

        // Generate unique name based on prompt
        const timestamp = Date.now();
        const shortPrompt = imgPrompt.slice(0, 20).replace(/[^a-zA-Z0-9]/g, '_');
        const imageName = `AI_${shortPrompt}_${timestamp}`;

        // Save to library
        const asset = await saveAsset(blob, ElementType.IMAGE, imageName);

        // Refresh library to show new asset
        await refreshLibrary();

        // Also add to canvas
        onAddAsset(asset.id);

        // Clear prompt after success
        setImgPrompt('');
      } else {
        showError('Generation failed', 'Gemini did not return an image. Try a different prompt.');
      }
    } catch (error: any) {
      console.error('Image generation error:', error);

      // Check for rate limit error
      if (error?.message?.startsWith('RATE_LIMIT:')) {
        const retryTime = error.message.split(':')[1] || '60';
        setErrorModal({
          isOpen: true,
          title: 'API Rate Limit Reached',
          message: `You've exceeded the Gemini API quota for image generation. The free tier may have limited or no access to this model.\n\n• Try again in ${retryTime} seconds\n• Consider upgrading your API plan at ai.google.dev\n• Or use the Import button to add your own images`
        });
      } else {
        setErrorModal({ isOpen: true, title: 'Generation Failed', message: 'Failed to generate image. Please try again or check your API quota.' });
      }
    }
    setIsGenerating(false);
  };

  const [showRecordSection, setShowRecordSection] = useState(false);

  const filteredAssets = libraryAssets.filter(asset => asset.name.toLowerCase().includes(searchQuery.trim().toLowerCase()));

  return (
    <div
      className="assets-panel relative flex h-full min-w-0 w-full flex-col overflow-x-hidden bg-pp-dark text-pp-text transition-colors"
      style={{
        width: panelWidth ? `${panelWidth}px` : '280px',
        maxWidth: '100%'
      }}
    >

      {/* Recording Overlay */}
      {(isRecording || isCapturingPhoto) && (
        <div className="absolute inset-0 z-50 bg-black/90 flex flex-col items-center justify-center p-4">
          <div className="flex items-center gap-2 text-white mb-2">
            <div className={`w-3 h-3 rounded-full ${isCapturingPhoto ? 'bg-emerald-500' : `animate-pulse ${recordingMode === 'screen' ? 'bg-purple-500' : 'bg-red-500'}`}`}></div>
            <span className="text-xs font-semibold uppercase">
              {isCapturingPhoto ? 'Photo' : recordingType === ElementType.AUDIO ? 'Audio' : recordingMode === 'screen' ? 'Screen' : 'Camera'}
            </span>
          </div>
          {!isCapturingPhoto && (
            <div className="text-white mb-4 text-xl font-mono">
              {Math.floor(recordingTime / 60)}:{(recordingTime % 60).toString().padStart(2, '0')}
            </div>
          )}
          {(recordingType === ElementType.VIDEO || isCapturingPhoto) && (
            <video ref={videoPreviewRef} className="w-full aspect-video bg-black border border-gray-700 rounded mb-4" muted autoPlay playsInline />
          )}
          {recordingType === ElementType.AUDIO && (
            <div className="w-32 h-32 bg-gray-800 rounded-full flex items-center justify-center animate-pulse mb-4">
              <MusicIcon className="w-12 h-12 text-blue-400" />
            </div>
          )}
          {isCapturingPhoto ? (
            <div className="flex items-center gap-3">
              <button
                onClick={stopPhotoCapture}
                className="rounded-full border border-gray-500 px-5 py-2 text-xs font-semibold text-white transition hover:bg-gray-800"
              >
                Cancel
              </button>
              <button
                onClick={capturePhoto}
                aria-label="Take photo"
                className="bg-emerald-500 hover:bg-emerald-400 text-white rounded-full w-16 h-16 flex items-center justify-center shadow-lg transition-transform hover:scale-105"
              >
                <ImageIcon className="w-6 h-6" />
              </button>
            </div>
          ) : (
            <>
              <button
                onClick={stopRecording}
                aria-label="Stop recording"
                className="bg-red-600 hover:bg-red-700 text-white rounded-full w-16 h-16 flex items-center justify-center shadow-lg transition-transform hover:scale-105"
              >
                <SquareIcon className="w-6 h-6 fill-current" />
              </button>
              <p className="text-gray-400 text-xs mt-3">Click to stop recording</p>
            </>
          )}
        </div>
      )}

      {/* Internal Tabs - Premiere Pro style */}
      <div className="flex bg-pp-dark border-b border-black/30 w-full overflow-hidden flex-shrink-0">
        <button
          onClick={() => setActiveTab('library')}
          className={`px-3 py-1 text-[11px] font-medium transition-colors ${activeTab === 'library' ? 'bg-pp-light text-white' : 'text-pp-text hover:text-white hover:bg-pp-medium'}`}
          data-tip="Project Assets & Media"
        >
          Assets
        </button>
        <button
          onClick={() => setActiveTab('image')}
          className={`px-3 py-1 text-[11px] font-medium transition-colors ${activeTab === 'image' ? 'bg-pp-light text-white' : 'text-pp-text hover:text-white hover:bg-pp-medium'}`}
          data-tip="AI Generators"
        >
          Generators
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 w-full overflow-x-hidden overflow-y-auto custom-scrollbar flex flex-col">

        {activeTab === 'library' && (
          <div className="flex flex-col flex-1">

            {/* ═══════════ SECTION 1: RESOURCE MANAGER ═══════════ */}
            <div className="flex-1 flex flex-col">
              {/* Resource Manager Header Bar */}
              <div className="asset-toolbar flex items-center justify-between px-3 py-[6px] bg-[var(--pp-bg-darkest)] border-b border-[var(--pp-border)] flex-shrink-0">
                <span className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Media library</span>
                <div className="flex items-center gap-2">
                  <div className="flex items-center rounded border border-[var(--pp-border)] bg-[var(--pp-bg-darkest)] p-[1px]">
                    <button
                      type="button"
                      className={`px-2 py-0.5 text-[10px] ${assetViewMode === 'sequence' ? 'bg-[var(--pp-bg-light)] text-white' : 'text-gray-500 hover:text-white'}`}
                      onClick={() => setAssetViewMode('sequence')}
                      aria-pressed={assetViewMode === 'sequence'} data-tip="List view"
                    >
                      List
                    </button>
                    <button
                      type="button"
                      className={`px-2 py-0.5 text-[10px] ${assetViewMode === 'grid' ? 'bg-[var(--pp-bg-light)] text-white' : 'text-gray-500 hover:text-white'}`}
                      onClick={() => setAssetViewMode('grid')}
                      aria-pressed={assetViewMode === 'grid'} data-tip="Grid view"
                    >
                      Grid
                    </button>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-gray-500">
                    <button
                      type="button"
                      className="pp-icon-btn h-5 w-5"
                      onClick={() => setAssetPreviewSize(size => Math.max(44, size - 12))}
                      aria-label="Smaller thumbnails" disabled={assetPreviewSize <= 44} data-tip="Smaller thumbnails"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      className="pp-icon-btn h-5 w-5"
                      onClick={() => setAssetPreviewSize(size => Math.min(120, size + 12))}
                      aria-label="Larger thumbnails" disabled={assetPreviewSize >= 120} data-tip="Larger thumbnails"
                    >
                      +
                    </button>
                  </div>
                  <label className="asset-import cursor-pointer text-[#5b9bd5] hover:text-[#7cb8e8] text-[10px] flex items-center font-semibold" data-tip="Import media files">
                    <PlusIcon className="w-3 h-3 mr-1" /> Import
                    <input id="media-import" ref={importInputRef} type="file" aria-label="Import media files" className="sr-only" multiple onChange={handleFileUpload} />
                  </label>
                </div>
              </div>

              {libraryAssets.length > 0 && (
                <label className="asset-search">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>
                  <input aria-label="Search media" placeholder="Find your media…" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} />
                </label>
              )}
              {/* Media List / Drop Zone */}
              <div
                className="flex-1 min-h-[80px] flex flex-col"
                onClick={event => {
                  if (!(event.target as HTMLElement).closest('[data-media-asset], button, input, label')) importInputRef.current?.click();
                }}
                aria-label="Project media; click empty space to import files"
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              >
                {importProgress && (
                  <div className="text-center py-4 text-pp-text-dim text-[10px] px-4">
                    <div className="inline-block w-4 h-4 border-2 border-pp-accent border-t-transparent rounded-full animate-spin mb-2" />
                    <p className="text-blue-400 font-semibold">Importing {importProgress.current}/{importProgress.total} files...</p>
                  </div>
                )}
                {libraryAssets.length === 0 && !importProgress && (
                  <div className="asset-empty">
                    <UploadIcon />
                    <strong>Import media</strong>
                    <p>Drop video, audio, or images here, or click to browse.</p>
                    <button className="asset-import" onClick={() => importInputRef.current?.click()}>Choose files</button>
                  </div>
                )}
                {libraryAssets.length > 0 && filteredAssets.length === 0 && <p className="p-4 text-center text-pp-text-dim text-xs">No media matches “{searchQuery}”.</p>}
                <div className={assetViewMode === 'grid' ? 'grid grid-cols-2 gap-2 p-2' : ''}>
                  {filteredAssets.map((asset, index) => (
                    <div
                      key={asset.id}
                      data-media-asset
                      draggable
                      onDragStart={(e) => handleDragStart(e, asset)}
                      className={
                        assetViewMode === 'grid'
                          ? `group relative overflow-hidden rounded border border-white/10 bg-[var(--pp-bg-darkest)] cursor-grab active:cursor-grabbing hover:border-[#5b9bd5]/70 hover:bg-[#252d38] transition`
                          : `group flex items-center gap-3 px-3 py-2 ${index % 2 === 0 ? 'bg-[var(--pp-bg-dark)]' : 'bg-[var(--pp-bg-darkest)]'} hover:bg-[#2a3a4a] transition-colors cursor-grab active:cursor-grabbing border-l-[3px] ${asset.type === ElementType.VIDEO ? 'border-[#6b8aad]' : asset.type === ElementType.AUDIO ? 'border-[#4e9a4e]' : 'border-[#ad7b6b]'}`
                      }
                      onClick={() => onPreviewAsset(asset)}
                      onDoubleClick={() => onAddAsset(asset.id)}
                      data-tip={`Click to preview "${asset.name}" • Double-click to add to timeline`}
                    >
                      <div
                        className="relative flex-shrink-0 overflow-hidden rounded border border-white/10 bg-black/30"
                        style={{
                          width: assetViewMode === 'grid' ? '100%' : `${assetPreviewSize}px`,
                          height: assetViewMode === 'grid' ? `${Math.max(88, assetPreviewSize + 18)}px` : `${assetPreviewSize}px`
                        }}
                      >
                        {renderAssetPreview(asset)}
                        <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/70 to-transparent pointer-events-none" />
                        <div className="absolute left-1.5 top-1.5 rounded bg-black/55 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/80">
                          {asset.type === ElementType.VIDEO ? 'Video' : asset.type === ElementType.AUDIO ? 'Audio' : 'Image'}
                        </div>
                      </div>
                      <div className={assetViewMode === 'grid' ? 'p-2' : 'flex-1 min-w-0 self-stretch py-1'}>
                        <p className="text-[11px] text-gray-200 truncate">{asset.name}</p>
                        <p className="mt-1 text-[9px] uppercase tracking-wide text-gray-500">
                          {asset.type === ElementType.VIDEO ? 'Video' : asset.type}
                        </p>
                      </div>
                      <div className={`asset-actions ${assetViewMode === 'grid' ? 'asset-grid-actions' : ''}`}>
                        <button className="asset-add" aria-label={`Add ${asset.name} to timeline`} data-tip="Add to timeline" onClick={event => { event.stopPropagation(); onAddAsset(asset.id); }}><PlusIcon className="w-3.5 h-3.5" /></button>
                        <button onClick={(e) => handleDeleteAsset(asset.id, e)} className="p-1 hover:text-red-400 rounded text-pp-text-dim" aria-label={`Delete ${asset.name} from project`} data-tip="Delete from project"><TrashIcon className="w-3 h-3" /></button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* ═══════════ SECTION 2: RECORD (Collapsible) ═══════════ */}
            <div className="border-t border-[var(--pp-border)] flex-shrink-0">
              <button
                onClick={() => setShowRecordSection(!showRecordSection)}
                className="flex items-center justify-between w-full px-3 py-[6px] bg-[var(--pp-bg-darkest)] hover:bg-[#252525] transition-colors text-left"
                data-tip="Toggle Record section"
              >
                <span className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">Record</span>
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                  className={`text-gray-500 transition-transform ${showRecordSection ? 'rotate-180' : ''}`}>
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {showRecordSection && (
                <div className="grid grid-cols-4 gap-[2px] p-2 bg-[var(--pp-bg-darkest)]">
                  <button
                    onClick={() => startRecording(ElementType.VIDEO, 'camera')}
                    className="flex flex-col items-center justify-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#2d2020] group transition"
                    data-tip="Record video from Camera"
                  >
                    <div className="w-7 h-7 rounded-full bg-red-900/50 flex items-center justify-center mb-1 group-hover:scale-110 transition">
                      <CameraIcon className="w-3.5 h-3.5 text-red-400" />
                    </div>
                    <span className="text-[9px] font-medium text-gray-400">Camera</span>
                  </button>
                  <button
                    onClick={() => startRecording(ElementType.VIDEO, 'screen')}
                    className="flex flex-col items-center justify-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#202028] group transition"
                    data-tip="Record Screen"
                  >
                    <div className="w-7 h-7 rounded-full bg-purple-900/50 flex items-center justify-center mb-1 group-hover:scale-110 transition">
                      <MonitorIcon className="w-3.5 h-3.5 text-purple-400" />
                    </div>
                    <span className="text-[9px] font-medium text-gray-400">Screen</span>
                  </button>
                  <button
                    onClick={() => startRecording(ElementType.AUDIO, 'camera')}
                    className="flex flex-col items-center justify-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#20202d] group transition"
                    data-tip="Record Audio"
                  >
                    <div className="w-7 h-7 rounded-full bg-blue-900/50 flex items-center justify-center mb-1 group-hover:scale-110 transition">
                      <MusicIcon className="w-3.5 h-3.5 text-blue-400" />
                    </div>
                    <span className="text-[9px] font-medium text-gray-400">Audio</span>
                  </button>
                  <button
                    onClick={startPhotoCapture}
                    className="flex flex-col items-center justify-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#202d20] group transition"
                    data-tip="Capture Photo"
                  >
                    <div className="w-7 h-7 rounded-full bg-emerald-900/50 flex items-center justify-center mb-1 group-hover:scale-110 transition">
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                    </div>
                    <span className="text-[9px] font-medium text-gray-400">Photo</span>
                  </button>
                </div>
              )}
            </div>

            {/* ═══════════ SECTION 3: UI COMPONENTS (Collapsible) ═══════════ */}
            <div className="border-t border-[var(--pp-border)] flex-shrink-0">
              <details className="group">
                <summary className="flex items-center justify-between w-full px-3 py-[6px] bg-[var(--pp-bg-darkest)] hover:bg-[#252525] transition-colors cursor-pointer list-none" data-tip="Toggle UI Components section">
                  <span className="text-[10px] text-gray-400 uppercase font-bold tracking-wider">UI Components</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
                    className="text-gray-500 transition-transform group-open:rotate-180">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </summary>
                <div className="p-2 bg-[var(--pp-bg-darkest)] space-y-2">
                  <div className="grid grid-cols-3 gap-[2px]">
                    <button onClick={() => onAddElement(ElementType.TEXT)} className="flex flex-col items-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#2a2a3a] transition" data-tip="Add Text element">
                      <TypeIcon className="w-4 h-4 mb-0.5 text-blue-400" />
                      <span className="text-[9px] text-gray-400">Text</span>
                    </button>
                    <button onClick={() => onAddElement(ElementType.SHAPE)} className="flex flex-col items-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#2a3a2a] transition" data-tip="Add Shape element">
                      <SquareIcon className="w-4 h-4 mb-0.5 text-green-400" />
                      <span className="text-[9px] text-gray-400">Shape</span>
                    </button>
                    <button onClick={() => onAddElement(ElementType.ADJUSTMENT)} className="flex flex-col items-center py-2 bg-[var(--pp-bg-medium)] rounded hover:bg-[#3a2a2a] transition" data-tip="Add Adjustment Layer">
                      <LayersIcon className="w-4 h-4 mb-0.5 text-orange-400" />
                      <span className="text-[9px] text-gray-400">Adjust</span>
                    </button>
                  </div>
                  <div className="bg-[var(--pp-bg-medium)] p-2 rounded">
                    <h4 className="text-[9px] font-bold text-gray-500 mb-1 uppercase">AI Component</h4>
                    <div className="flex gap-1">
                      <input className="flex-1 bg-[var(--pp-bg-darkest)] border border-[var(--pp-border)] rounded px-2 py-1 text-[10px] text-white focus:outline-none focus:border-pp-border-light"
                        placeholder="e.g. Ringing Bell" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
                      <button onClick={handleComponentGenerate} disabled={isGenerating} className="bg-pp-accent hover:bg-pp-accent-hover text-[10px] px-2 py-1 rounded text-[var(--pp-on-accent)] disabled:opacity-50 transition-colors whitespace-nowrap" data-tip="Generate AI Component">
                        {isGenerating ? '...' : 'Go'}
                      </button>
                    </div>
                  </div>
                </div>
              </details>
            </div>

          </div>
        )}

        {activeTab === 'image' && (
          <div className="p-3 space-y-4">
            <div className="bg-pp-medium p-4 rounded border border-pp-border transition-colors">
              <h3 className="text-[11px] text-pp-text-bright font-bold mb-3 flex items-center"><SparklesIcon className="w-3.5 h-3.5 mr-1.5" /> AI Image Generation</h3>
              <textarea
                className="w-full bg-pp-darkest border border-pp-border rounded p-2 text-[11px] text-white mb-3 focus:outline-none focus:border-pp-border-light resize-none placeholder-gray-600"
                rows={3} placeholder="A cyberpunk dog eating noodles..."
                value={imgPrompt} onChange={(e) => setImgPrompt(e.target.value)}
                disabled={isGenerating}
              />
              <button onClick={handleImageGenerate} disabled={isGenerating || !imgPrompt.trim()} className="w-full py-2 bg-pp-accent hover:bg-pp-accent-hover rounded text-[11px] font-bold text-[var(--pp-on-accent)] transition disabled:opacity-50 flex items-center justify-center" data-tip="Generate image using AI">
                {isGenerating ? (
                  <>
                    <svg className="animate-spin -ml-1 mr-2 h-3.5 w-3.5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Generating...
                  </>
                ) : 'Generate Image'}
              </button>

              {/* Loading indicator */}
              {isGenerating && (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-center text-[10px] text-indigo-400">
                    <SparklesIcon className="w-3 h-3 mr-1 animate-pulse" />
                    Creating your image with AI...
                  </div>
                  <div className="w-full h-1 bg-[#1a1a2e] rounded-full overflow-hidden">
                    <div className="h-full bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-500 rounded-full animate-[shimmer_1.5s_ease-in-out_infinite]" style={{ width: '100%', backgroundSize: '200% 100%' }}></div>
                  </div>
                  <p className="text-[9px] text-center text-gray-500">Image will be saved to your library</p>
                </div>
              )}
            </div>
          </div>
        )}

      </div>

      {/* Delete Confirmation Modal */}
      <ConfirmDialog
        isOpen={deleteConfirm.isOpen}
        onClose={() => setDeleteConfirm({ isOpen: false, assetId: null })}
        onConfirm={confirmDeleteAsset}
        title="Delete asset"
        message="Delete this source file from the library and remove any undo history that uses it?"
        confirmText="Delete"
        cancelText="Cancel"
        variant="danger"
      />

      {/* Error Modal */}
      <ConfirmDialog
        isOpen={errorModal.isOpen}
        onClose={() => setErrorModal({ isOpen: false, title: '', message: '' })}
        onConfirm={() => { }}
        title={errorModal.title}
        message={errorModal.message}
        confirmText="OK"
        cancelText=""
        variant="warning"
      />
    </div>
  );
};

export default AssetsPanel;
