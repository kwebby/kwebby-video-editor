/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { Split } from '../components/Split';
import { SourceMonitor } from './panels/SourceMonitor';
import { ProgramMonitor } from './panels/ProgramMonitor';
import { ToolsPanel } from './panels/ToolsPanel';
import { Inspector } from './panels/Inspector';
import { ProjectPanel } from './panels/ProjectPanel';
import { Timeline } from './timeline/Timeline';
import { AudioMeters } from './panels/AudioMeters';
import { useEditorShortcuts } from './useEditorShortcuts';
import { usePlaybackClock } from './playback';

/**
 * Premiere-style "Editing" workspace:
 *   ┌ Source ┬ Program ┬T┬ Inspector ┐
 *   ├ Project┴ Timeline ┴M┤           │
 */
export function EditorWorkspace({ active }: { active: boolean }) {
  useEditorShortcuts(active);
  usePlaybackClock();
  return (
    <div className="editor">
      <Split direction="row" initial={0.79} min={260} storageKey="editor-right">
        <Split direction="column" initial={0.5} min={180} storageKey="editor-vertical">
          <div className="editor-row">
            <Split direction="row" initial={0.5} min={280} storageKey="editor-monitors">
              <SourceMonitor />
              <ProgramMonitor />
            </Split>
            <ToolsPanel />
          </div>
          <div className="editor-row">
            <Split direction="row" initial={0.27} min={220} storageKey="editor-bottom">
              <ProjectPanel />
              <Timeline />
            </Split>
            <AudioMeters />
          </div>
        </Split>
        <Inspector />
      </Split>
    </div>
  );
}
