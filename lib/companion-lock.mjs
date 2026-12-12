// Block 25: one lock per instance for everything that starts, stops or reconfigures a companion process (B3,
// IW4MAdmin). The conflict check and the spawn of both services run inside it, so two simultaneous starts
// cannot both pass their check. Actions of different instances never wait for each other.
export function createCompanionLock() {
  const tails = new Map();
  return {
    run(instanceId, action) {
      const result = (tails.get(instanceId) ?? Promise.resolve()).then(action);
      const tail = result.catch(() => {});
      tails.set(instanceId, tail);
      tail.then(() => { if (tails.get(instanceId) === tail) tails.delete(instanceId); });
      return result;
    }
  };
}
