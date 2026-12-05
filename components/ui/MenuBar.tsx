import React, { useEffect, useRef, useState } from 'react';
import { SunIcon, MoonIcon, DownloadIcon } from './Icons';

export interface EditorCommand {
    label: string;
    action: () => void;
    shortcut?: string;
    disabled?: boolean;
    checked?: boolean;
}
export type EditorMenus = Record<string, EditorCommand[]>;

export type WorkspaceMode = 'edit' | 'color' | 'audio';

interface MenuBarProps {
    commandMenus: EditorMenus;
    onNew: () => void;
    onSave: () => void;
    onBackup: () => void;
    onRename: () => void;
    onLoad: () => void;
    projectName: string;
    onExport: () => void;
    onExportAudio: () => void;
    onToggleTheme: () => void;
    isDarkMode: boolean;
    activeWorkspace: WorkspaceMode;
    onWorkspaceChange: (workspace: WorkspaceMode) => void;
    onUpdateAvailable?: () => void;
}

const MenuBar: React.FC<MenuBarProps> = ({
    onNew, onSave, onBackup, onRename, onLoad, projectName, onExport, onExportAudio,
    onToggleTheme, isDarkMode, activeWorkspace, onWorkspaceChange, commandMenus, onUpdateAvailable
}) => {
    const [activeMenu, setActiveMenu] = useState<string | null>(null);
    const [menuInMore, setMenuInMore] = useState(false);
    const headerRef = useRef<HTMLElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        const dismiss = (event: PointerEvent) => {
            if (!headerRef.current?.contains(event.target as Node)) setActiveMenu(null);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && headerRef.current?.querySelector('[role="menu"]')) {
                setActiveMenu(null);
                triggerRef.current?.focus();
                return;
            }
            const dropdown = headerRef.current?.querySelector('[role="menu"]');
            if (dropdown && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const items = Array.from(dropdown.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                const index = items.indexOf(document.activeElement as HTMLButtonElement);
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
                    (index < 0 ? (event.key === 'ArrowUp' ? items.length - 1 : 0) :
                        (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length);
                items[next]?.focus();
            }
        };
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', dismiss);
            document.removeEventListener('keydown', escape);
        };
    }, []);
    const menus: EditorMenus = {
        File: [
            { label: 'New project', action: onNew },
            { label: 'Open project', action: onLoad },
            { label: 'Save project', action: onSave, shortcut: '⌘/Ctrl S' },
            { label: 'Download project backup', action: onBackup },
            { label: 'Export video', action: onExport },
            { label: 'Export audio', action: onExportAudio }
        ],
        ...commandMenus,
        More: [
            ...['File', ...Object.keys(commandMenus)].map(name => ({ label: `${name} commands`, action: () => setActiveMenu(name) })),
            { label: isDarkMode ? 'Switch to light theme' : 'Switch to dark theme', action: onToggleTheme }
        ]
    };
    const menu = (name: string, label: string = name) => (
        <div className="editor-menu">
            <button className="header-menu-trigger" aria-label={name === 'More' ? 'More actions' : `${name} menu`}
                aria-haspopup="menu" aria-expanded={activeMenu === name || name === 'More' && menuInMore && activeMenu !== null} aria-controls={`menu-${name}`}
                onClick={event => {
                    triggerRef.current = event.currentTarget;
                    setMenuInMore(name === 'More');
                    setActiveMenu(activeMenu === name || name === 'More' && menuInMore && activeMenu !== null ? null : name);
                }}>{label}</button>
            {(activeMenu === name && (name === 'More' || !menuInMore) || name === 'More' && menuInMore && activeMenu !== null && activeMenu !== 'More') && (
                <div className="editor-dropdown" role="menu" id={`menu-${name}`} aria-label={`${name === 'More' && menuInMore ? activeMenu : name} actions`}>
                    {name === 'More' && activeMenu !== 'More' && <button role="menuitem" onClick={() => setActiveMenu('More')}>← All commands</button>}
                    {menus[name === 'More' && menuInMore ? activeMenu! : name].map(item => (
                        <button key={item.label} role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-label={item.label} aria-checked={item.checked} disabled={item.disabled}
                            onClick={() => { setActiveMenu(null); item.action(); }}><span>{item.checked ? '✓ ' : ''}{item.label}</span>{item.shortcut && <small>{item.shortcut}</small>}</button>
                    ))}
                </div>
            )}
        </div>
    );
    return (
        <header ref={headerRef} className="editor-header">
            <div className="header-main">
                <div className="editor-brand">
                    <img src="/favicon.svg" alt="" width="36" height="36" />
                    <span>Motion<span className="brand-light"> Labs</span></span>
                    <button type="button" className="header-project-name" title="Rename project" aria-label={`Rename current project: ${projectName}`} onClick={onRename}>{projectName}</button>
                </div>
                <nav className="workspace-switcher" aria-label="Workspace">
                    {([['edit', 'Edit'], ['color', 'Color'], ['audio', 'Audio']] as const).map(([id, name]) => (
                        <button type="button" key={id} aria-pressed={activeWorkspace === id} className={activeWorkspace === id ? 'selected' : ''}
                            onClick={() => onWorkspaceChange(id)}>{name}</button>
                    ))}
                </nav>
                <div className="header-actions">
                    {onUpdateAvailable && <button type="button" className="header-button header-update" onClick={onUpdateAvailable}>
                        <DownloadIcon className="w-3.5 h-3.5" /> Update available
                    </button>}
                    <button type="button" className="header-button theme-button" onClick={onToggleTheme}
                        aria-label={isDarkMode ? 'Switch to light theme' : 'Switch to dark theme'}>
                        {isDarkMode ? <SunIcon className="w-4 h-4" /> : <MoonIcon className="w-4 h-4" />}
                    </button>
                    <button type="button" className="header-button primary" onClick={onExport}>
                        <DownloadIcon className="w-3.5 h-3.5" /> Export
                    </button>
                    <div className="compact-menu">{menu('More', '•••')}</div>
                </div>
            </div>
            <div className="header-toolbar">
                <nav className="header-menus" aria-label="Project actions">
                    {menu('File')}{Object.keys(commandMenus).map(name => <React.Fragment key={name}>{menu(name)}</React.Fragment>)}
                </nav>
            </div>
        </header>
    );
};
export default MenuBar;
