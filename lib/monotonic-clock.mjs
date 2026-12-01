// Milliseconds from a monotonic clock, for deadlines, timeouts and durations.
// Date.now() follows the wall clock, which can step by seconds (seen in WSL2 during
// Phase J: a backup made later carried an earlier time, a 3 s window ended after 0.8 s).
// Wall time stays for timestamps that are shown or stored.
export const monotonicMs = () => Math.floor(performance.now());
