import { useState, useEffect, useCallback } from 'react';
import { Play, RefreshCw, Key, Database, MousePointer2, Download, Upload, AlertTriangle, StopCircle, Scan, Eye, EyeOff, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import type { AutomationConfig, FormRecipe, LogEntry } from '../common/store';

const TYPE_BADGES: Record<string, { label: string; color: string }> = {
  text: { label: 'Text', color: '#0078d4' },
  textarea: { label: 'Long Text', color: '#5c2d91' },
  radio: { label: 'Radio', color: '#e3008c' },
  checkbox: { label: 'Checkbox', color: '#008272' },
  dropdown: { label: 'Dropdown', color: '#ca5010' },
  rating: { label: 'Rating', color: '#ffb900' },
  ranking: { label: 'Ranking', color: '#498205' },
  date: { label: 'Date', color: '#0063b1' },
  file: { label: 'File', color: '#d13438' },
};

export default function App() {
  const [config, setConfig] = useState<AutomationConfig | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [isCharging, setIsCharging] = useState(false);
  const [isApiKeySet, setIsApiKeySet] = useState(false);
  const [countdown, setCountdown] = useState(5);
  const [showRecipe, setShowRecipe] = useState(false);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [scanning, setScanning] = useState(false);

  const isEntropyCharged = config?.isEntropyCharged || false;
  const isRunning = config?.status === 'filling' || config?.status === 'submitting' || config?.status === 'waiting';

  // Poll config while running
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      chrome.runtime.sendMessage({ type: 'GET_CONFIG' }, (r: any) => {
        if (r && !r.error) setConfig(r);
      });
    }, 2000);
    return () => clearInterval(interval);
  }, [isRunning]);

  useEffect(() => {
    let retries = 0;
    const fetch = () => {
      chrome.runtime.sendMessage({ type: 'GET_CONFIG' }, (r: any) => {
        if (chrome.runtime.lastError) {
          if (++retries > 3) { setConfig({ submissionsRequired: 1, currentSubmission: 0, successCount: 0, failureCount: 0, status: 'idle', recipe: null, logs: [], useAI: true }); return; }
          setTimeout(fetch, 1000); return;
        }
        if (r && !r.error) { setConfig(r); setConnError(null); }
      });
    };
    fetch();
    chrome.runtime.sendMessage({ type: 'CHECK_KEY' }, (r: any) => { if (r?.isSet) setIsApiKeySet(true); });
  }, []);

  const safeSend = useCallback(async (tabId: number, msg: any): Promise<any> => {
    return new Promise(resolve => {
      chrome.tabs.sendMessage(tabId, msg, r => {
        if (chrome.runtime.lastError) { setConnError('Cannot reach page. Refresh the Microsoft Forms tab.'); resolve(null); }
        else { setConnError(null); resolve(r); }
      });
    });
  }, []);

  const save = (c: Partial<AutomationConfig>) => {
    chrome.runtime.sendMessage({ type: 'SAVE_CONFIG', config: c }, () => setConfig(p => p ? { ...p, ...c } : null));
  };

  const handleSaveKey = () => { if (!apiKey.trim()) return; chrome.runtime.sendMessage({ type: 'SET_API_KEY', key: apiKey }, () => { setIsApiKeySet(true); setApiKey(''); }); };

  const handleScanForm = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]?.id) return;
    setScanning(true);
    const resp = await safeSend(tabs[0].id, { type: 'SCAN_FORM' });
    setScanning(false);
    if (resp?.recipe) { save({ recipe: resp.recipe, status: 'idle' }); }
  };

  const handleStartRecording = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) { const r = await safeSend(tabs[0].id, { type: 'START_RECORDING' }); if (r) save({ status: 'recording' }); }
  };

  const handleStopRecording = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) { const r = await safeSend(tabs[0].id, { type: 'STOP_RECORDING' }); if (r?.recipe) save({ status: 'idle', recipe: r.recipe }); else save({ status: 'idle' }); }
  };

  const handleStartEntropy = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]?.id) return;
    const r = await safeSend(tabs[0].id, { type: 'START_ENTROPY' });
    if (!r) return;
    setIsCharging(true); setCountdown(5);
    const iv = setInterval(() => {
      setCountdown(p => { if (p <= 1) { clearInterval(iv); finish(); return 0; } return p - 1; });
    }, 1000);
    const finish = async () => { if (tabs[0].id) await safeSend(tabs[0].id, { type: 'STOP_ENTROPY' }); setIsCharging(false); save({ isEntropyCharged: true }); };
  };

  const handleRun = async () => {
    if (!isEntropyCharged || !config?.recipe) return;
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      save({ status: 'filling', currentSubmission: 0, successCount: 0, failureCount: 0, logs: [] });
      await safeSend(tabs[0].id, { type: 'RUN_AUTOMATION', recipe: config.recipe, totalSubmissions: config.submissionsRequired });
    }
  };

  const handleStop = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) await safeSend(tabs[0].id, { type: 'STOP_AUTOMATION' });
    save({ status: 'paused' });
  };

  const toggleField = (idx: number, key: 'enabled' | 'useAI') => {
    if (!config?.recipe) return;
    const fields = [...config.recipe.fields];
    fields[idx] = { ...fields[idx], [key]: !fields[idx][key] };
    save({ recipe: { ...config.recipe, fields } });
  };

  const setOverride = (idx: number, value: string) => {
    if (!config?.recipe) return;
    const fields = [...config.recipe.fields];
    fields[idx] = { ...fields[idx], manualOverride: value };
    save({ recipe: { ...config.recipe, fields } });
  };

  const handleExport = () => { if (config?.recipe) { navigator.clipboard.writeText(JSON.stringify(config.recipe, null, 2)); alert('Recipe copied!'); } };
  const handleImport = () => { try { const r: FormRecipe = JSON.parse(importText); if (r?.fields) { save({ recipe: r, status: 'idle' }); setShowImport(false); setImportText(''); } } catch { alert('Invalid JSON'); } };

  if (!config) return <div style={styles.loading}><RefreshCw size={28} className="spin" /><div>Initializing...</div></div>;

  const logs = config.logs || [];
  const uniqueQuestions = config.recipe ? [...new Map(config.recipe.fields.map(f => [f.title, f])).values()] : [];

  return (
    <div style={styles.root}>
      <header style={styles.header}>
        <Database size={24} color="#0078d4" />
        <h1 style={styles.h1}>Forms Automation</h1>
        <span style={styles.version}>v1.0</span>
      </header>

      {connError && <div style={styles.error}><AlertTriangle size={16} /><span>{connError}</span></div>}

      {/* Progress Banner */}
      {isRunning && (
        <div style={styles.progressBanner}>
          <div style={styles.progressHeader}>
            <span>Submission {config.currentSubmission}/{config.submissionsRequired}</span>
            <button onClick={handleStop} style={styles.stopBtn}><StopCircle size={16} /> Stop</button>
          </div>
          <div style={styles.progressBar}><div style={{ ...styles.progressFill, width: `${(config.currentSubmission / config.submissionsRequired) * 100}%` }} /></div>
          <div style={styles.progressStats}>
            <span style={{ color: '#107c41' }}>✓ {config.successCount || 0}</span>
            <span style={{ color: '#d13438' }}>✗ {config.failureCount || 0}</span>
            <span style={{ color: '#666', textTransform: 'capitalize' }}>{config.status}</span>
          </div>
        </div>
      )}

      {config.status === 'done' && (
        <div style={styles.doneBanner}>
          ✅ Complete: {config.successCount} succeeded, {config.failureCount} failed
          <button onClick={() => save({ status: 'idle', currentSubmission: 0, successCount: 0, failureCount: 0 })} style={styles.linkBtn}>Reset</button>
        </div>
      )}

      {/* API Key */}
      <section style={styles.card}>
        <div style={styles.cardHeader}><h3 style={styles.cardTitle}><Key size={16} /> API Key</h3>{isApiKeySet && <span style={styles.greenBadge}>✓ Set</span>}</div>
        <div style={styles.row}>
          <input type="password" placeholder="Gemini API Key..." value={apiKey} onChange={e => setApiKey(e.target.value)} style={styles.input} />
          <button onClick={handleSaveKey} style={styles.primaryBtn}>Save</button>
        </div>
      </section>

      {/* Entropy */}
      <section style={{ ...styles.card, ...(isEntropyCharged ? styles.chargedCard : {}) }}>
        <h3 style={styles.cardTitle}><MousePointer2 size={16} /> Entropy</h3>
        {isCharging ? (
          <div style={styles.entropyZone}><div style={styles.countdownNum}>{countdown}s</div><div style={styles.small}>Move your mouse around!</div></div>
        ) : (
          <button onClick={handleStartEntropy} disabled={isEntropyCharged} style={{ ...styles.fullBtn, background: isEntropyCharged ? '#107c41' : '#ffb900', color: isEntropyCharged ? '#fff' : '#323130' }}>
            {isEntropyCharged ? '✓ Charged' : 'Charge Entropy'}
          </button>
        )}
      </section>

      {/* Form Scanning */}
      <section style={styles.card}>
        <div style={styles.cardHeader}>
          <h3 style={styles.cardTitle}><Scan size={16} /> Form Analysis</h3>
          <div style={styles.row}>
            <button onClick={() => setShowImport(!showImport)} style={styles.iconBtn}><Upload size={16} /></button>
            {config.recipe && <button onClick={handleExport} style={styles.iconBtn}><Download size={16} /></button>}
          </div>
        </div>

        {showImport && (
          <div style={{ marginBottom: 12 }}>
            <textarea placeholder="Paste recipe JSON..." value={importText} onChange={e => setImportText(e.target.value)} style={styles.textarea} />
            <button onClick={handleImport} style={{ ...styles.fullBtn, background: '#0078d4', color: '#fff' }}>Import</button>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <button onClick={handleScanForm} disabled={scanning || isRunning} style={{ ...styles.fullBtn, background: '#0078d4', color: '#fff', flex: 2 }}>
            {scanning ? <><RefreshCw size={14} className="spin" /> Scanning...</> : <><Scan size={14} /> Auto Scan</>}
          </button>
          {config.status === 'recording' ? (
            <button onClick={handleStopRecording} style={{ ...styles.fullBtn, background: '#d13438', color: '#fff', flex: 1 }}>Stop Record</button>
          ) : (
            <button onClick={handleStartRecording} disabled={isRunning} style={{ ...styles.fullBtn, flex: 1 }}>Record</button>
          )}
        </div>

        {config.recipe && <div style={styles.fieldSummary}>
          <span style={{ color: '#107c41' }}>✓ {uniqueQuestions.length} questions mapped</span>
          <button onClick={() => setShowRecipe(!showRecipe)} style={styles.linkBtn}>{showRecipe ? <><ChevronUp size={14}/> Hide</> : <><ChevronDown size={14}/> View</>}</button>
        </div>}

        {/* Question Listing */}
        {showRecipe && config.recipe && (
          <div style={styles.questionList}>
            {uniqueQuestions.map((f, i) => {
              const badge = TYPE_BADGES[f.type] || { label: f.type, color: '#666' };
              const realIdx = config.recipe!.fields.indexOf(f);
              return (
                <div key={i} style={styles.questionItem}>
                  <div style={styles.questionHeader}>
                    <span style={{ ...styles.typeBadge, background: badge.color }}>{badge.label}</span>
                    <span style={styles.questionTitle}>{f.title}</span>
                    {f.required && <span style={styles.requiredStar}>*</span>}
                  </div>
                  {f.options && f.options.length > 0 && <div style={styles.optionsList}>Options: {[...new Set(f.options)].join(', ')}</div>}
                  <div style={styles.questionControls}>
                    <button onClick={() => toggleField(realIdx, 'enabled')} style={{ ...styles.toggleBtn, opacity: f.enabled ? 1 : 0.4 }}>
                      {f.enabled ? <Eye size={13}/> : <EyeOff size={13}/>} {f.enabled ? 'On' : 'Off'}
                    </button>
                    {(f.type === 'text' || f.type === 'textarea') && (
                      <button onClick={() => toggleField(realIdx, 'useAI')} style={{ ...styles.toggleBtn, color: f.useAI ? '#5c2d91' : '#999' }}>
                        <Sparkles size={13}/> AI {f.useAI ? 'On' : 'Off'}
                      </button>
                    )}
                  </div>
                  {f.enabled && (f.type === 'text' || f.type === 'textarea') && (
                    <input placeholder="Manual override (leave blank for auto)" value={f.manualOverride || ''} onChange={e => setOverride(realIdx, e.target.value)}
                      style={{ ...styles.input, fontSize: 11, marginTop: 4 }} />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Run Control */}
      <section style={styles.card}>
        <div style={{ ...styles.row, marginBottom: 12 }}>
          <label style={styles.small}>Submissions:</label>
          <input type="number" min={1} max={1000} value={config.submissionsRequired} onChange={e => save({ submissionsRequired: parseInt(e.target.value) || 1 })} style={{ ...styles.input, width: 70 }} />
        </div>
        <button onClick={handleRun} disabled={!config.recipe || isRunning || !isEntropyCharged} style={{ ...styles.fullBtn, background: (!config.recipe || isRunning || !isEntropyCharged) ? '#e1e1e1' : '#107c41', color: '#fff', fontSize: 16, padding: '14px' }}>
          <Play size={18} fill="currentColor" style={{ marginRight: 6 }} /> {isRunning ? 'Running...' : 'Start Automation'}
        </button>
      </section>

      {/* Logs */}
      {logs.length > 0 && (
        <section style={styles.card}>
          <div style={styles.cardHeader}>
            <h3 style={styles.cardTitle}>Logs ({logs.length})</h3>
            <button onClick={() => setShowLogs(!showLogs)} style={styles.linkBtn}>{showLogs ? 'Hide' : 'Show'}</button>
          </div>
          {showLogs && <div style={styles.logPanel}>
            {logs.slice(-50).reverse().map((l: LogEntry, i: number) => (
              <div key={i} style={{ ...styles.logEntry, color: l.level === 'error' ? '#d13438' : l.level === 'success' ? '#107c41' : l.level === 'warn' ? '#ca5010' : '#666' }}>
                <span style={styles.logTime}>{new Date(l.timestamp).toLocaleTimeString()}</span> {l.message}
              </div>
            ))}
          </div>}
        </section>
      )}
    </div>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  root: { padding: 16, display: 'flex', flexDirection: 'column', gap: 14, minWidth: 370, fontFamily: "'Segoe UI', system-ui, sans-serif", fontSize: 13, background: '#f8f9fa' },
  loading: { padding: 40, textAlign: 'center', color: '#666', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 },
  header: { display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 10, borderBottom: '2px solid #0078d4' },
  h1: { margin: 0, fontSize: 18, fontWeight: 700, color: '#1a1a1a' },
  version: { fontSize: 10, color: '#999', marginLeft: 'auto' },
  error: { background: '#fef2f2', border: '1px solid #fee2e2', color: '#b91c1c', padding: 10, borderRadius: 8, fontSize: 11, display: 'flex', gap: 6, alignItems: 'center' },
  card: { background: '#fff', padding: 14, borderRadius: 10, boxShadow: '0 2px 8px rgba(0,0,0,0.06)', border: '1px solid #eee' },
  chargedCard: { border: '2px solid #38a169', background: '#f0fff4' },
  cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  cardTitle: { margin: 0, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 },
  row: { display: 'flex', gap: 8, alignItems: 'center' },
  input: { flex: 1, padding: '8px 10px', border: '1px solid #ddd', borderRadius: 6, fontSize: 13, outline: 'none' },
  textarea: { width: '100%', height: 50, padding: 8, borderRadius: 6, border: '1px solid #ddd', fontSize: 12, resize: 'vertical' as const, boxSizing: 'border-box' as const },
  primaryBtn: { background: '#0078d4', color: '#fff', border: 'none', borderRadius: 6, padding: '8px 16px', fontWeight: 600, cursor: 'pointer' },
  fullBtn: { width: '100%', background: '#f3f2f1', border: '1px solid #e1e1e1', borderRadius: 6, padding: 10, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 },
  iconBtn: { background: 'none', border: 'none', color: '#0078d4', cursor: 'pointer', padding: 4 },
  linkBtn: { background: 'none', border: 'none', color: '#0078d4', cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', gap: 2 },
  stopBtn: { background: '#d13438', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 10px', fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 },
  greenBadge: { color: '#107c41', fontSize: 11, fontWeight: 700 },
  entropyZone: { background: '#f0f4ff', border: '2px dashed #0078d4', borderRadius: 8, padding: 16, textAlign: 'center' },
  countdownNum: { fontSize: 28, fontWeight: 700, color: '#0078d4' },
  small: { fontSize: 11, color: '#666' },
  fieldSummary: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  questionList: { maxHeight: 300, overflowY: 'auto', marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 },
  questionItem: { background: '#f8f9fa', border: '1px solid #eee', borderRadius: 6, padding: 8 },
  questionHeader: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 },
  typeBadge: { color: '#fff', fontSize: 9, padding: '2px 6px', borderRadius: 3, fontWeight: 700, textTransform: 'uppercase' as const },
  questionTitle: { fontSize: 12, fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const },
  requiredStar: { color: '#d13438', fontWeight: 700 },
  optionsList: { fontSize: 10, color: '#666', marginBottom: 4 },
  questionControls: { display: 'flex', gap: 8 },
  toggleBtn: { background: 'none', border: '1px solid #ddd', borderRadius: 4, padding: '2px 8px', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 3 },
  progressBanner: { background: '#fff', padding: 12, borderRadius: 10, border: '2px solid #0078d4' },
  progressHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, fontWeight: 600 },
  progressBar: { height: 6, background: '#e1e1e1', borderRadius: 3, overflow: 'hidden', marginBottom: 6 },
  progressFill: { height: '100%', background: 'linear-gradient(90deg, #0078d4, #107c41)', borderRadius: 3, transition: 'width 0.5s ease' },
  progressStats: { display: 'flex', gap: 12, fontSize: 12 },
  doneBanner: { background: '#f0fff4', border: '2px solid #38a169', padding: 12, borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 600 },
  logPanel: { maxHeight: 150, overflowY: 'auto', background: '#1e1e1e', borderRadius: 6, padding: 8, fontFamily: 'Consolas, monospace' },
  logEntry: { fontSize: 10, marginBottom: 2, lineHeight: 1.4 },
  logTime: { color: '#555', marginRight: 6 },
};
