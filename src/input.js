// Keyboard + pointer-lock mouse input. Consumers read the public fields each frame.
export class Input {
  static current = null;      // the live instance (lets world events claim a key without plumbing)
  constructor(canvas) {
    Input.current = this;
    this.canvas = canvas;
    this.keys = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.firePrimary = false;   // LMB held
    this.fireSecondary = false; // RMB held
    this.locked = false;
    this.claim = new Set();     // key codes a prompt owns this frame (interaction): default actions must ignore them
    this.swallowed = new Set(); // codes an interaction consumed: ignored by default actions until released
    this.onKeyPress = null;     // (code) => void, fires once per keydown
    // mouse presses with a timestamp: a click shorter than a frame is never
    // lost, and presses made while the game isn't reading them expire
    this.presses = { 0: -1, 2: -1, KeyE: -1, KeyQ: -1 };

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code in this.presses) this.presses[e.code] = performance.now();
      if (this.onKeyPress) this.onKeyPress(e.code);
      if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); this.swallowed.delete(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.swallowed.clear(); });

    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      if (e.button === 0) this.firePrimary = true;
      if (e.button === 2) this.fireSecondary = true;
      if (e.button in this.presses) this.presses[e.button] = performance.now();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firePrimary = false;
      if (e.button === 2) this.fireSecondary = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) {
        this.firePrimary = false;
        this.fireSecondary = false;
      }
      if (this.onLockChange) this.onLockChange(this.locked);
    });
  }

  requestLock() {
    if (!this.locked) {
      // modern browsers return a promise that rejects without a user gesture
      try { this.canvas.requestPointerLock()?.catch?.(() => {}); } catch { /* not allowed right now */ }
    }
  }

  releaseLock() {
    if (this.locked) document.exitPointerLock();
  }

  // true once per press made in the last 250 ms (button 0 = LMB, 2 = RMB, or 'KeyE' / 'KeyQ')
  takePress(button) {
    const t = this.presses[button];
    if (t < 0) return false;
    this.presses[button] = -1;
    return performance.now() - t < 250;
  }

  // true while an interaction prompt owns the key (live prompt, or consumed and still held)
  blocked(code) { return this.claim.has(code) || this.swallowed.has(code); }

  down(code) {
    return this.keys.has(code);
  }

  // Returns accumulated mouse deltas since last call and resets them.
  consumeMouse() {
    const d = { x: this.mouseDX, y: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return d;
  }
}
