# Architecture

Product name and links live in `src/shared/brand.ts` ("Video Editor and Encoder by Kwebby"); the installer names are in
`package.json` (`productName`) and `electron-builder.yml`.

## Project files

- `.veproj` = pretty JSON (`Project` in `src/shared/types.ts`). Media keep absolute paths plus `relPath` relative to the
  project file, so a moved project folder relinks itself (`src/main/project-files.ts`). Older `.cfproj` files open.
- **Package** = the same extension, but a ZIP (`manifest.json`, `project.json`, `media/…`, `proxies/…`) written by
  `src/main/project-package.ts`. Opening or importing one unpacks it into a chosen folder.
- **Auto-save** (`src/main/autosave.ts`): `<project dir>/Auto-Save/<name>--<projectId>--<stamp>.veproj`, the newest N kept.
  For untitled projects the copies go to `userData/Auto-Save` and Home offers them as recovered work.
- **Import Project** merges with fresh ids (`src/shared/project-merge.ts`).

## Stack

Electron 45 · electron-vite 6 · Vite 8 · React 19 · TypeScript 7 (strict) · zustand 5 + immer 11 · lucide-react icons ·
FFmpeg/ffprobe run as child processes from the main process. Tests: vitest (`tests/**/*.test.ts`).

```
src/
  shared/            pure TS, no DOM / no Node: imported by main, preload and renderer
    types.ts         Project model, JobSpec/JobState, DesktopApi (window.api surface)
    model.ts         factories + queries (createProject, layersAt, audioAt, clipEnd …)
    ops.ts           editing operations (placeMedia, razor, trim, ripple, lift/extract, transitions, tracks)
    time.ts          timecode/format helpers
    ipc.ts           IPC channel names + media:// URL helpers
    presets.ts       encoder/converter presets → ffmpeg args
    export-graph.ts  sequence → ffmpeg args + filter_complex
  main/              Electron main process (Node)
    index.ts         window, menu, protocol registration
    open-file.ts     finds the project file when the app is opened from Explorer or Finder
    media-protocol.ts media://local/<abs path> with HTTP Range (206) for <video> seeking
    ipc.ts           ipcMain handlers implementing DesktopApi
    ffmpeg/          paths, probe, thumbnails, waveform, job queue, hw detection
    projects.ts      .cfproj save/open + recent list in userData
  preload/index.ts   contextBridge → window.api (sandboxed, contextIsolation)
  renderer/src/
    App.tsx          top bar (Home · Convert · Encode · Edit) + routing + menu commands; on Windows and Linux also the
                     Menu button (Electron shows no menu bar when the title bar is hidden)
    app-store.ts     view, job mirror, ffmpeg info, recent projects, toasts
    pages/           Dashboard, Converter, Encoder, NewProjectDialog
    editor/
      store.ts       project (undoable via immer snapshots) + editor UI state
      playback.ts    master clock (performance.now) that drives `playhead`
      project-actions.ts new/open/save/import media
      useEditorShortcuts.ts Premiere-style keys
      EditorWorkspace.tsx docked layout
      timeline/      Timeline panel
      panels/        Source/Program monitors, Inspector, Project, Meters, ToolsPanel
      monitor/       compositor + overlays
      graphics.ts    canvas renderer for text/shape clips (preview + export)
      ExportDialog.tsx
```

## Rules

1. **Time is seconds (float)**; edits snap to the sequence frame grid (`settings.fps`).
2. **All project mutations go through `useEditor.getState().edit(label, fn)`** (one undo step) or
   `beginGesture()` + `editSilently()` during a drag + `endGesture(label)` at the end (one undo step per drag).
   Never mutate the project outside these.
3. **Editing semantics live in `src/shared/ops.ts`** (pure, unit-tested). UI code calls ops; it doesn't re-implement them.
4. **Playhead** is `useEditor().playhead` (not in history). Only `playback.ts` advances it during playback.
5. **Transitions** are centred on the cut between two adjacent clips on one track. During the window
   `[cut − d/2, cut + d/2]` both clips are visible (`layersAt` gives `transition.role` A/B and `progress` 0→1).
   Clips use media beyond their edges (handles); with no handle the edge frame is held.
6. **Visual transform semantics** (preview and export MUST agree): a media clip is first fitted into the sequence frame
   (`fit`: contain; `fill`: cover; `none`: native pixels), then scaled by `transform.scale` around its centre, rotated
   by `transform.rotation` degrees clockwise around its centre, then its centre is placed at
   `(W/2 + transform.x, H/2 + transform.y)`. Opacity = `transform.opacity × fade`.
   Text/shape clips are rasterised by `editor/graphics.ts` into a full-frame transparent canvas (W×H) with position,
   scale and rotation baked in; opacity and fades are applied by the preview (CSS) and by ffmpeg on export.
7. **No `drawtext` dependency**: exported text/shapes are PNGs rendered by the app (`window.api.writeTempFile`) and
   overlaid by ffmpeg — fonts match the preview exactly and work with ffmpeg builds without freetype.
8. **Media playback in the renderer** uses `window.api.mediaUrl(path)` (or `proxyPath` when the original isn't
   previewable). Never use `file://`.
9. Keyboard shortcuts live in `useEditorShortcuts.ts`; panels only handle pointer interaction.
10. Styling: CSS custom properties from `styles/tokens.css`; shared classes in `styles/base.css` (`.btn`, `.icon-btn`,
    `.input`, `.select`, `.field`, `.badge`, `.progress`, `.card`, `.modal*`). Each area adds its own CSS file and
    imports it from its component.

---

© 2026 Kwebby · Ramanpal Singh · [kwebby.com](https://kwebby.com/)
