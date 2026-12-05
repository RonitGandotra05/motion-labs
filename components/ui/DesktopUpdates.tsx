import { useState } from 'react';
import { DownloadIcon } from './Icons';
import useDialog from './useDialog';

export default function DesktopUpdates({ state, close, beforeInstall }: {
  state?: DesktopUpdateState;
  close: () => void;
  beforeInstall: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const bridge = window.motionLabsDesktop!.updates;
  const status = state?.status ?? 'idle';
  const mac = state?.platform === 'darwin';
  const busy = pending && status !== 'downloading' || status === 'installing';
  const dialog = useDialog(true, close, !busy);
  const percent = state?.received && state.size ? Math.min(100, Math.floor(state.received / state.size * 100)) : 0;
  const releaseSize = state?.size ? ` · ${Math.ceil(state.size / 1024 ** 2)} MB` : '';
  const message = {
    idle: 'Check for new versions of Motion Labs.',
    checking: 'Checking GitHub Releases…',
    current: 'You’re up to date.',
    available: `Version ${state?.version} is available${releaseSize}.`,
    downloading: `Downloading version ${state?.version} · ${percent}%`,
    ready: mac ? 'Motion Labs will save your work and close. Drag the app from the verified disk image to Applications to update.' : 'The verified installer is ready. Motion Labs will save your work and reopen after the update.',
    installing: 'Preparing the installer…',
    error: state?.message || 'Could not complete the update.',
    unavailable: 'In-app updates are available in the installed desktop app.'
  }[status];

  const run = async (action: () => Promise<unknown>) => {
    setFailure('');
    setPending(true);
    try { await action(); }
    catch (error) { setFailure(error instanceof Error ? error.message : 'Could not complete the update.'); }
    finally { setPending(false); }
  };

  return <div className="fixed inset-0 z-[101] grid place-items-center bg-black/60 p-3">
    <div ref={dialog} tabIndex={-1} className="studio-dialog project-dialog update-dialog" role="dialog" aria-modal="true" aria-labelledby="desktop-update-title">
      <div className="update-dialog-heading">
        <span className="history-symbol"><DownloadIcon className="w-5 h-5" /></span>
        <div><h2 id="desktop-update-title">Motion Labs updates</h2><p>Installed version {state?.installed ?? '…'}</p></div>
      </div>
      <div className="update-message" role={status === 'error' ? 'alert' : 'status'}>{message}</div>
      {status === 'ready' && state?.message && <p role="status">{state.message}</p>}
      {status === 'downloading' && <progress className="update-progress" aria-label="Update download" max={100} value={percent} />}
      {failure && <p className="project-dialog-error" role="alert">{failure}</p>}
      <div className="project-dialog-actions">
        <button className="pp-btn" type="button" disabled={busy} onClick={close}>Close</button>
        {['idle', 'current', 'error'].includes(status) && <button className="pp-btn project-primary" type="button" disabled={busy} onClick={() => void run(bridge.check)}>Check for updates</button>}
        {(status === 'available' || status === 'error' && state?.version) && <button className="pp-btn project-primary" type="button" disabled={busy} onClick={() => void run(bridge.download)}>{status === 'error' ? 'Retry download' : 'Download update'}</button>}
        {status === 'downloading' && <button className="pp-btn" type="button" onClick={() => void bridge.cancel().catch(() => {})}>Cancel download</button>}
        {status === 'ready' && <button className="pp-btn project-primary" type="button" disabled={busy} onClick={() => void run(async () => {
          await beforeInstall();
          await bridge.install();
        })}>{mac ? 'Open installer' : 'Save and restart'}</button>}
      </div>
    </div>
  </div>;
}
