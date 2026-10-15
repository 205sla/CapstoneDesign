// Deterministic adapter time. Model and engine stubs still settle asynchronously.
export class VoiceTestClock {
  time = 0;
  next = 0;
  timers = new Map();
  now = () => this.time;
  setTimeout = (callback, delay = 0) => {
    const id = ++this.next;
    this.timers.set(id, { callback, at: this.time + Math.max(0, delay) });
    return id;
  };
  clearTimeout = id => this.timers.delete(id);
  async advance(ms) {
    const target = this.time + ms;
    for (;;) {
      const next = [...this.timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      this.time = next[1].at; this.timers.delete(next[0]); next[1].callback();
      await new Promise(setImmediate);
    }
    this.time = target;
    await new Promise(setImmediate);
  }
}
