// A round avatar with the person's initial and a colour picked from their name,
// so "zaki" is the same colour on every phone.
const HUES = [14, 38, 152, 188, 212, 262, 300, 338];

export function hueOf(name = '') {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

export function Avatar({ name, size = 44, online = false, group = false }) {
  const letter = (name || '?').trim().charAt(0).toUpperCase();
  return (
    <span className={`avatar${group ? ' group' : ''}`} style={{ '--h': hueOf(name), '--s': `${size}px` }}>
      {group ? <GroupGlyph /> : letter}
      {online && <span className="dot" aria-label="online" />}
    </span>
  );
}

function GroupGlyph() {
  return (
    <svg width="55%" height="55%" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M15.5 6.2a3 3 0 0 1 0 5.6M17.5 14.2A5.5 5.5 0 0 1 20.5 19" />
    </svg>
  );
}
