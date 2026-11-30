/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Upload } from 'lucide-react';
import '../styles/pages.css';

interface DropZoneProps {
  onFiles: (paths: string[]) => void;
  children?: ReactNode;
  className?: string;
  /** Text shown in the overlay while files are dragged over. */
  label?: string;
  disabled?: boolean;
  /** Keep only paths that pass this test (e.g. a media extension check). */
  accept?: (path: string) => boolean;
}

/** Wraps an area that accepts files dropped from Finder / Explorer; shows an overlay while dragging. */
export function DropZone({ onFiles, children, className, label = 'Drop files to add them', disabled, accept }: DropZoneProps) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

  return (
    <div
      className={`cf-dropzone ${over ? 'over' : ''} ${className ?? ''}`}
      onDragEnter={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        if (disabled) return;
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        if (disabled || !hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => {
            try {
              return window.api.pathForFile(f);
            } catch {
              return '';
            }
          })
          .filter((p) => !!p && (!accept || accept(p)));
        if (paths.length) onFiles(paths);
      }}
    >
      {children}
      {over && (
        <div className="cf-drop-overlay" aria-hidden="true">
          <div className="cf-drop-inner">
            <Upload size={22} />
            <span>{label}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Large empty-state target: click to browse, or drop files on the surrounding DropZone. */
export function DropEmpty({ title, hint, onBrowse, icon }: { title: string; hint: string; onBrowse: () => void; icon?: ReactNode }) {
  return (
    <button type="button" className="cf-drop-empty" onClick={onBrowse}>
      <span className="cf-drop-empty-icon">{icon ?? <Upload size={22} />}</span>
      <strong>{title}</strong>
      <span className="muted">{hint}</span>
    </button>
  );
}
