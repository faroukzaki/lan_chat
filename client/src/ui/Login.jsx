import { useState } from 'react';

/** The first screen: pick the name everyone will see. */
export function Login({ onJoin }) {
  const [name, setName] = useState('');
  const clean = name.trim().toLowerCase().replace(/\s+/g, '-');
  const bad = clean === 'server';

  function submit(e) {
    e.preventDefault();
    if (clean && !bad) onJoin(clean);
  }

  return (
    <main className="login">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-inner">
        <div className="mark" aria-hidden="true">
          <Signal />
        </div>
        <h1 className="login-title">
          Talk to anyone<br />on this <em>Wi-Fi.</em>
        </h1>
        <p className="login-sub">No internet, no accounts. Messages go from your phone to the laptop and straight to them, locked end to end.</p>

        <form onSubmit={submit} className="login-form">
          <label htmlFor="name" className="label">Your name</label>
          <div className="login-row">
            <input
              id="name"
              className="field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. anas"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck="false"
              maxLength={24}
              autoFocus
            />
            <button className="btn primary" disabled={!clean || bad}>Join</button>
          </div>
          <p className={`hint${bad ? ' bad' : ''}`}>
            {bad ? '“server” is taken by the laptop itself.' : clean ? <>You'll show up as <b>{clean}</b></> : 'Lowercase, no spaces. Others use it to find you.'}
          </p>
        </form>
      </div>
      <footer className="login-foot mono">{location.host} · CSEN 503</footer>
    </main>
  );
}

export function Signal({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M6 20a14 14 0 0 1 20 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M11 25a7 7 0 0 1 10 0" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <circle cx="16" cy="9" r="3.5" fill="currentColor" />
    </svg>
  );
}
