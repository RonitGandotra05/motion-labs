import { useRef } from 'react';

interface WorkspaceDividerProps {
  axis: 'horizontal' | 'vertical';
  label: string;
  controls: string;
  className?: string;
  value: number;
  min: number;
  max: number;
  reversed?: boolean;
  onResize: (value: number) => void;
}

export default function WorkspaceDivider({
  axis, label, controls, className, value, min, max, reversed = false, onResize
}: WorkspaceDividerProps) {
  const drag = useRef<{ start: number; value: number } | null>(null);
  const vertical = axis === 'vertical';
  const direction = reversed ? -1 : 1;
  const resize = (next: number) => onResize(Math.round(Math.max(min, Math.min(max, next))));

  return (
    <div
      className={`workspace-divider workspace-divider--${axis} ${className ?? ''}`}
      role="separator"
      aria-label={label}
      aria-controls={controls}
      aria-orientation={axis}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      tabIndex={0}
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { start: vertical ? event.clientX : event.clientY, value };
        event.preventDefault();
      }}
      onPointerMove={event => {
        if (!drag.current) return;
        const position = vertical ? event.clientX : event.clientY;
        resize(drag.current.value + (position - drag.current.start) * direction);
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        const increase = vertical ? 'ArrowRight' : 'ArrowDown';
        const decrease = vertical ? 'ArrowLeft' : 'ArrowUp';
        if (![increase, decrease, 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'Home' || event.key === 'End') resize(event.key === 'Home' ? min : max);
        else resize(value + (event.key === increase ? 1 : -1) * (event.shiftKey ? 36 : 12) * direction);
      }}
    />
  );
}
