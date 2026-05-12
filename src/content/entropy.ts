/**
 * Enhanced entropy collector that captures mouse coordinates, velocity,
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
  private totalDistance = 0;       // cumulative px traveled
  private requiredDistance = 2000; // px needed to fully charge

  start() {
    this.isCollecting = true;
    this.timingBuffer = [];
    this.coordBuffer = [];
    this.velocityBuffer = [];
    this.totalDistance = 0;
    this.lastTime = performance.now();
    this.lastX = 0;
    this.lastY = 0;

    document.addEventListener('mousemove', this.handleMouseMove);
    document.addEventListener('keydown', this.handleKeyDown);
    document.addEventListener('wheel', this.handleWheel, { passive: true });
    console.log('[Entropy] Collection started (movement-based)');
  }

  stop() {
    this.isCollecting = false;
    document.removeEventListener('mousemove', this.handleMouseMove);
    document.removeEventListener('keydown', this.handleKeyDown);
    document.removeEventListener('wheel', this.handleWheel);
    console.log(`[Entropy] Collection stopped. Distance: ${Math.round(this.totalDistance)}px, Samples: timing=${this.timingBuffer.length}, coords=${this.coordBuffer.length}`);
  }

  getProgress(): number {
    if (!this.isCollecting) return 0;
    return Math.min(100, Math.floor((this.totalDistance / this.requiredDistance) * 100));
  }

  isComplete(): boolean {
    return this.totalDistance >= this.requiredDistance;
  }

  private handleMouseMove = (e: MouseEvent) => {
    if (!this.isCollecting) return;
    if (this.timingBuffer.length > 1000) return; // Cap buffer

    const now = performance.now();
    const delta = now - this.lastTime;

    // Capture timing jitter
    if (delta > 3) {
      this.timingBuffer.push(delta);
    }

    // Capture coordinates
    this.coordBuffer.push({ x: e.clientX, y: e.clientY });

    // Capture velocity (distance / time) and accumulate total distance
    if (this.lastX !== 0 || this.lastY !== 0) {
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      const distance = Math.sqrt(dx * dx + dy * dy);
      this.totalDistance += distance;
      const velocity = delta > 0 ? distance / delta : 0;
      this.velocityBuffer.push(velocity);
    }

    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.lastTime = now;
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
    
    // Add wheel delta as extra entropy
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
   * Feed new data back into the entropy pool to influence future randomness.
   */
  feed(data: string) {
    let val = 0;
    for (let i = 0; i < data.length; i++) {
      val = (val << 5) - val + data.charCodeAt(i);
      val |= 0;
    }
    // Mix the resulting value into the timing buffer
    this.timingBuffer.push(Math.abs(val) % 1000);
    
    // Keep buffer capped
    if (this.timingBuffer.length > 1000) {
      this.timingBuffer.shift();
    }
  }

  /**
   * Generates a high-quality random seed by combining:
   * 1. User entropy (timing, coordinates, velocity)
   * 2. crypto.getRandomValues() for cryptographic randomness
   * 3. Current timestamps
   */
  getSeed(): number {
    // Start with cryptographic random bytes
    const cryptoBytes = new Uint32Array(4);
    crypto.getRandomValues(cryptoBytes);
    let hash = cryptoBytes[0] ^ cryptoBytes[1] ^ cryptoBytes[2] ^ cryptoBytes[3];

    // Mix in timing entropy
    for (let i = 0; i < this.timingBuffer.length; i++) {
      const val = Math.floor(this.timingBuffer[i] * 1000); // microsecond precision
      hash = ((hash << 5) - hash + val) | 0;
    }

    // Mix in coordinate entropy
    for (let i = 0; i < Math.min(this.coordBuffer.length, 200); i++) {
      const c = this.coordBuffer[i];
      hash = ((hash << 5) - hash + c.x * 31 + c.y * 17) | 0;
    }

    // Mix in velocity entropy
    for (let i = 0; i < Math.min(this.velocityBuffer.length, 200); i++) {
      const v = Math.floor(this.velocityBuffer[i] * 10000);
      hash = ((hash << 5) - hash + v) | 0;
    }

    // Mix in current timestamp for uniqueness across calls
    hash = ((hash << 5) - hash + (Date.now() & 0xFFFFFFFF)) | 0;

    return Math.abs(hash) / 2147483647; // Normalize to 0-1
  }

  /**
   * Get a seeded random number generator function.
   * Returns a function that produces different values each call.
   */
  getSeededRng(): () => number {
    let state = Math.floor(this.getSeed() * 2147483647);
    if (state === 0) state = 1;

    // xorshift32 PRNG
    return () => {
      state ^= state << 13;
      state ^= state >> 17;
      state ^= state << 5;
      return Math.abs(state) / 2147483647;
    };
  }
}
