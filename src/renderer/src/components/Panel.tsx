/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { type ReactNode } from 'react';

interface PanelProps {
  tabs: { id: string; label: ReactNode }[];
  active: string;
  onTab?: (id: string) => void;
  /** Extra controls at the right side of the header. */
  actions?: ReactNode;
  focused?: boolean;
  onFocus?: () => void;
  children: ReactNode;
  className?: string;
}

/** Docked panel with a tab header, like Premiere's panel groups. A blue outline marks the focused panel. */
export function Panel({ tabs, active, onTab, actions, focused, onFocus, children, className }: PanelProps) {
  return (
    <section className={`panel ${focused ? 'focused' : ''} ${className ?? ''}`} onPointerDownCapture={onFocus}>
      <header className="panel-header">
        <div className="panel-tabs">
          {tabs.map((t) => (
            <button key={t.id} className={`panel-tab ${t.id === active ? 'active' : ''}`} onClick={() => onTab?.(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}
