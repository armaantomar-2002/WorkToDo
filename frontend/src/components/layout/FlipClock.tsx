import { useEffect, useRef, useState } from 'react';
import { flipParts, safeZone } from '../../lib/clock';
import { usePreferences } from '../../api/hooks';

function Tile({ value, caption, wide }: { value: string; caption: string; wide?: 'wm' | 'wy' }) {
  const [shown, setShown] = useState(value);   // what the bottom half shows until the flap lands
  const [prev, setPrev] = useState(value);
  const [flap, setFlap] = useState(false);
  const last = useRef(value);
  useEffect(() => {
    if (value === last.current) return;
    setPrev(last.current); last.current = value; setFlap(true);
    const t = setTimeout(() => { setShown(value); setFlap(false); }, 560);
    return () => clearTimeout(t);
  }, [value]);
  const bottomOld = flap ? prev : shown;
  return (
    <div>
      <div className={`flip-tile ${wide ?? ''}`} aria-hidden="true">
        <div className="flip-half flip-top"><span>{value}</span></div>
        <div className="flip-half flip-bot"><span>{bottomOld}</span></div>
        {flap && <div className="flip-half flip-top flap"><span>{prev}</span></div>}
        {flap && <div className="flip-half flip-bot flap"><span>{value}</span></div>}
      </div>
      <div className="flip-cap">{caption}</div>
    </div>
  );
}

/** Black flip clock (top right): HH : MM, then DAY, MONTH and YEAR. 24 h, the user's time zone (Asia/Kolkata by default). */
export function FlipClock({ small = false }: { small?: boolean }) {
  const prefs = usePreferences();
  const zone = safeZone(prefs.data?.timeZone);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  const p = flipParts(now, zone);
  return (
    <div className={`flip flex items-start gap-1.5 ${small ? 'sm' : ''}`} role="timer" aria-label={`Current time ${p.hh}:${p.mm}, ${p.day} ${p.mon} ${p.year}, ${zone}`} data-testid="flip-clock" title={zone}>
      <Tile value={p.hh} caption="HRS" />
      <div className="flip-colon" aria-hidden="true"><i /><i /></div>
      <Tile value={p.mm} caption="MIN" />
      <div className="w-2" />
      <Tile value={p.day} caption="DAY" />
      <Tile value={p.mon} caption="MONTH" wide="wm" />
      <Tile value={p.year} caption="YEAR" wide="wy" />
    </div>
  );
}
