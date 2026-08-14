/**
 * Shared Entropy Collector that captures mouse coordinates, velocity,
 * timing jitter, and combines with crypto.getRandomValues() for high-quality randomness.
 */
export class EntropyCollector {
  private timingBuffer: number[] = [];
  private coordBuffer: Array<{ x: number; y: number }> = [];
  private velocityBuffer: number[] = [];
  private isCollecting = false;
  private lastTime = 0;
  private lastX = 0;
  private lastY = 0;
  private totalDistance = 0;
  private requiredDistance = 1500; // px needed to fully charge
  private customSeed: number | null = null;

  constructor(requiredDistance = 1500) {
    this.requiredDistance = requiredDistance;
  }

  start() {
    this.isCollecting = true;
    this.timingBuffer = [];
    this.coordBuffer = [];
    this.velocityBuffer = [];
    this.totalDistance = 0;
    this.lastTime = performance.now();
    this.lastX = 0;
    this.lastY = 0;
    this.customSeed = null;

    if (typeof document !== 'undefined') {
      document.addEventListener('mousemove', this.handleMouseMove);
      document.addEventListener('keydown', this.handleKeyDown);
      document.addEventListener('wheel', this.handleWheel, { passive: true });
    }
  }

  stop() {
    this.isCollecting = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('mousemove', this.handleMouseMove);
      document.removeEventListener('keydown', this.handleKeyDown);
      document.removeEventListener('wheel', this.handleWheel);
    }
  }

  reset() {
    this.stop();
    this.timingBuffer = [];
    this.coordBuffer = [];
    this.velocityBuffer = [];
    this.totalDistance = 0;
    this.customSeed = null;
  }

  getProgress(): number {
    if (this.customSeed !== null) return 100;
    return Math.min(100, Math.floor((this.totalDistance / this.requiredDistance) * 100));
  }

  isComplete(): boolean {
    return this.customSeed !== null || this.totalDistance >= this.requiredDistance;
  }

  getStats() {
    return {
      progress: this.getProgress(),
      distance: Math.round(this.totalDistance),
      requiredDistance: this.requiredDistance,
      samples: this.coordBuffer.length + this.timingBuffer.length,
      isComplete: this.isComplete()
    };
  }

  /**
   * Feed a manual coordinate / movement point into the entropy pool
   */
  addPoint(x: number, y: number): { progress: number; isComplete: boolean; distance: number } {
    const now = performance.now();
    const delta = this.lastTime > 0 ? now - this.lastTime : 16;

    if (delta > 2) {
      this.timingBuffer.push(delta);
      if (this.timingBuffer.length > 1000) this.timingBuffer.shift();
    }

    this.coordBuffer.push({ x, y });
    if (this.coordBuffer.length > 500) this.coordBuffer.shift();

    if (this.lastX !== 0 || this.lastY !== 0) {
      const dx = x - this.lastX;
      const dy = y - this.lastY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > 0 && dist < 1000) {
        this.totalDistance += dist;
        const velocity = delta > 0 ? dist / delta : 0;
        this.velocityBuffer.push(velocity);
        if (this.velocityBuffer.length > 500) this.velocityBuffer.shift();
      }
    }

    this.lastX = x;
    this.lastY = y;
    this.lastTime = now;

    return {
      progress: this.getProgress(),
      isComplete: this.isComplete(),
      distance: Math.round(this.totalDistance)
    };
  }

  /**
   * Instantly charge with cryptographic entropy
   */
  instantCharge() {
    const cryptoBytes = new Uint32Array(32);
    crypto.getRandomValues(cryptoBytes);
    for (let i = 0; i < cryptoBytes.length; i++) {
      this.timingBuffer.push(cryptoBytes[i] % 1000);
      this.velocityBuffer.push(cryptoBytes[i] % 500);
      this.coordBuffer.push({ x: cryptoBytes[i] % 1920, y: (cryptoBytes[i] >> 8) % 1080 });
    }
    this.totalDistance = this.requiredDistance;
    this.customSeed = Math.random();
  }

  setSeed(seed: number) {
    this.customSeed = seed;
    this.totalDistance = this.requiredDistance;
  }

  public handleMouseMove = (e: MouseEvent) => {
    if (!this.isCollecting) return;
    this.addPoint(e.clientX, e.clientY);
  };

  private handleWheel = (e: WheelEvent) => {
    if (!this.isCollecting) return;
    if (this.timingBuffer.length > 1000) return;

    const now = performance.now();
    const delta = now - this.lastTime;
    this.lastTime = now;

    if (delta > 3) {
      this.timingBuffer.push(delta);
    }
    this.velocityBuffer.push(Math.abs(e.deltaY));
  };

  private handleKeyDown = (_e: KeyboardEvent) => {
    if (!this.isCollecting) return;
    if (this.timingBuffer.length > 1000) return;

    const now = performance.now();
    const delta = now - this.lastTime;
    this.lastTime = now;

    if (delta > 3) {
      this.timingBuffer.push(delta);
    }
  };

  /**
   * Feed new data back into entropy pool
   */
  feed(data: string) {
    let val = 0;
    for (let i = 0; i < data.length; i++) {
      val = (val << 5) - val + data.charCodeAt(i);
      val |= 0;
    }
    this.timingBuffer.push(Math.abs(val) % 1000);
    if (this.timingBuffer.length > 1000) {
      this.timingBuffer.shift();
    }
  }

  /**
   * Generate random seed (0 to 1)
   */
  getSeed(): number {
    if (this.customSeed !== null) {
      return this.customSeed;
    }

    const cryptoBytes = new Uint32Array(4);
    crypto.getRandomValues(cryptoBytes);
    let hash = cryptoBytes[0] ^ cryptoBytes[1] ^ cryptoBytes[2] ^ cryptoBytes[3];

    for (let i = 0; i < this.timingBuffer.length; i++) {
      const val = Math.floor(this.timingBuffer[i] * 1000);
      hash = ((hash << 5) - hash + val) | 0;
    }

    for (let i = 0; i < Math.min(this.coordBuffer.length, 200); i++) {
      const c = this.coordBuffer[i];
      hash = ((hash << 5) - hash + c.x * 31 + c.y * 17) | 0;
    }

    for (let i = 0; i < Math.min(this.velocityBuffer.length, 200); i++) {
      const v = Math.floor(this.velocityBuffer[i] * 10000);
      hash = ((hash << 5) - hash + v) | 0;
    }

    hash = ((hash << 5) - hash + (Date.now() & 0xFFFFFFFF)) | 0;
    return Math.abs(hash) / 2147483647;
  }

  getSeededRng(): () => number {
    let state = Math.floor(this.getSeed() * 2147483647);
    if (state === 0) state = 1;

    return () => {
      state ^= state << 13;
      state ^= state >> 17;
      state ^= state << 5;
      return Math.abs(state) / 2147483647;
    };
  }
}
