import { useEffect, useState } from 'react';
import { listProjects, removeProject, type ProjectIdentity, type ProjectSummary } from '../../utils/db';
import useDialog from './useDialog';

interface ProjectsDialogProps {
  mode: 'new' | 'open' | 'rename';
  project: ProjectIdentity;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
  onOpen: (projectId: string) => Promise<void>;
  onImport: () => Promise<void>;
  onBackup: (projectId: string) => Promise<void>;
  onRename: (projectId: string, name: string) => Promise<void>;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const unit = Math.min(4, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${Math.round(bytes / 1024 ** unit * 10) / 10} ${['B', 'KB', 'MB', 'GB', 'TB'][unit]}`;
}

export default function ProjectsDialog({ mode, project, onClose, onCreate, onOpen, onImport, onBackup, onRename }: ProjectsDialogProps) {
  const [name, setName] = useState(mode === 'rename' ? project.name : '');
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [usage, setUsage] = useState<StorageEstimate>();
  const [persistent, setPersistent] = useState<boolean>();
  const [removing, setRemoving] = useState<ProjectSummary>();
  const [renaming, setRenaming] = useState<ProjectSummary>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useDialog(true, removing ? () => setRemoving(undefined) : renaming ? () => setRenaming(undefined) : onClose, !busy);
  const refresh = async () => {
    const rows = await listProjects();
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    const retained = await navigator.storage?.persisted?.().catch(() => undefined);
    setProjects(rows);
    setUsage(estimate);
    setPersistent(retained);
  };
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not access local projects.'); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (mode === 'open') void run(refresh);
  }, [mode]);

  const title = mode === 'new' ? 'New project' : mode === 'rename' ? 'Rename project' : 'Open project';
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-3">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="project-dialog-title"
        className="studio-dialog project-dialog custom-scrollbar">
        <h2 id="project-dialog-title">{title}</h2>
        {mode !== 'open' ? (
          <form className="project-dialog-form" onSubmit={event => {
            event.preventDefault();
            if (name.trim() && !busy) void run(() => mode === 'rename' ? onRename(project.projectId, name) : onCreate(name));
          }}>
            {mode === 'new' && <p>Reopen your existing projects from File → Open project.</p>}
            <label>Project name
              <input className="pp-input" value={name} maxLength={100} placeholder="Untitled project"
                onChange={event => setName(event.target.value)} disabled={busy} required />
            </label>
            <div className="project-dialog-actions">
              <button className="pp-btn" type="button" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="pp-btn project-primary" type="submit" disabled={busy || !name.trim()}>{mode === 'new' ? 'Create project' : 'Save name'}</button>
            </div>
          </form>
        ) : (
          <>
            <section className="project-storage" aria-label="Project storage">
              <strong>{usage?.usage === undefined ? 'Local project storage' : `${formatBytes(usage.usage)} used by Motion Labs`}</strong>
              {usage?.quota ? <span>Storage limit (estimated) {formatBytes(usage.quota)}</span> : null}
              <p>{window.motionLabsDesktop ? 'Your library is stored on this computer. Use a backup to move a project to another device.' : 'Projects live in this browser. Download a backup before clearing site data or moving to another device.'}</p>
              {window.motionLabsDesktop && <button className="pp-btn" disabled={busy} onClick={() => void run(() => window.motionLabsDesktop!.revealLibrary())}>Open library folder</button>}
              {!window.motionLabsDesktop && persistent === true && <span>Persistent storage is enabled.</span>}
              {!window.motionLabsDesktop && persistent === false && navigator.storage?.persist && <button className="pp-btn" disabled={busy} onClick={() => void run(async () => {
                const granted = await navigator.storage.persist();
                setPersistent(granted);
                if (!granted) setError('The browser did not grant persistent storage. Download a project backup to protect your work.');
              })}>Request persistent storage</button>}
            </section>
            {!projects ? <p role="status">{error ? 'Project history is unavailable.' : 'Loading saved projects…'}</p> : (
              <ul className="project-list" aria-label="Saved projects">
                {projects.map(row => (
                  <li key={row.projectId}>
                    <div className="project-list-meta">
                      <strong>{row.name}{row.current && <span> · Current</span>}</strong>
                      <span>{new Date(row.updatedAt).toLocaleString()} · {row.clipCount} {row.clipCount === 1 ? 'clip' : 'clips'} · {row.mediaCount} media {row.mediaCount === 1 ? 'file' : 'files'} · {formatBytes(row.mediaBytes)} media</span>
                    </div>
                    <div className="project-dialog-actions">
                      {!row.current && <button className="pp-btn" disabled={busy || !!removing || !!renaming}
                        aria-label={`Open ${row.name}`} onClick={() => void run(() => onOpen(row.projectId))}>Open</button>}
                      <button className="pp-btn" disabled={busy || !!removing || !!renaming} aria-label={`Rename ${row.name}`}
                        onClick={() => { setName(row.name); setRenaming(row); }}>Rename</button>
                      <button className="pp-btn" disabled={busy || !!removing || !!renaming} aria-label={`Back up ${row.name}`}
                        onClick={() => void run(() => onBackup(row.projectId))}>Backup</button>
                      {!row.current && <button className="pp-btn project-danger" disabled={busy || !!removing || !!renaming}
                        aria-label={`Delete ${row.name}`} onClick={() => setRemoving(row)}>Delete</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {renaming && <form className="project-dialog-form" onSubmit={event => {
              event.preventDefault();
              if (name.trim() && !busy) void run(async () => { await onRename(renaming.projectId, name); await refresh(); setRenaming(undefined); });
            }}>
              <label>Project name<input autoFocus required className="pp-input" value={name} maxLength={100} onChange={event => setName(event.target.value)} /></label>
              <div className="project-dialog-actions">
                <button type="button" className="pp-btn" disabled={busy} onClick={() => setRenaming(undefined)}>Cancel rename</button>
                <button type="submit" className="pp-btn project-primary" disabled={busy || !name.trim()}>Save name</button>
              </div>
            </form>}
            {removing && <section className="project-storage" aria-label="Delete project confirmation">
              <strong>Delete {removing.name}?</strong>
              <p>This permanently removes the project and its {formatBytes(removing.mediaBytes)} of media from {window.motionLabsDesktop ? 'this computer’s library' : 'this browser'}.</p>
              <div className="project-dialog-actions">
                <button className="pp-btn" disabled={busy} onClick={() => setRemoving(undefined)}>Keep project</button>
                <button className="pp-btn project-danger" disabled={busy} onClick={() => void run(async () => {
                  await removeProject(removing.projectId);
                  setRemoving(undefined);
                  await refresh();
                })}>Delete project and media</button>
              </div>
            </section>}
            <div className="project-dialog-actions">
              <button className="pp-btn" disabled={busy} onClick={onClose}>Close</button>
              <button className="pp-btn project-primary" disabled={busy || !!removing} onClick={() => void run(onImport)}>Open backup file…</button>
            </div>
          </>
        )}
        {error && <p className="project-dialog-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
