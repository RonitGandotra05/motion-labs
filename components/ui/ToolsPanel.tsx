import React from 'react';
import { MousePointerIcon, ScissorsIcon, SlipIcon, RollIcon, TypeIcon, ZoomInIcon } from './Icons';

export type ToolMode = 'pointer' | 'blade' | 'slip' | 'roll' | 'hand' | 'zoom' |
    'track-select' | 'ripple-edit' | 'rate-stretch' | 'slide';

interface ToolsPanelProps {
    activeTool: string;
    onToolChange: (tool: ToolMode) => void;
    onAddText: () => void;
}

// Rate Stretch icon
const RateStretchIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M4 12h16" />
        <path d="M8 8l-4 4 4 4" />
        <path d="M16 8l4 4-4 4" />
    </svg>
);

// Hand/Pan icon
const HandIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M18 11V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v0" />
        <path d="M14 10V4a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v2" />
        <path d="M10 10.5V6a2 2 0 0 0-2-2v0a2 2 0 0 0-2 2v8" />
        <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 13" />
    </svg>
);

// Track Select icon
const TrackSelectIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z" />
        <path d="M17 17h5" />
        <path d="M19 15l2 2-2 2" />
    </svg>
);

// Slide icon
const SlideIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <rect x="6" y="4" width="12" height="16" rx="1" />
        <path d="M2 12h2" />
        <path d="M20 12h2" />
        <path d="M3 9l-1 3 1 3" />
        <path d="M21 9l1 3-1 3" />
    </svg>
);

// Ripple Edit icon
const RippleEditIcon = ({ className }: { className?: string }) => (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
        <rect x="3" y="4" width="7" height="16" rx="1" />
        <rect x="14" y="4" width="7" height="16" rx="1" />
        <path d="M10 12h4" />
        <path d="M12 10l2 2-2 2" />
    </svg>
);

const tools: { id: ToolMode; label: string; shortcut: string; icon: React.FC<{ className?: string }> }[] = [
    { id: 'pointer', label: 'Selection Tool', shortcut: 'V', icon: MousePointerIcon },
    { id: 'track-select', label: 'Track Select Forward', shortcut: 'A', icon: TrackSelectIcon },
    { id: 'ripple-edit', label: 'Ripple Edit Tool', shortcut: 'B', icon: RippleEditIcon },
    { id: 'blade', label: 'Razor Tool', shortcut: 'C', icon: ScissorsIcon },
    { id: 'slip', label: 'Slip Tool', shortcut: 'Y', icon: SlipIcon },
    { id: 'roll', label: 'Rolling Edit Tool', shortcut: 'N', icon: RollIcon },
    { id: 'slide', label: 'Slide Tool', shortcut: 'U', icon: SlideIcon },
    { id: 'rate-stretch', label: 'Rate Stretch Tool', shortcut: 'X', icon: RateStretchIcon },
    { id: 'hand', label: 'Hand Tool', shortcut: 'H', icon: HandIcon },
    { id: 'zoom', label: 'Zoom Tool', shortcut: 'Z', icon: ZoomInIcon },
];

const ToolsPanel: React.FC<ToolsPanelProps> = ({ activeTool, onToolChange, onAddText }) => {
    return (
        <div className="tools-panel flex flex-col items-center w-[32px] overflow-y-auto bg-pp-dark py-1 flex-shrink-0">
            {tools.map((tool, index) => {
                const Icon = tool.icon;
                const isActive = activeTool === tool.id;
                return (
                    <React.Fragment key={tool.id}>
                        <button
                            className={`pp-icon-btn shrink-0 w-[26px] h-[26px] my-[1px] ${isActive ? 'active' : ''}`}
                            onClick={() => onToolChange(tool.id)}
                            aria-label={`${tool.label} (${tool.shortcut})`}
                            aria-pressed={isActive}
                            data-tip={`${tool.label} (${tool.shortcut})`}
                        >
                            <Icon className="w-[14px] h-[14px]" />
                        </button>
                        {/* Separator after Razor tool to match Premiere Pro */}
                        {index === 5 && <div className="w-4 h-px bg-pp-border my-1" />}
                    </React.Fragment>
                );
            })}
            <button type="button" className="pp-icon-btn shrink-0 w-[26px] h-[26px] my-[1px]" onClick={onAddText} aria-label="Add text (T)" data-tip="Add text (T)">
                <TypeIcon className="w-[14px] h-[14px]" />
            </button>
        </div>
    );
};

export default ToolsPanel;
