interface DesktopUpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'error' | 'unavailable';
  installed: string;
  platform: string;
  version?: string;
  size?: number;
  received?: number;
  message?: string;
}

interface Window {
  motionLabsDesktop?: {
    revealLibrary: () => Promise<void>;
    updates: {
      get: () => Promise<DesktopUpdateState>;
      check: () => Promise<DesktopUpdateState>;
      download: () => Promise<DesktopUpdateState>;
      cancel: () => Promise<void>;
      install: () => Promise<DesktopUpdateState>;
      subscribe: (listener: (state: DesktopUpdateState) => void) => () => void;
    };
  };
}
