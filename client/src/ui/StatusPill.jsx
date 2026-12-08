const LABELS = {
  online: 'Connected',
  connecting: 'Connecting',
  offline: 'Offline',
  replaced: 'Open elsewhere',
};

/** Shows the connection state. Messages keep queueing while it's not "Connected". */
export function StatusPill({ status }) {
  return (
    <span className={`pill ${status}`} role="status" aria-live="polite">
      <span className="pill-dot" />
      {LABELS[status] ?? status}
    </span>
  );
}
