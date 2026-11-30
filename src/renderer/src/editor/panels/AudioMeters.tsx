/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { useEffect, useRef } from 'react';
import { audioEngine } from '../audio-engine';
import './panels.css';

const FLOOR = -60;
const FALL_DB_PER_S = 26;
const HOLD_MS = 1600;
const HOLD_FALL_DB_PER_S = 18;

/**
 * Stereo program meters (0 … −60 dBFS) beside the timeline: peak bars with ballistics, peak-hold ticks and clip
 * indicators (click the meter to reset them). Fed by the audio engine's analysers on requestAnimationFrame.
 */
export function AudioMeters() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let last = performance.now();
    const disp = [FLOOR - 1, FLOOR - 1];
    const hold = [FLOOR - 1, FLOOR - 1];
    const holdAt = [0, 0];
    const clip = [false, false];
    let dirty = true;
    let w = 0;
    let h = 0;
    let dpr = 1;

    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      canvas.width = w;
      canvas.height = h;
      dirty = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const onClick = () => {
      clip[0] = clip[1] = false;
      hold[0] = hold[1] = FLOOR - 1;
      dirty = true;
    };
    canvas.addEventListener('click', onClick);

    const draw = () => {
      const top = 14 * dpr;
      const bottom = h - 16 * dpr;
      const mh = Math.max(10, bottom - top);
      const y = (db: number) => top + (Math.min(0, Math.max(FLOOR, db)) / FLOOR) * mh;
      ctx.clearRect(0, 0, w, h);
      const barW = Math.max(3, Math.round(6 * dpr));
      const gap = Math.round(2 * dpr);
      const x0 = Math.round(4 * dpr);
      const xs = [x0, x0 + barW + gap];
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      const stop = (db: number) => Math.min(1, Math.max(0, db / FLOOR));
      grad.addColorStop(0, '#ef5d5d');
      grad.addColorStop(stop(-6), '#ef5d5d');
      grad.addColorStop(stop(-6) + 0.001, '#f5d04a');
      grad.addColorStop(stop(-18), '#f5d04a');
      grad.addColorStop(stop(-18) + 0.001, '#3ecf8e');
      grad.addColorStop(1, '#2a9d68');
      for (let ch = 0; ch < 2; ch++) {
        const x = xs[ch];
        // track
        ctx.fillStyle = '#0d0d10';
        ctx.fillRect(x, top, barW, mh);
        // level
        if (disp[ch] > FLOOR) {
          const yy = y(disp[ch]);
          ctx.fillStyle = grad;
          ctx.fillRect(x, yy, barW, bottom - yy);
        }
        // peak hold
        if (hold[ch] > FLOOR) {
          const yy = Math.round(y(hold[ch]));
          ctx.fillStyle = hold[ch] > -6 ? '#ef5d5d' : hold[ch] > -18 ? '#f5d04a' : '#7be0b2';
          ctx.fillRect(x, yy, barW, Math.max(1, Math.round(1.5 * dpr)));
        }
        // clip indicator
        ctx.fillStyle = clip[ch] ? '#ff3b3b' : '#26262c';
        ctx.fillRect(x, 4 * dpr, barW, 6 * dpr);
      }
      // scale
      const labelX = w - 3 * dpr;
      ctx.font = `${Math.round(8.5 * dpr)}px ${getComputedStyle(canvas).fontFamily || 'sans-serif'}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const step = mh / dpr < 160 ? 12 : mh / dpr < 300 ? 6 : 3;
      const tickX = xs[1] + barW + gap;
      for (let db = 0; db >= FLOOR; db -= step) {
        const yy = Math.round(y(db)) + 0.5;
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(tickX, yy, Math.round(2 * dpr), 1);
        ctx.fillStyle = '#85858f';
        ctx.fillText(db === 0 ? '0' : String(db), labelX, yy);
      }
      ctx.fillStyle = '#5f5f68';
      ctx.textAlign = 'center';
      ctx.fillText('dB', w / 2, h - 7 * dpr);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const lv = audioEngine.getLevels();
      for (let ch = 0; ch < 2; ch++) {
        const target = Number.isFinite(lv.peak[ch]) ? Math.max(FLOOR - 1, lv.peak[ch]) : FLOOR - 1;
        const prev = disp[ch];
        disp[ch] = target >= disp[ch] ? target : Math.max(target, disp[ch] - FALL_DB_PER_S * dt);
        if (target >= hold[ch]) {
          hold[ch] = target;
          holdAt[ch] = now;
        } else if (now - holdAt[ch] > HOLD_MS && hold[ch] > FLOOR - 1) {
          hold[ch] = Math.max(FLOOR - 1, hold[ch] - HOLD_FALL_DB_PER_S * dt);
          dirty = true;
        }
        if (target >= -0.1 && !clip[ch]) {
          clip[ch] = true;
          dirty = true;
        }
        if (Math.abs(prev - disp[ch]) > 0.01) dirty = true;
      }
      if (dirty) {
        draw();
        dirty = false;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('click', onClick);
    };
  }, []);

  return (
    <aside className="meters cf-meters" aria-label="Audio meters">
      <canvas ref={ref} title="Program audio level (dBFS) — click to reset peak and clip indicators" />
    </aside>
  );
}
