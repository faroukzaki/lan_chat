// Small line icons, drawn on a 24px grid. currentColor so they follow the theme.
const base = { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

export const Back = (p) => <svg {...base} {...p}><path d="M15 5l-7 7 7 7" /></svg>;
export const Send = (p) => <svg {...base} {...p}><path d="M5 12h13M13 6l6 6-6 6" /></svg>;
export const Plus = (p) => <svg {...base} {...p}><path d="M12 5v14M5 12h14" /></svg>;
export const Lock = (p) => <svg {...base} {...p}><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" /></svg>;
export const Unlock = (p) => <svg {...base} {...p}><rect x="5" y="11" width="14" height="9" rx="2.5" /><path d="M8.5 11V8a3.5 3.5 0 0 1 6.8-1.2" /></svg>;
export const Users = (p) => <svg {...base} {...p}><circle cx="9" cy="9" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M15.5 6.2a3 3 0 0 1 0 5.6M17.5 14.2A5.5 5.5 0 0 1 20.5 19" /></svg>;
export const Chat = (p) => <svg {...base} {...p}><path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4A8 8 0 1 1 20 12z" /></svg>;
export const Gear = (p) => <svg {...base} {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>;
export const Check = (p) => <svg {...base} {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
export const Close = (p) => <svg {...base} {...p}><path d="M6 6l12 12M18 6L6 18" /></svg>;
export const Warn = (p) => <svg {...base} {...p}><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17.2v.1" /></svg>;

/** Message ticks: clock -> one tick -> two ticks. */
export function Ticks({ status }) {
  if (status === 'held' || status === 'waiting') {
    return (
      <svg className={`ticks ${status}`} width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-label={status === 'held' ? 'Waiting for their key' : 'Sending'}>
        <circle cx="8" cy="8" r="5.5" /><path d="M8 5v3.2l2 1.3" />
      </svg>
    );
  }
  const two = status === 'delivered';
  return (
    <svg className={`ticks ${status}`} width="20" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-label={two ? 'Delivered' : 'Sent'}>
      <path d="M2 8.5l3.5 3.5L12 4.5" />
      {two && <path d="M8.5 11.6l.4.4L15.5 4.5" />}
    </svg>
  );
}
