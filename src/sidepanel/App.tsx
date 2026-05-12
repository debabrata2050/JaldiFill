import { useState, useEffect, useCallback } from 'react';
import { 
  Play, RefreshCw, Key, Database, MousePointer2, Upload, Download,
  AlertTriangle, StopCircle, Scan, Eye, EyeOff, Sparkles, 
  Trash2, Zap, Layout, CheckCircle2, Bot, Pencil, X
} from 'lucide-react';
import type { AutomationConfig, LogEntry, FormField } from '../common/store';
import { defaultConfig } from '../common/store';

// ─── Constants ───────────────────────────────────────────────────────

const TYPE_BADGES: Record<string, { label: string; color: string }> = {
  text: { label: 'TEXT', color: '#0078d4' },
  textarea: { label: 'TEXTAREA', color: '#5c2d91' },
  radio: { label: 'RADIO', color: '#e3008c' },
  checkbox: { label: 'CHECKBOX', color: '#008272' },
  dropdown: { label: 'DROPDOWN', color: '#ca5010' },
  likert: { label: 'LIKERT', color: '#004e8c' },
  rating: { label: 'RATING', color: '#ffb900' },
  ranking: { label: 'RANKING', color: '#498205' },
  date: { label: 'DATE', color: '#0063b1' },
  file: { label: 'FILE', color: '#d13438' },
};

const API_KEY_NAME = 'GEMINI_API_KEY';

export default function App() {
  const [config, setConfig] = useState<AutomationConfig | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [isCharging, setIsCharging] = useState(false);
  const [isApiKeySet, setIsApiKeySet] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [importText, setImportText] = useState('');
  const [keySaveStatus, setKeySaveStatus] = useState<'saved' | 'error' | null>(null);
  const [exportCopied, setExportCopied] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [isCheckingKey, setIsCheckingKey] = useState(false);
  const [validationText, setValidationText] = useState<string | null>(null);
  const [testingField, setTestingField] = useState<string | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);

  const isRunning = config?.status === 'filling' || config?.status === 'submitting' || config?.status === 'waiting';
  const isEntropyCharged = config?.isEntropyCharged || false;

  // ─── Effects ─────────────────────────────────────────────────────────

  useEffect(() => {
    const fetchInitial = async () => {
      try {
        const data = await chrome.storage.local.get(['config', API_KEY_NAME]);
        let currentConfig = data.config ? { ...defaultConfig, ...(data.config as any) } : defaultConfig;
        
        setConfig(currentConfig);
        
        if (data[API_KEY_NAME]) {
          const key = data[API_KEY_NAME] as string;
          setIsApiKeySet(true);
          setMaskedKey('***' + key.slice(-4));
        }
      } catch (err: any) {
        setConnError('Storage access error: ' + err.message);
      }
    };
    fetchInitial();

    const listener = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.config) {
        const newVal = changes.config.newValue as AutomationConfig;
        setConfig((prev) => ({ ...defaultConfig, ...(prev || {}), ...newVal }));
      }
      if (changes[API_KEY_NAME]) {
        const newVal = changes[API_KEY_NAME].newValue as string;
        setIsApiKeySet(!!newVal);
        setMaskedKey(newVal ? '***' + newVal.slice(-4) : null);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);

  // Poll for progress updates when running
  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(async () => {
      try {
        const data = await chrome.storage.local.get('config');
        if (data?.config) {
          const stored = data.config as AutomationConfig;
          setConfig((prev) => ({ ...defaultConfig, ...(prev || {}), ...stored }));
        }
      } catch {}
    }, 1500);
    return () => clearInterval(interval);
  }, [isRunning]);

  // ─── Handlers ────────────────────────────────────────────────────────

  const save = useCallback((updates: Partial<AutomationConfig>) => {
    setConfig(prev => {
      if (!prev) return prev;
      const next = { ...prev, ...updates };
      chrome.storage.local.set({ config: next });
      return next;
    });
  }, []);

  const safeSend = async (tabId: number, message: any) => {
    try {
      return await chrome.tabs.sendMessage(tabId, message);
    } catch (err: any) {
      console.warn('[Sidepanel] Tab comm error:', err.message);
      return null;
    }
  };

  const handleScanForm = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]?.id) return;
    setScanning(true);
    const res = await safeSend(tabs[0].id, { type: 'SCAN_FORM', recipe: config?.recipe });
    if (res?.success) save({ recipe: res.recipe, status: 'idle' });
    setScanning(false);
  };

  const handleStartRecording = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      await safeSend(tabs[0].id, { type: 'START_RECORDING' });
      save({ status: 'recording' });
    }
  };

  const handleStopRecording = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      const res = await safeSend(tabs[0].id, { type: 'STOP_RECORDING' });
      if (res?.success) save({ recipe: res.recipe, status: 'idle' });
      else save({ status: 'idle' });
    }
  };

  const handleStartEntropy = async () => {
    setIsCharging(true);
    setCountdown(0);

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tabs[0]?.id;
    if (tabId) {
      await safeSend(tabId, { type: 'START_ENTROPY' });
    }

    // Poll remote entropy progress (movement-based, not timer-based)
    const interval = setInterval(async () => {
      let remoteProgress = 0;
      if (tabId) {
        const res = await safeSend(tabId, { type: 'GET_ENTROPY_PROGRESS' });
        remoteProgress = res?.progress || 0;
      }

      setCountdown(remoteProgress);
      
      if (remoteProgress >= 100) {
        clearInterval(interval);
        if (tabId) await safeSend(tabId, { type: 'STOP_ENTROPY' });
        setIsCharging(false);
        save({ isEntropyCharged: true });
      }
    }, 150);
  };

  const handleRun = async () => {
    if (!config?.recipe) return;
    const canSkipEntropy = config.disableEntropy || isEntropyCharged;
    if (!canSkipEntropy) return;
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      save({ status: 'filling', currentSubmission: 0, successCount: 0, failureCount: 0, logs: [] });
      await safeSend(tabs[0].id, { 
        type: 'RUN_AUTOMATION', 
        recipe: config.recipe, 
        totalSubmissions: config.submissionsRequired,
        minDelay: config.disableEntropy ? 50 : (config.minDelayMs || 400),
        maxDelay: config.disableEntropy ? 150 : (config.maxDelayMs || 1200),
        disableEntropy: config.disableEntropy || false,
      });
    }
  };

  const handleStop = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      await safeSend(tabs[0].id, { type: 'STOP_AUTOMATION' });
      save({ status: 'idle' });
    }
  };

  const runValidationFlow = async () => {
    setIsCheckingKey(true);
    setValidationText(null);
    chrome.runtime.sendMessage({ type: 'VALIDATE_API_KEY' }, async (res) => {
      setIsCheckingKey(false);
      if (!res) {
        // RESCUE MODE: Try direct fetch if background fails (port closed issue)
        console.warn('[Rescue] Background didn\'t respond. Trying direct fetch...');
        try {
          const data = await chrome.storage.local.get('GEMINI_API_KEY');
          const key = data.GEMINI_API_KEY;
          if (!key) throw new Error('No key found in storage');
          
          const model = config?.modelName || 'gemini-flash-latest';
          const prompt = config?.testPrompt || 'Just say Cheese';
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`;
          
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
          });
          
          if (!resp.ok) {
            const errBody = await resp.text();
            setValidationText(`❌ Direct API Error ${resp.status}: ${errBody.substring(0, 100)}`);
          } else {
            setValidationText('✅ Success (via direct fetch fallback)');
          }
        } catch (rescueErr: any) {
          setValidationText('❌ Background service unreachable & direct fetch failed: ' + rescueErr.message);
        }
        return;
      }
      if (res.success) setValidationText('✅ ' + res.text);
      else setValidationText('❌ ' + (res.error || 'Validation failed'));
    });
  };

  const handleSaveKey = async () => {
    if (!apiKey.trim()) return;
    await chrome.storage.local.set({ [API_KEY_NAME]: apiKey.trim() });
    setApiKey('');
    setKeySaveStatus('saved');
    setTimeout(() => setKeySaveStatus(null), 3000);
    // Auto-validate after saving
    runValidationFlow();
  };

  const handleDeleteKey = async () => {
    if (confirm('Delete saved API key? This will also clean up storage.')) {
      await chrome.storage.local.remove(API_KEY_NAME);
      // Also trigger a silent cleanup of other possible key names
      chrome.runtime.sendMessage({ type: 'CLEANUP_STORAGE' });
    }
  };

  const handleValidateKey = async () => {
    runValidationFlow();
  };


  const handleExportRecipe = async () => {
    if (!config?.recipe) return;
    const json = JSON.stringify(config.recipe, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setExportCopied(true);
      setTimeout(() => setExportCopied(false), 2000);
    } catch {
      // Fallback: open in new data URL
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      window.open(url);
    }
  };

  const toggleField = (index: number, prop: keyof FormField) => {
    if (!config?.recipe) return;
    const fields = [...config.recipe.fields];
    fields[index] = { ...fields[index], [prop]: !fields[index][prop] };
    save({ recipe: { ...config.recipe, fields } });
  };

  const handleRemoveField = (title: string) => {
    if (!config?.recipe) return;
    const fields = config.recipe.fields.filter(f => f.title !== title);
    save({ recipe: { ...config.recipe, fields } });
  };

  const handleTestField = async (title: string) => {
    if (!config?.recipe) return;
    const relatedFields = config.recipe.fields.filter(f => f.title === title);
    if (relatedFields.length === 0) return;
    const field = relatedFields[Math.floor(Math.random() * relatedFields.length)];
    setTestingField(title);
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      await safeSend(tabs[0].id, { type: 'TEST_QUESTION', field, disableEntropy: config.disableEntropy });
    }
    setTestingField(null);
  };

  const updateUIState = (updates: any) => {
    save({ uiState: { ...(config?.uiState || {}), ...updates } });
  };

  if (!config) return <div style={styles.loading}><RefreshCw size={28} className="spin" /><div>Initializing...</div></div>;

  const logs = config.logs || [];
  const uniqueQuestions = config.recipe 
    ? Array.from(new Set(config.recipe.fields.map(f => f.title)))
        .map(title => config.recipe!.fields.find(f => f.title === title)!)
        .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }))
    : [];
  
  const activeTab = config.uiState?.activeTab || 'main';
  const showRecipe = config.uiState?.showRecipe || false;
  const showImport = config.uiState?.showImport || false;
  const showLogs = config.uiState?.showLogs || false;

  return (
    <div style={styles.root}>
      <header style={styles.header}>
        <div style={styles.logoCircle}><Bot size={20} color="#fff" /></div>
        <h1 style={styles.h1}>FormPulse AI</h1>
        <span style={styles.version}>v1.0</span>
      </header>

      {connError && <div style={styles.error}><AlertTriangle size={16} /><span>{connError}</span></div>}

      {/* Progress View */}
      {isRunning && (
        <div style={styles.progressBanner}>
          <div style={styles.progressHeader}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Zap size={14} fill="#0078d4" color="#0078d4" />
              Submission {config.currentSubmission}/{config.submissionsRequired}
            </span>
            <button onClick={handleStop} style={styles.stopBtn}><StopCircle size={14} /> Stop</button>
          </div>
          <div style={styles.progressBar}><div style={{ ...styles.progressFill, width: `${(config.currentSubmission / (config.submissionsRequired || 1)) * 100}%` }} /></div>
          <div style={styles.progressStats}>
            <div style={styles.statItem}><CheckCircle2 size={12} color="#10b981" /> <span>{config.successCount || 0}</span></div>
            <div style={styles.statItem}><AlertTriangle size={12} color="#ef4444" /> <span>{config.failureCount || 0}</span></div>
            <div style={{ ...styles.statItem, marginLeft: 'auto' }}>
              <div className="spin" style={{ width: 8, height: 8, border: '2px solid #0078d4', borderTopColor: 'transparent', borderRadius: '50%' }} />
              <span style={{ textTransform: 'capitalize', fontSize: 11, fontWeight: 700, color: '#0078d4' }}>{config.status}</span>
            </div>
          </div>
        </div>
      )}

      {config.status === 'done' && (
        <div style={styles.doneBanner}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <CheckCircle2 size={18} color="#10b981" />
            <span>Success: {config.successCount} / {config.submissionsRequired}</span>
          </div>
          <button onClick={() => save({ status: 'idle', currentSubmission: 0, successCount: 0, failureCount: 0 })} style={styles.resetBtn}>Reset</button>
        </div>
      )}

      {/* Tabs */}
      <div style={styles.tabs}>
        <button onClick={() => updateUIState({ activeTab: 'main' })} style={{ ...styles.tabBtn, ...(activeTab === 'main' ? styles.tabBtnActive : {}) }}>Main</button>
        <button onClick={() => updateUIState({ activeTab: 'settings' })} style={{ ...styles.tabBtn, ...(activeTab === 'settings' ? styles.tabBtnActive : {}) }}>Settings</button>
      </div>

      {activeTab === 'settings' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* API Config */}
          <section style={styles.card}>
            <div style={styles.cardHeader}>
              <h3 style={styles.cardTitle}><Key size={16} /> API Configuration</h3>
              {isApiKeySet ? <span style={styles.greenBadge}>✓ Ready</span> : <span style={styles.errorBadge}>✗ Missing</span>}
            </div>
            {isApiKeySet && maskedKey && (
              <div style={styles.maskedRow}>
                <span style={{ fontSize: 12, fontWeight: 600, flex: 1, fontFamily: 'monospace' }}>{maskedKey}</span>
                <button onClick={handleDeleteKey} style={styles.deleteBtn}><Trash2 size={12}/> Delete</button>
              </div>
            )}
            <div style={{ ...styles.row, marginBottom: 8 }}>
              <input type="password" placeholder="Paste Gemini API Key..." value={apiKey} onChange={e => setApiKey(e.target.value)} style={styles.input} />
              <button onClick={handleSaveKey} style={styles.primaryBtn}>Save</button>
            </div>
            {keySaveStatus === 'saved' && <div style={{ fontSize: 11, color: '#10b981', fontWeight: 700, marginBottom: 8 }}>✓ Key saved — validating...</div>}
            <div style={{ marginBottom: 12 }}>
              <label style={styles.label}>Test Prompt</label>
              <input type="text" value={config.testPrompt || ''} onChange={e => save({ testPrompt: e.target.value })} style={styles.input} />
            </div>
            <button onClick={handleValidateKey} disabled={!isApiKeySet || isCheckingKey} style={styles.fullBtn}>
              {isCheckingKey ? <><RefreshCw size={14} className="spin" /> Checking...</> : <><Sparkles size={14} /> Test API Key</>}
            </button>
            {validationText && <div style={styles.validationResult}>{validationText}</div>}
          </section>

          {/* Automation Settings */}
          <section style={styles.card}>
            <div style={styles.cardHeader}><h3 style={styles.cardTitle}><Layout size={16} /> Automation Settings</h3></div>
            <div style={{ ...styles.row, marginBottom: 12 }}>
              <label style={{ ...styles.label, width: 90, marginBottom: 0 }}>Model:</label>
              <input type="text" value={config.modelName || 'gemini-flash-latest'} onChange={e => save({ modelName: e.target.value })} style={styles.input} />
            </div>
            <div style={{ ...styles.row, marginBottom: 12 }}>
              <label style={{ ...styles.label, flex: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 0 }}>
                <input type="checkbox" checked={config.disableEntropy || false} onChange={e => save({ disableEntropy: e.target.checked, ...(e.target.checked ? { isEntropyCharged: true } : {}) })} />
                <strong>Fast Forward Mode</strong>
              </label>
            </div>
          </section>

          {/* Entropy */}
          {!config.disableEntropy && (
            <section style={{ ...styles.card, ...(isEntropyCharged ? styles.chargedCard : {}), padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: 16 }}>
                <h3 style={styles.cardTitle}><MousePointer2 size={16} /> Human Entropy</h3>
                <p style={styles.small}>Move your mouse on the form page to seed randomization.</p>
                {isCharging ? (
                  <div style={styles.entropyLargeZone}>
                    <div style={styles.entropyVisualizer}><div style={styles.countdownNumLarge}>{countdown}%</div></div>
                    <div style={styles.progressBarLarge}><div style={{ ...styles.progressFillLarge, width: `${countdown}%` }} /></div>
                  </div>
                ) : (
                  <button onClick={handleStartEntropy} style={{ ...styles.fullBtn, marginTop: 12, background: isEntropyCharged ? '#10b981' : '#0078d4', color: '#fff' }}>
                    {isEntropyCharged ? <><Database size={16} /> Entropy Charged</> : 'Charge Entropy'}
                  </button>
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Welcome/Scan View */}
          {!config.recipe ? (
            <section style={styles.welcomeCard}>
              <div style={styles.welcomeIcon}><Pencil size={32} color="#fff" /></div>
              <h2 style={styles.welcomeTitle}>AI Form Filler</h2>
              <p style={styles.welcomeSub}>Scan and fill Microsoft Forms automatically with AI.</p>
              <button onClick={handleScanForm} disabled={scanning} style={styles.bigFillBtn}>
                {scanning ? <RefreshCw size={20} className="spin" /> : <Scan size={20} />}
                <span>{scanning ? 'Analyzing Form...' : 'Analyze Form'}</span>
              </button>
              {connError && <div style={{ color: '#ef4444', fontSize: 11, marginTop: 8 }}>{connError}</div>}
              <div style={{ marginTop: 12, width: '100%' }}>
                <button onClick={() => updateUIState({ showImport: !showImport })} style={{ ...styles.fullBtn, background: 'transparent', border: '1px solid rgba(0,120,212,0.3)', color: '#0078d4', fontSize: 13 }}>
                  <Upload size={14} /> Import Existing Recipe JSON
                </button>
                {showImport && (
                  <div style={{ marginTop: 8 }}>
                    <textarea placeholder="Paste recipe JSON..." value={importText} onChange={e => setImportText(e.target.value)} style={styles.textarea} />
                    <button onClick={() => { try { const r = JSON.parse(importText); if (r.fields) { save({ recipe: r }); setImportText(''); updateUIState({ showImport: false }); } else { alert('JSON must have a "fields" array'); } } catch { alert('Invalid JSON'); } }} style={styles.primaryBtn}>Import</button>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section style={styles.card}>
              <div style={styles.cardHeader}>
                <h3 style={styles.cardTitle}><Scan size={16} /> Form Analysis</h3>
                <div style={styles.row}>
                  <button onClick={handleExportRecipe} style={{ ...styles.iconBtn, color: exportCopied ? '#10b981' : '#6b7280' }} title={exportCopied ? 'Copied!' : 'Export Recipe'}>{exportCopied ? <CheckCircle2 size={16} /> : <Download size={16} />}</button>
                  <button onClick={() => updateUIState({ showImport: !showImport })} style={styles.iconBtn}><Upload size={16} /></button>
                  <button onClick={() => save({ recipe: undefined })} style={{ ...styles.iconBtn, color: '#ef4444' }}><Trash2 size={16} /></button>
                </div>
              </div>

              {showImport && (
                <div style={{ marginBottom: 12 }}>
                  <textarea placeholder="Paste recipe JSON..." value={importText} onChange={e => setImportText(e.target.value)} style={styles.textarea} />
                  <button onClick={() => { try { const r = JSON.parse(importText); if (r.fields) { save({ recipe: r }); setImportText(''); updateUIState({ showImport: false }); } } catch { alert('Invalid JSON'); } }} style={styles.primaryBtn}>Import</button>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button onClick={handleScanForm} disabled={scanning || isRunning} style={{ ...styles.primaryBtn, flex: 2 }}>Auto Scan</button>
                <button onClick={config.status === 'recording' ? handleStopRecording : handleStartRecording} disabled={isRunning} style={styles.fullBtn}>
                  {config.status === 'recording' ? 'Stop' : 'Record'}
                </button>
              </div>

              <div style={styles.fieldSummary}>
                <span style={{ color: '#10b981', fontWeight: 700 }}>✓ {uniqueQuestions.length} Questions</span>
                <button onClick={() => updateUIState({ showRecipe: !showRecipe })} style={styles.linkBtn}>{showRecipe ? 'Hide Details' : 'View Details'}</button>
              </div>

              {showRecipe && (
                <div style={styles.questionList}>
                  {uniqueQuestions.map((f, i) => {
                    const badge = TYPE_BADGES[f.type] || { label: f.type, color: '#6b7280' };
                    const realIdx = config.recipe!.fields.indexOf(f);
                    return (
                      <div key={i} style={styles.questionItem}>
                        <div style={styles.questionHeader}>
                          <span style={{ ...styles.typeBadge, background: badge.color }}>{badge.label}</span>
                          <span style={styles.questionTitle}>{f.title}</span>
                          {f.required && <span style={styles.requiredStar}>*</span>}
                        </div>
                        <div style={styles.questionControls}>
                          <button title="Toggle Field" onClick={() => toggleField(realIdx, 'enabled')} style={{ ...styles.toggleBtn, color: f.enabled ? '#0078d4' : '#ccc', borderColor: f.enabled ? '#0078d4' : '#eee' }}>{f.enabled ? <Eye size={13}/> : <EyeOff size={13}/>}</button>
                          {(f.type === 'text' || f.type === 'textarea') && (
                            <button title="AI Toggle" onClick={() => toggleField(realIdx, 'useAI')} style={{ ...styles.toggleBtn, color: f.useAI ? '#7c3aed' : '#ccc', borderColor: f.useAI ? '#7c3aed' : '#eee' }}><Sparkles size={13}/></button>
                          )}
                          <button title="Test" onClick={() => handleTestField(f.title)} disabled={testingField === f.title} style={styles.toggleBtn}>{testingField === f.title ? <RefreshCw size={13} className="spin"/> : <Play size={13}/>}</button>
                          <button title="Remove" onClick={() => handleRemoveField(f.title)} style={{ ...styles.toggleBtn, color: '#ef4444', marginLeft: 'auto' }}><X size={13}/></button>
                        </div>
                        {f.enabled && (f.type === 'text' || f.type === 'textarea') && (
                          <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                            <input placeholder="Manual override..." value={f.manualOverride || ''} onChange={e => {
                              const fields = [...config.recipe!.fields];
                              fields[realIdx] = { ...fields[realIdx], manualOverride: e.target.value };
                              save({ recipe: { ...config.recipe!, fields } });
                            }} style={{ ...styles.input, fontSize: 11, padding: '4px 8px' }} />
                            <input type="number" placeholder="Limit" title="Word limit" value={f.wordLimit || ''} onChange={e => {
                              const fields = [...config.recipe!.fields];
                              fields[realIdx] = { ...fields[realIdx], wordLimit: parseInt(e.target.value) || undefined };
                              save({ recipe: { ...config.recipe!, fields } });
                            }} style={{ ...styles.input, fontSize: 11, padding: '4px 8px', maxWidth: 50 }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Execution Runner */}
          {config.recipe && (
            <section style={styles.card}>
              <div style={{ ...styles.row, marginBottom: 16 }}>
                <label style={styles.label}>Submissions Count:</label>
                <input type="number" min={1} max={1000} value={config.submissionsRequired} onChange={e => save({ submissionsRequired: parseInt(e.target.value) || 1 })} style={{ ...styles.input, maxWidth: 80 }} />
              </div>
              <button onClick={handleRun} disabled={isRunning || (!config.disableEntropy && !isEntropyCharged)} style={styles.bigBtn}>
                <Play size={20} fill="currentColor" /> <span>{isRunning ? 'Running Automation...' : 'Start Automation'}</span>
              </button>
            </section>
          )}

          {/* Activity Logs */}
          {logs.length > 0 && (
            <section style={styles.card}>
              <div style={styles.cardHeader}>
                <h3 style={styles.cardTitle}>Activity Logs</h3>
                <button onClick={() => updateUIState({ showLogs: !showLogs })} style={styles.linkBtn}>{showLogs ? 'Hide' : 'Show'}</button>
              </div>
              {showLogs && <div style={styles.logPanel}>
                {logs.slice(-40).reverse().map((l: LogEntry, i: number) => (
                  <div key={i} style={{ ...styles.logEntry, color: l.level === 'error' ? '#ef4444' : l.level === 'success' ? '#10b981' : l.level === 'warn' ? '#f59e0b' : '#9ca3af' }}>
                    <span style={styles.logTime}>{new Date(l.timestamp).toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit' })}</span> {l.message}
                  </div>
                ))}
              </div>}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  root: { padding: 20, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 380, boxSizing: 'border-box' },
  loading: { padding: 60, textAlign: 'center', color: '#6b7280', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 },
  header: { display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 4 },
  logoCircle: { width: 36, height: 36, borderRadius: '10px', background: '#0078d4', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 6px -1px rgba(0, 120, 212, 0.3)' },
  h1: { margin: 0, fontSize: 18, fontWeight: 800, color: '#111827', letterSpacing: '-0.025em' },
  version: { fontSize: 10, color: '#9ca3af', fontWeight: 600, marginLeft: 'auto' },
  error: { background: '#fef2f2', border: '1px solid #fee2e2', color: '#b91c1c', padding: 12, borderRadius: 12, fontSize: 12, display: 'flex', gap: 8, alignItems: 'center' },
  
  card: { background: '#fff', padding: 18, borderRadius: 16, boxShadow: 'var(--shadow-md)', border: '1px solid var(--border)' },
  chargedCard: { borderColor: '#10b981', background: '#f0fff4' },
  cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  cardTitle: { margin: 0, fontSize: 14, display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: '#111827' },
  
  welcomeCard: { background: '#fff', padding: '32px 20px', borderRadius: 20, boxShadow: 'var(--shadow-lg)', border: '1px solid var(--border)', textAlign: 'center' as const, display: 'flex', flexDirection: 'column', alignItems: 'center' },
  welcomeIcon: { width: 64, height: 64, borderRadius: 16, background: '#0078d4', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 20, boxShadow: '0 10px 15px -3px rgba(0, 120, 212, 0.4)' },
  welcomeTitle: { fontSize: 24, fontWeight: 800, color: '#111827', margin: '0 0 8px 0', letterSpacing: '-0.05em' },
  welcomeSub: { fontSize: 14, color: '#6b7280', margin: '0 0 24px 0', lineHeight: 1.5, maxWidth: 280 },
  bigFillBtn: { background: '#0078d4', color: '#fff', border: 'none', borderRadius: 12, padding: '16px 32px', fontSize: 16, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, width: '100%', justifyContent: 'center', boxShadow: '0 4px 6px -1px rgba(0, 120, 212, 0.4)' },

  row: { display: 'flex', gap: 10, alignItems: 'center' },
  input: { flex: 1, padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: 10, fontSize: 13, outline: 'none', background: '#f9fafb' },
  label: { fontSize: 12, fontWeight: 600, color: '#374151', marginBottom: 6, display: 'block' },
  textarea: { width: '100%', height: 70, padding: 12, borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 12, resize: 'none' as const, outline: 'none' },
  
  primaryBtn: { background: '#0078d4', color: '#fff', border: 'none', borderRadius: 10, padding: '10px 18px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' },
  fullBtn: { width: '100%', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#374151' },
  bigBtn: { width: '100%', background: '#0078d4', color: '#fff', border: 'none', borderRadius: 14, padding: '16px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 16, boxShadow: '0 4px 6px -1px rgba(0, 0, 120, 0.2)' },
  
  iconBtn: { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex' },
  linkBtn: { background: 'none', border: 'none', color: '#0078d4', cursor: 'pointer', fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 },
  resetBtn: { background: 'none', border: 'none', color: '#10b981', cursor: 'pointer', fontSize: 12, fontWeight: 700, textTransform: 'uppercase' as const },
  stopBtn: { background: '#fef2f2', color: '#ef4444', border: '1px solid #fee2e2', borderRadius: 8, padding: '6px 12px', fontSize: 11, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 },
  
  greenBadge: { color: '#10b981', fontSize: 11, fontWeight: 700, background: '#f0fff4', padding: '2px 8px', borderRadius: 6 },
  errorBadge: { color: '#ef4444', fontSize: 11, fontWeight: 700, background: '#fef2f2', padding: '2px 8px', borderRadius: 6 },
  maskedRow: { display: 'flex', alignItems: 'center', background: '#f9fafb', padding: '8px 12px', borderRadius: 10, border: '1px solid #e5e7eb', marginBottom: 12 },
  deleteBtn: { background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, fontWeight: 600, fontSize: 11 },

  questionList: { display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12, maxHeight: 350, overflowY: 'auto' as const },
  questionItem: { background: '#fff', border: '1px solid #f3f4f6', borderRadius: 12, padding: 12 },
  questionHeader: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 },
  typeBadge: { color: '#fff', fontSize: 8, padding: '2px 6px', borderRadius: 4, fontWeight: 800, textTransform: 'uppercase' as const },
  questionTitle: { fontSize: 12, fontWeight: 700, color: '#111827', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const },
  requiredStar: { color: '#ef4444', fontWeight: 800 },
  questionControls: { display: 'flex', gap: 8 },
  toggleBtn: { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' },

  progressBanner: { background: '#fff', padding: 20, borderRadius: 20, border: '1px solid #e5e7eb', boxShadow: 'var(--shadow-lg)' },
  progressHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, fontWeight: 800, fontSize: 14, color: '#111827' },
  progressBar: { height: 8, background: '#f3f4f6', borderRadius: 4, overflow: 'hidden', marginBottom: 12 },
  progressFill: { height: '100%', background: 'linear-gradient(90deg, #0078d4, #00c6ff)', borderRadius: 4, transition: 'width 0.4s ease' },
  progressStats: { display: 'flex', gap: 16, alignItems: 'center' },
  statItem: { display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 700 },

  doneBanner: { background: '#f0fff4', border: '1px solid #bdf1d0', padding: 16, borderRadius: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 700, fontSize: 13, color: '#065f46' },
  logPanel: { maxHeight: 160, overflowY: 'auto', background: '#111827', borderRadius: 12, padding: 12, fontFamily: 'monospace' },
  logEntry: { fontSize: 10, marginBottom: 4, lineHeight: 1.4, display: 'flex', gap: 8 },
  logTime: { opacity: 0.5, flexShrink: 0 },
  
  tabs: { display: 'flex', background: '#f3f4f6', padding: 4, borderRadius: 12, marginBottom: 16 },
  tabBtn: { flex: 1, padding: '8px 12px', background: 'none', border: 'none', borderRadius: 8, cursor: 'pointer', fontWeight: 700, color: '#6b7280', fontSize: 13 },
  tabBtnActive: { background: '#fff', color: '#0078d4', boxShadow: 'var(--shadow-sm)' },
  
  entropyLargeZone: { padding: '24px 20px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center' },
  entropyVisualizer: { width: '100%', height: 60, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f9fafb', borderRadius: 16, border: '1px solid #f3f4f6' },
  countdownNumLarge: { fontSize: 32, fontWeight: 900, color: '#0078d4' },
  progressBarLarge: { width: '100%', height: 10, background: '#f3f4f6', borderRadius: 5, overflow: 'hidden' },
  progressFillLarge: { height: '100%', background: 'linear-gradient(90deg, #0078d4, #00c6ff)', transition: 'width 0.3s ease' },
  validationResult: { marginTop: 16, padding: 16, background: '#f9fafb', borderRadius: 12, border: '1px solid #f3f4f6', fontSize: 12 },
  small: { fontSize: 11, color: '#666', marginTop: 4 },
  fieldSummary: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
};
