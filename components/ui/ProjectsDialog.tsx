import { useEffect, useState } from 'react';
import { listProjects, removeProject, type ProjectIdentity, type ProjectSummary } from '../../utils/db';
import useDialog from './useDialog';
import { FolderOpenIcon } from './Icons';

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
  const [search, setSearch] = useState('');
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
  const query = search.trim().toLocaleLowerCase();
  const visibleProjects = projects?.filter(row => row.name.toLocaleLowerCase().includes(query)) ?? [];
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-3">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="project-dialog-title"
        className={`studio-dialog project-dialog custom-scrollbar ${mode === 'open' ? 'project-history' : ''}`}>
        {mode === 'open' ? <header className="history-heading">
          <span className="history-symbol" aria-hidden="true"><FolderOpenIcon className="w-5 h-5" /></span>
          <div><h2 id="project-dialog-title">{title}</h2><p>Continue editing a saved project or open a backup.</p></div>
        </header> : <h2 id="project-dialog-title">{title}</h2>}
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
            <div className="history-tools">
              <label className="history-search"><span className="sr-only">Search projects</span>
                <input type="search" className="pp-input" placeholder="Search projects" value={search} disabled={!!renaming || !!removing}
                  onChange={event => setSearch(event.target.value)} />
              </label>
              <button className="pp-btn project-primary" disabled={busy || !!removing || !!renaming} onClick={() => void run(onImport)}>Open backup file…</button>
            </div>
            {!projects ? <p className="history-empty" role="status">{error ? 'Project history is unavailable.' : 'Loading saved projects…'}</p> : !visibleProjects.length ? (
              <p className="history-empty" role="status">{query ? 'No projects match this search.' : 'No saved projects yet.'}</p>
            ) : (
              <ul className="project-list" aria-label="Saved projects">
                {visibleProjects.map(row => (
                  <li key={row.projectId} className={row.current ? 'history-current' : ''}>
                    <span className="history-file-icon" aria-hidden="true"><FolderOpenIcon className="w-4 h-4" /></span>
                    <div className="project-list-meta">
                      <div className="history-name"><strong>{row.name}</strong>{row.current && <span>Current</span>}</div>
                      <span>{row.clipCount} {row.clipCount === 1 ? 'clip' : 'clips'} · {row.mediaCount} media {row.mediaCount === 1 ? 'file' : 'files'} · {formatBytes(row.mediaBytes)} media</span>
                      <span className="history-date">Edited {new Date(row.updatedAt).toLocaleString()}</span>
                    </div>
                    <div className="project-dialog-actions history-row-actions">
                      {!row.current && <button className="pp-btn history-open" disabled={busy || !!removing || !!renaming}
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
            {renaming && <form className="project-dialog-form history-edit" onSubmit={event => {
              event.preventDefault();
              if (name.trim() && !busy) void run(async () => { await onRename(renaming.projectId, name); await refresh(); setRenaming(undefined); setSearch(''); });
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
            <footer className="history-footer">
              <section aria-label="Project storage" className="history-storage">
                <strong>{usage?.usage === undefined ? 'Local project storage' : `${formatBytes(usage.usage)} used by Motion Labs`}</strong>
                {usage?.quota ? <span>Estimated limit {formatBytes(usage.quota)}</span> : null}
                {window.motionLabsDesktop && <button className="pp-btn" disabled={busy} onClick={() => void run(() => window.motionLabsDesktop!.revealLibrary())}>Open library folder</button>}
                {!window.motionLabsDesktop && persistent === true && <span>Persistent storage enabled</span>}
                {!window.motionLabsDesktop && persistent === false && navigator.storage?.persist && <button className="pp-btn" disabled={busy} onClick={() => void run(async () => {
                  const granted = await navigator.storage.persist();
                  setPersistent(granted);
                  if (!granted) setError('The browser did not grant persistent storage. Download a project backup to protect your work.');
                })}>Request persistent storage</button>}
              </section>
              <button className="pp-btn" disabled={busy} onClick={onClose}>Close</button>
            </footer>
          </>
        )}
        {error && <p className="project-dialog-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
