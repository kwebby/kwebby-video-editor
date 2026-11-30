/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Premiere-style keyboard shortcuts for the editor. Active only while the Edit view is shown and focus is not in a
 * text field. Source-vs-program commands follow the focused panel (blue outline), like Premiere.
 */
import { useEffect } from 'react';
import { applyDefaultTransitions, deleteClips, liftOrExtract, razorAt, addMarker, placeMedia, targetedTrack, closeGapAt } from '@shared/ops';
import { editPoints, sequenceDuration, getActiveSequence } from '@shared/model';
import { useEditor, getSequence } from './store';
import { useApp } from '../app-store';

export function useEditorShortcuts(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const app = useApp.getState();
      if (app.exportOpen || app.dialog || app.newProjectOpen) return;
      if (handleKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}

function handleKey(e: KeyboardEvent): boolean {
  const s = useEditor.getState();
  const seq = getSequence();
  const fps = seq.settings.fps;
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key;
  const k = key.toLowerCase();
  const sourceFocused = s.focus === 'source' && !!s.sourceMediaId;
  const sourceMedia = s.project.media.find((m) => m.id === s.sourceMediaId);

  /* --- modifier shortcuts --- */
  if (mod && k === 'k') {
    s.edit('Add Edit', (_p, sq) => razorAt(sq, s.playhead));
    return true;
  }
  if (mod && k === 'd') {
    s.edit('Apply Default Transition', (_p, sq) => {
      applyDefaultTransitions(sq, s.playhead);
    });
    return true;
  }
  if (mod && e.shiftKey && k === 'a') {
    s.setSelection([]);
    return true;
  }
  if (mod && k === 'a') {
    s.setSelection(seq.clips.map((c) => c.id));
    return true;
  }
  if (mod) return false;

  /* --- transport --- */
  if (key === ' ') {
    if (sourceFocused) s.setSourcePlaying(!s.sourcePlaying);
    else s.togglePlay();
    return true;
  }
  if (k === 'l' || k === 'j' || k === 'k') {
    if (sourceFocused) {
      s.setSourcePlaying(k === 'l');
      return true;
    }
    if (k === 'k') s.setPlaying(false);
    else {
      const dir = k === 'l' ? 1 : -1;
      const cur = s.playing ? s.rate : 0;
      const next = Math.sign(cur) === dir ? Math.min(8, Math.abs(cur) * 2) * dir : dir;
      s.setPlaying(true, next);
    }
    return true;
  }
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const step = (e.shiftKey ? 5 : 1) / fps * (key === 'ArrowLeft' ? -1 : 1);
    if (sourceFocused) s.setSourceTime(s.sourceTime + step);
    else {
      s.setPlaying(false);
      s.setPlayhead(s.playhead + step);
    }
    return true;
  }
  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const pts = editPoints(seq);
    const t = s.playhead;
    const target = key === 'ArrowUp' ? [...pts].reverse().find((p) => p < t - 1e-3) : pts.find((p) => p > t + 1e-3);
    if (target !== undefined) s.setPlayhead(target);
    return true;
  }
  if (key === 'Home') {
    if (sourceFocused) s.setSourceTime(0);
    else s.setPlayhead(0);
    return true;
  }
  if (key === 'End') {
    if (sourceFocused) s.setSourceTime(sourceMedia?.duration ?? 0);
    else s.setPlayhead(sequenceDuration(seq));
    return true;
  }

  /* --- marks --- */
  if (k === 'i' || k === 'o') {
    const field = k === 'i' ? 'markIn' : 'markOut';
    if (e.altKey) {
      // clear mark
      if (sourceFocused) s.editSilently((p) => { const m = p.media.find((x) => x.id === s.sourceMediaId); if (m) m[field] = undefined; });
      else s.edit(`Clear ${k === 'i' ? 'In' : 'Out'}`, (_p, sq) => { sq[field] = undefined; });
      return true;
    }
    if (e.shiftKey) {
      // go to mark
      const t = sourceFocused ? sourceMedia?.[field] : seq[field];
      if (t !== undefined) {
        if (sourceFocused) s.setSourceTime(t);
        else s.setPlayhead(t);
      }
      return true;
    }
    if (sourceFocused) s.editSilently((p) => { const m = p.media.find((x) => x.id === s.sourceMediaId); if (m) m[field] = s.sourceTime; });
    else s.edit(`Mark ${k === 'i' ? 'In' : 'Out'}`, (_p, sq) => { sq[field] = s.playhead; });
    return true;
  }
  if (k === 'x' && !sourceFocused) {
    // mark clip under playhead on the targeted video track
    const vt = targetedTrack(seq, 'video');
    const c = seq.clips.find((x) => (!vt || x.trackId === vt.id) && x.start <= s.playhead && x.start + x.duration > s.playhead);
    if (c) s.edit('Mark Clip', (_p, sq) => { sq.markIn = c.start; sq.markOut = c.start + c.duration; });
    return true;
  }
  if (k === 'm') {
    s.edit('Add Marker', (_p, sq) => addMarker(sq, s.playhead));
    return true;
  }

  /* --- source → program edits --- */
  if ((key === ',' || key === '.') && sourceMedia) {
    sourceToProgram(key === ',' ? 'insert' : 'overwrite');
    return true;
  }
  if (key === ';' || key === "'") {
    if (seq.markIn !== undefined && seq.markOut !== undefined && seq.markOut > seq.markIn) {
      const extract = key === "'";
      s.edit(extract ? 'Extract' : 'Lift', (_p, sq) => {
        liftOrExtract(sq, sq.markIn!, sq.markOut!, extract);
        if (extract) sq.markOut = undefined;
      });
      if (extract) s.setPlayhead(seq.markIn);
    }
    return true;
  }

  /* --- delete --- */
  if (key === 'Delete' || key === 'Backspace') {
    if (s.selectedTransitionId) {
      const id = s.selectedTransitionId;
      s.edit('Delete Transition', (_p, sq) => { sq.transitions = sq.transitions.filter((x) => x.id !== id); });
      s.setSelection([]);
      return true;
    }
    if (s.selection.length) {
      const ids = s.selection;
      s.edit(e.shiftKey ? 'Ripple Delete' : 'Delete', (_p, sq) => deleteClips(sq, ids, e.shiftKey, s.linkedSelection));
      s.setSelection([]);
    } else if (e.shiftKey) {
      const vt = targetedTrack(seq, 'video') ?? seq.tracks[0];
      s.edit('Ripple Delete Gap', (_p, sq) => closeGapAt(sq, vt.id, s.playhead));
    }
    return true;
  }

  /* --- tools --- */
  const toolKeys: Record<string, Parameters<typeof s.setTool>[0]> = {
    v: 'select', a: 'trackForward', b: 'ripple', c: 'razor', y: 'slip', h: 'hand', z: 'zoom', t: 'text', u: e.shiftKey ? 'ellipse' : 'rect',
  };
  if (toolKeys[k]) {
    s.setTool(toolKeys[k]);
    return true;
  }

  /* --- timeline view --- */
  if (k === 's' && !e.shiftKey) {
    s.toggleSnapping();
    return true;
  }
  if (key === '=' || key === '+') {
    s.setZoom(s.pxPerSecond * 1.4);
    return true;
  }
  if (key === '-' || key === '_') {
    s.setZoom(s.pxPerSecond / 1.4);
    return true;
  }
  if (key === '\\') {
    window.dispatchEvent(new CustomEvent('timeline:zoom-fit'));
    return true;
  }
  if (key === 'Escape') {
    s.setSelection([]);
    s.setTool('select');
    return true;
  }
  return false;
}

/** Insert (,) or Overwrite (.) the source monitor's in/out range at the program playhead on the targeted tracks. */
export function sourceToProgram(mode: 'insert' | 'overwrite', opts?: { takeVideo?: boolean; takeAudio?: boolean; at?: number }): void {
  const s = useEditor.getState();
  const m = s.project.media.find((x) => x.id === s.sourceMediaId);
  if (!m) return;
  const seq = getActiveSequence(s.project);
  const vt = targetedTrack(seq, 'video');
  const at = targetedTrack(seq, 'audio');
  if (!vt && !at) {
    useApp.getState().notify('Target a video or audio track first (click V1 / A1 in the track header).', 'error');
    return;
  }
  const where = opts?.at ?? (seq.markIn !== undefined && seq.markOut === undefined ? seq.markIn : s.playhead);
  let duration = 0;
  s.edit(mode === 'insert' ? 'Insert' : 'Overwrite', (_p, sq) => {
    const clips = placeMedia(sq, m, {
      at: where,
      in: m.markIn,
      out: m.markOut,
      videoTrackId: vt?.id ?? null,
      audioTrackId: at?.id ?? null,
      mode,
      takeVideo: opts?.takeVideo,
      takeAudio: opts?.takeAudio,
    });
    duration = clips[0]?.duration ?? 0;
  });
  s.setPlayhead(where + duration);
}
