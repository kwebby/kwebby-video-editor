/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { COMPANY, COMPANY_URL, COPYRIGHT, WATERMARK } from '@shared/brand';
import './watermark.css';

/** "kwebby.com · Ramanpal Singh" credit. App UI only: it is never drawn on previews or exported video. */
export function Watermark() {
  return (
    <a className="kw-watermark" href={COMPANY_URL} target="_blank" rel="noreferrer" title={`Visit ${COMPANY}`}>
      {WATERMARK}
    </a>
  );
}

/** Credit bar along the bottom of every screen. */
export function CreditBar() {
  return (
    <footer className="app-credit">
      <span>{COPYRIGHT}</span>
      <Watermark />
    </footer>
  );
}

/** Credit line at the bottom of every dialog. */
export function DialogCredit() {
  return (
    <div className="modal-credit">
      <Watermark />
    </div>
  );
}
