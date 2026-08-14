import React, { useState, useEffect, useRef, useCallback } from 'react';
import { MousePointer2, Zap, CheckCircle2, RotateCcw, Activity, ShieldCheck, Sparkles } from 'lucide-react';
import { EntropyCollector } from '../common/entropy';

interface EntropyZoneProps {
  isEntropyCharged: boolean;
  onSaveConfig: (config: { isEntropyCharged: boolean }) => void;
  safeSend: (tabId: number, message: any) => Promise<any>;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  size: number;
  color: string;
}

const COLORS = ['#0078d4', '#00c6ff', '#10b981', '#6366f1', '#38bdf8'];

export const EntropyZone: React.FC<EntropyZoneProps> = ({
  isEntropyCharged,
  onSaveConfig,
  safeSend,
}) => {
  const [isCharging, setIsCharging] = useState(false);
  const [progress, setProgress] = useState(isEntropyCharged ? 100 : 0);
  const [stats, setStats] = useState({ distance: 0, required: 1200, samples: 0, speed: 0 });
  const [justCompleted, setJustCompleted] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const entropyRef = useRef<EntropyCollector>(new EntropyCollector(1200));
  const particlesRef = useRef<Particle[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const lastPointTimeRef = useRef<number>(0);
  const isChargingRef = useRef(isCharging);
  isChargingRef.current = isCharging;

  // Keep progress in sync if config changes externally
  useEffect(() => {
    if (isEntropyCharged && !isCharging) {
      setProgress(100);
    }
  }, [isEntropyCharged, isCharging]);

  // Complete charging helper
  const finalizeCharge = useCallback(async () => {
    setIsCharging(false);
    setProgress(100);
    setJustCompleted(true);
    setTimeout(() => setJustCompleted(false), 3000);

    const seed = entropyRef.current.getSeed();
    onSaveConfig({ isEntropyCharged: true });

    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const tabId = tabs[0]?.id;
      if (tabId) {
        await safeSend(tabId, { type: 'STOP_ENTROPY' });
        await safeSend(tabId, { type: 'SET_ENTROPY_SEED', seed });
      }
    } catch {
      // Ignore tab messaging error if closed
    }
  }, [onSaveConfig, safeSend]);

  // Add sample point from mouse movement
  const recordMovement = useCallback((clientX: number, clientY: number, rect?: DOMRect) => {
    const res = entropyRef.current.addPoint(clientX, clientY);
    const collectorStats = entropyRef.current.getStats();

    const now = performance.now();
    const dt = now - lastPointTimeRef.current;
    lastPointTimeRef.current = now;
    const speed = dt > 0 ? Math.round((collectorStats.distance / Math.max(1, dt)) * 10) : 0;

    setStats({
      distance: collectorStats.distance,
      required: collectorStats.requiredDistance,
      samples: collectorStats.samples,
      speed: Math.min(speed, 999),
    });

    setProgress(res.progress);

    // Spawn canvas particles if canvas is present
    if (canvasRef.current && rect) {
      const x = clientX - rect.left;
      const y = clientY - rect.top;

      for (let i = 0; i < 3; i++) {
        const angle = Math.random() * Math.PI * 2;
        const velocity = Math.random() * 2 + 1;
        particlesRef.current.push({
          x,
          y,
          vx: Math.cos(angle) * velocity,
          vy: Math.sin(angle) * velocity,
          alpha: 1,
          size: Math.random() * 3 + 2,
          color: COLORS[Math.floor(Math.random() * COLORS.length)],
        });
      }
      if (particlesRef.current.length > 80) {
        particlesRef.current.splice(0, particlesRef.current.length - 80);
      }
    }

    if (res.isComplete) {
      finalizeCharge();
    }
  }, [finalizeCharge]);

  // Canvas particle animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let running = true;

    const render = () => {
      if (!running) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Draw subtle futuristic grid dots
      ctx.fillStyle = 'rgba(0, 120, 212, 0.06)';
      const step = 20;
      for (let x = 10; x < canvas.width; x += step) {
        for (let y = 10; y < canvas.height; y += step) {
          ctx.fillRect(x, y, 1.5, 1.5);
        }
      }

      // Render & update particles
      for (let i = particlesRef.current.length - 1; i >= 0; i--) {
        const p = particlesRef.current[i];
        p.x += p.vx;
        p.y += p.vy;
        p.alpha -= 0.035;

        if (p.alpha <= 0) {
          particlesRef.current.splice(i, 1);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      animFrameRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      running = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  // Global window listener when actively charging in Sidepanel
  useEffect(() => {
    if (!isCharging) return;

    const handleWindowMouseMove = (e: MouseEvent) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      recordMovement(e.clientX, e.clientY, rect);
    };

    const handleWindowTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        const t = e.touches[0];
        const rect = canvasRef.current?.getBoundingClientRect();
        recordMovement(t.clientX, t.clientY, rect);
      }
    };

    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('touchmove', handleWindowTouchMove, { passive: true });

    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('touchmove', handleWindowTouchMove);
    };
  }, [isCharging, recordMovement]);

  // Tab polling when charging
  useEffect(() => {
    if (!isCharging) return;

    let isMounted = true;
    let tabId: number | undefined;

    const initTab = async () => {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = tabs[0]?.id;
        if (tabId) {
          await safeSend(tabId, { type: 'START_ENTROPY' });
        }
      } catch {
        // Tab unreachable
      }
    };

    initTab();

    const interval = setInterval(async () => {
      if (!isMounted || !tabId) return;
      try {
        const res = await safeSend(tabId, { type: 'GET_ENTROPY_PROGRESS' });
        if (res?.progress && res.progress > 0) {
          setProgress(prev => {
            const combined = Math.max(prev, res.progress);
            if (combined >= 100) {
              finalizeCharge();
            }
            return combined;
          });
        }
      } catch {
        // Ignore
      }
    }, 200);

    return () => {
      isMounted = false;
      clearInterval(interval);
      if (tabId) {
        safeSend(tabId, { type: 'STOP_ENTROPY' }).catch(() => {});
      }
    };
  }, [isCharging, finalizeCharge, safeSend]);

  const handleStartCharging = () => {
    entropyRef.current.reset();
    entropyRef.current.start();
    setIsCharging(true);
    setProgress(0);
    setStats({ distance: 0, required: 1200, samples: 0, speed: 0 });
  };

  const handleInstantCharge = () => {
    entropyRef.current.instantCharge();
    finalizeCharge();
  };

  const handleReset = () => {
    entropyRef.current.reset();
    setIsCharging(false);
    setProgress(0);
    setStats({ distance: 0, required: 1200, samples: 0, speed: 0 });
    onSaveConfig({ isEntropyCharged: false });
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isCharging) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    recordMovement(e.clientX, e.clientY, rect);
  };

  return (
    <section style={{ ...styles.card, ...(isEntropyCharged ? styles.chargedCard : {}) }}>
      <div style={styles.header}>
        <div style={styles.titleGroup}>
          <div style={{ ...styles.iconBadge, background: isEntropyCharged ? '#ecfdf5' : '#eff6ff' }}>
            <MousePointer2 size={16} color={isEntropyCharged ? '#10b981' : '#0078d4'} />
          </div>
          <div>
            <h3 style={styles.title}>Human Entropy</h3>
            <p style={styles.subtitle}>Anti-bot mouse kinematics & behavioral seed</p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {isEntropyCharged ? (
            <span style={styles.chargedBadge}>
              <CheckCircle2 size={12} color="#059669" /> Recorded & Saved
            </span>
          ) : isCharging ? (
            <span style={styles.chargingBadge}>
              <Activity size={12} className="spin" color="#0078d4" /> Recording...
            </span>
          ) : (
            <span style={styles.idleBadge}>Not Recorded</span>
          )}
        </div>
      </div>

      {/* Interactive Canvas Charging Area */}
      <div style={styles.canvasContainer}>
        <canvas
          ref={canvasRef}
          width={320}
          height={88}
          onMouseMove={handleCanvasMouseMove}
          style={styles.canvas}
        />

        {/* Dynamic Overlay HUD */}
        <div style={styles.canvasHud}>
          <div style={styles.hudTopRow}>
            <div style={styles.hudMetric}>
              <span style={styles.hudMetricLabel}>Entropy Seed</span>
              <span style={styles.hudMetricValue}>{progress}%</span>
            </div>
            {isCharging && (
              <div style={styles.hudTelemetry}>
                <span>{stats.distance}px / {stats.required}px</span>
                <span>•</span>
                <span>{stats.speed} px/s</span>
              </div>
            )}
          </div>

          {!isCharging && !isEntropyCharged && (
            <div style={styles.hoverPrompt}>
              <MousePointer2 size={13} />
              <span>Click "Start Recording" below to begin</span>
            </div>
          )}

          {isCharging && (
            <div style={{ ...styles.hoverPrompt, color: '#38bdf8' }}>
              <Activity size={13} className="spin" />
              <span>Move mouse around to charge entropy...</span>
            </div>
          )}

          {isEntropyCharged && !isCharging && (
            <div style={styles.chargedOverlay}>
              <ShieldCheck size={18} color="#10b981" />
              <span>Kinetic entropy seed active</span>
            </div>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div style={styles.progressBar}>
        <div
          style={{
            ...styles.progressFill,
            width: `${progress}%`,
            background: isEntropyCharged
              ? 'linear-gradient(90deg, #10b981, #34d399)'
              : 'linear-gradient(90deg, #0078d4, #00c6ff)',
          }}
        />
      </div>

      {/* Action Controls */}
      <div style={styles.actionsRow}>
        {!isEntropyCharged && !isCharging && (
          <>
            <button onClick={handleStartCharging} style={styles.primaryBtn}>
              <Zap size={14} /> Start Recording Entropy
            </button>
            <button onClick={handleInstantCharge} title="Instant cryptographic random seed" style={styles.secondaryBtn}>
              <Zap size={14} color="#f59e0b" /> Instant
            </button>
          </>
        )}

        {isCharging && (
          <>
            <button onClick={handleInstantCharge} style={styles.quickFillBtn}>
              <Zap size={14} /> Complete Fast
            </button>
            <button onClick={() => setIsCharging(false)} style={styles.cancelBtn}>
              Cancel
            </button>
          </>
        )}

        {isEntropyCharged && (
          <>
            <button onClick={handleStartCharging} style={styles.rechargeBtn}>
              <RotateCcw size={14} /> Re-charge Entropy
            </button>
            <button onClick={handleReset} style={styles.resetBtn} title="Clear charged seed">
              Reset
            </button>
          </>
        )}
      </div>

      {justCompleted && (
        <div style={styles.toast}>
          <Sparkles size={13} color="#059669" />
          <span>Kinetic human entropy generated successfully!</span>
        </div>
      )}
    </section>
  );
};

const styles: Record<string, React.CSSProperties> = {
  card: {
    background: '#ffffff',
    borderRadius: 14,
    border: '1px solid #e5e7eb',
    padding: '14px 16px',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    transition: 'all 0.2s ease',
  },
  chargedCard: {
    borderColor: '#a7f3d0',
    background: 'linear-gradient(180deg, #ffffff 0%, #f0fdf4 100%)',
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 13,
    fontWeight: 700,
    color: '#111827',
    margin: 0,
  },
  subtitle: {
    fontSize: 10,
    color: '#6b7280',
    margin: 0,
  },
  chargedBadge: {
    fontSize: 10,
    fontWeight: 700,
    color: '#065f46',
    background: '#d1fae5',
    border: '1px solid #a7f3d0',
    padding: '3px 8px',
    borderRadius: 12,
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  chargingBadge: {
    fontSize: 10,
    fontWeight: 700,
    color: '#0078d4',
    background: '#eff6ff',
    border: '1px solid #bfdbfe',
    padding: '3px 8px',
    borderRadius: 12,
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  idleBadge: {
    fontSize: 10,
    fontWeight: 600,
    color: '#6b7280',
    background: '#f3f4f6',
    padding: '3px 8px',
    borderRadius: 12,
  },
  canvasContainer: {
    position: 'relative',
    width: '100%',
    height: 88,
    background: '#090d16',
    borderRadius: 10,
    overflow: 'hidden',
    border: '1px solid #1e293b',
    cursor: 'crosshair',
  },
  canvas: {
    width: '100%',
    height: '100%',
    display: 'block',
  },
  canvasHud: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    pointerEvents: 'none',
    padding: '8px 12px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
  },
  hudTopRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  hudMetric: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 6,
  },
  hudMetricLabel: {
    fontSize: 10,
    fontWeight: 600,
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  hudMetricValue: {
    fontSize: 15,
    fontWeight: 800,
    color: '#38bdf8',
    fontFamily: 'monospace',
  },
  hudTelemetry: {
    fontSize: 10,
    color: '#64748b',
    fontFamily: 'monospace',
    display: 'flex',
    gap: 5,
  },
  hoverPrompt: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: 600,
    paddingBottom: 6,
  },
  chargedOverlay: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    color: '#34d399',
    fontSize: 11,
    fontWeight: 700,
    paddingBottom: 6,
  },
  progressBar: {
    height: 6,
    background: '#f3f4f6',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    transition: 'width 0.15s ease-out',
  },
  actionsRow: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },
  primaryBtn: {
    flex: 1,
    height: 32,
    background: '#0078d4',
    color: '#ffffff',
    border: 'none',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    transition: 'all 0.15s ease',
  },
  secondaryBtn: {
    height: 32,
    padding: '0 12px',
    background: '#f8fafc',
    color: '#334155',
    border: '1px solid #cbd5e1',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  quickFillBtn: {
    flex: 1,
    height: 32,
    background: '#0284c7',
    color: '#ffffff',
    border: 'none',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  cancelBtn: {
    height: 32,
    padding: '0 12px',
    background: '#f3f4f6',
    color: '#6b7280',
    border: 'none',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
  },
  rechargeBtn: {
    flex: 1,
    height: 32,
    background: '#f0fdf4',
    color: '#065f46',
    border: '1px solid #a7f3d0',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 700,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  resetBtn: {
    height: 32,
    padding: '0 12px',
    background: '#fef2f2',
    color: '#dc2626',
    border: '1px solid #fecaca',
    borderRadius: 8,
    fontSize: 11,
    fontWeight: 600,
    cursor: 'pointer',
  },
  toast: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    background: '#ecfdf5',
    border: '1px solid #a7f3d0',
    borderRadius: 8,
    padding: '6px 10px',
    fontSize: 11,
    fontWeight: 700,
    color: '#065f46',
  },
};
