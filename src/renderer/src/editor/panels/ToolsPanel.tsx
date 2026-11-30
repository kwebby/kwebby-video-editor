/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { ArrowRightToLine, Circle, Hand, MousePointer2, MoveHorizontal, Scissors, Square, Type, ZoomIn, ChevronsLeftRight } from 'lucide-react';
import { useEditor, type Tool } from '../store';

export const TOOLS: { id: Tool; label: string; key: string; icon: typeof Hand }[] = [
  { id: 'select', label: 'Selection Tool', key: 'V', icon: MousePointer2 },
  { id: 'trackForward', label: 'Track Select Forward Tool', key: 'A', icon: ArrowRightToLine },
  { id: 'ripple', label: 'Ripple Edit Tool', key: 'B', icon: ChevronsLeftRight },
  { id: 'razor', label: 'Razor Tool', key: 'C', icon: Scissors },
  { id: 'slip', label: 'Slip Tool', key: 'Y', icon: MoveHorizontal },
  { id: 'hand', label: 'Hand Tool', key: 'H', icon: Hand },
  { id: 'zoom', label: 'Zoom Tool', key: 'Z', icon: ZoomIn },
  { id: 'text', label: 'Type Tool', key: 'T', icon: Type },
  { id: 'rect', label: 'Rectangle Tool', key: 'U', icon: Square },
  { id: 'ellipse', label: 'Ellipse Tool', key: 'Shift+U', icon: Circle },
];

/** Vertical tool strip between the monitors and the inspector. */
export function ToolsPanel() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  return (
    <aside className="tools-strip" aria-label="Tools">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={`icon-btn ${tool === t.id ? 'active' : ''}`}
          title={`${t.label} (${t.key})`}
          aria-label={t.label}
          aria-pressed={tool === t.id}
          onClick={() => setTool(t.id)}
        >
          <t.icon size={16} />
        </button>
      ))}
    </aside>
  );
}
