// Circuit breaker for one remote dependency (the Python AI service).
//
// closed:    calls go through; `failures` consecutive failures (errors, timeouts, 5xx) open it.
// open:      calls are refused at once, so the caller uses its local fallback and pays nothing.
// half_open: after `cooldownMs`, one trial decides: success closes, failure opens for another cool-down.
//            With a `probe` (a cheap health check), the trial runs in the background and real calls
//            stay refused until it succeeds; without one, the next real call is the trial.
//
// `now` is injectable so the state machine can be tested with fake time.

export function createBreaker({ failures = 3, cooldownMs = 30_000, probe = null, now = Date.now } = {}) {
  let state = 'closed';
  let count = 0; // consecutive failures while closed
  let openedAt = 0;
  let trialAt = null; // when the half-open trial started; null when none is running

  const breaker = {
    onChange: null, // (from, to) => void, for logging
    state: () => state,

    // True if a call may go ahead now.
    allow() {
      if (state === 'closed') return true;
      const t = now();
      if (state === 'open') {
        if (t - openedAt < cooldownMs) return false;
        move('half_open');
      }
      // half_open: one trial at a time; a trial that never reported back is replaced after a cool-down.
      if (trialAt !== null && t - trialAt < cooldownMs) return false;
      trialAt = t;
      if (!probe) return true;
      Promise.resolve()
        .then(probe)
        .then((ok) => (ok ? breaker.success() : breaker.failure()))
        .catch(() => breaker.failure());
      return false;
    },

    success() {
      count = 0;
      trialAt = null;
      if (state !== 'closed') move('closed');
    },

    failure() {
      trialAt = null;
      if (state === 'half_open') return open();
      if (state === 'open') return;
      count += 1;
      if (count >= failures) open();
    },

    snapshot() {
      const retryInMs = state === 'open' ? Math.max(0, cooldownMs - (now() - openedAt)) : 0;
      return { state, failures: count, retry_in_ms: retryInMs };
    },

    reset() {
      state = 'closed';
      count = 0;
      trialAt = null;
    },
  };

  function open() {
    count = 0;
    openedAt = now();
    move('open');
  }

  function move(to) {
    const from = state;
    state = to;
    if (from !== to) breaker.onChange?.(from, to);
  }

  return breaker;
}
