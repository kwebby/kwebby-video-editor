/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { ArrowUpRight } from 'lucide-react';
import { AUTHOR, COMPANY, COMPANY_URL, HIRE_URL } from '@shared/brand';

/** "Made by Kwebby · Ramanpal Singh | Hire us" — opens kwebby.com in the default browser. */
export function KwebbyBadge({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`kw-badge ${compact ? 'compact' : ''}`}>
      <a className="kw-made" href={COMPANY_URL} target="_blank" rel="noreferrer" title={`Made by ${AUTHOR}, ${COMPANY}`}>
        <span className="kw-mark" aria-hidden="true">
          K
        </span>
        <span>
          Made by <b>{COMPANY}</b>
          {!compact && ` · ${AUTHOR}`}
        </span>
      </a>
      <a className="kw-hire" href={HIRE_URL} target="_blank" rel="noreferrer" title={`Hire ${COMPANY} for your next project`}>
        Hire us <ArrowUpRight size={12} />
      </a>
    </div>
  );
}
