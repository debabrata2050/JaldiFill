import { useState, useEffect, useCallback } from 'react';
import { 
  Play, RefreshCw, Key, Upload, Download,
  AlertTriangle, StopCircle, Scan, Eye, EyeOff, Sparkles, 
  Trash2, Zap, Layout, CheckCircle2, Bot, Pencil, X,
  List, SlidersHorizontal, RotateCcw, Check, Calendar, Star
} from 'lucide-react';
import type { AutomationConfig, LogEntry, FormField } from '../common/store';
import { defaultConfig } from '../common/store';
import { EntropyZone } from './EntropyZone';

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
  nps: { label: 'NPS', color: '#8764b8' },
  date: { label: 'DATE', color: '#0063b1' },
  file: { label: 'FILE', color: '#d13438' },
};

const API_KEY_NAME = 'GEMINI_API_KEY';

export default function App() {
  const [config, setConfig] = useState<AutomationConfig | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [isApiKeySet, setIsApiKeySet] = useState(false);
  const [importText, setImportText] = useState('');
  const [keySaveStatus, setKeySaveStatus] = useState<'saved' | 'error' | null>(null);
  const [exportCopied, setExportCopied] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [isCheckingKey, setIsCheckingKey] = useState(false);
  const [validationText, setValidationText] = useState<string | null>(null);
  const [testingField, setTestingField] = useState<string | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [expandedOptions, setExpandedOptions] = useState<Record<string, boolean>>({});

  const isRunning = config?.status === 'filling' || config?.status === 'submitting' || config?.status === 'waiting';
  const isEntropyCharged = config?.isEntropyCharged || false;

  // ─── Effects ─────────────────────────────────────────────────────────

  useEffect(() => {
    const fetchInitial = async () => {
      try {
        const data = await chrome.storage.local.get(['config', API_KEY_NAME]);
        let currentConfig = data.config ? { ...defaultConfig, ...(data.config as any) } : defaultConfig;
        
        // Auto-sanitize legacy duplicate fields from storage and ensure questionId is used as id
        if (currentConfig.recipe?.fields) {
          const seen = new Set<string>();
          const cleanFields: FormField[] = [];
          for (const f of currentConfig.recipe.fields) {
            if (!seen.has(f.title)) {
              const qId = f.questionId && f.questionId.startsWith('QuestionId_')
                ? f.questionId
                : (f.id && f.id.startsWith('QuestionId_') ? f.id : `QuestionId_${cleanFields.length + 1}`);
              cleanFields.push({ ...f, id: qId, questionId: qId });
              seen.add(f.title);
            }
          }
          currentConfig = {
            ...currentConfig,
            recipe: {
              ...currentConfig.recipe,
              fields: cleanFields,
            },
          };
          chrome.storage.local.set({ config: currentConfig });
        }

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
      const res = await safeSend(tabs[0].id, { type: 'STOP_RECORDING', recipe: config?.recipe });
      if (res?.success) save({ recipe: res.recipe, status: 'idle' });
      else save({ status: 'idle' });
    }
  };

  const handleRun = async () => {
    if (!config?.recipe || isRunning) return;
    setConnError(null);

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tabs[0]?.id;
    if (!tabId) {
      setConnError('No active tab found. Please open your Microsoft Form tab.');
      return;
    }

    save({ 
      status: 'filling', 
      currentSubmission: 0, 
      successCount: 0, 
      failureCount: 0, 
      logs: [],
      isEntropyCharged: true 
    });

    const speed = config.speed || 'normal';
    const minDelay = config.disableEntropy ? 40 : (config.minDelayMs || (speed === 'fast' ? 80 : speed === 'slow' ? 600 : 250));
    const maxDelay = config.disableEntropy ? 120 : (config.maxDelayMs || (speed === 'fast' ? 250 : speed === 'slow' ? 1500 : 600));

    const res = await safeSend(tabId, { 
      type: 'RUN_AUTOMATION', 
      recipe: config.recipe, 
      totalSubmissions: config.submissionsRequired || 1,
      minDelay,
      maxDelay,
      speed,
      disableEntropy: config.disableEntropy || false,
    });

    if (!res) {
      setConnError('Could not connect to the form page. Please reload the form tab and try again.');
      save({ status: 'idle' });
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
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(String(key))}`;
          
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
    const seen = new Set<string>();
    const cleanFields: FormField[] = [];
    for (const f of config.recipe.fields) {
      if (!seen.has(f.title)) {
        const qId = f.questionId && f.questionId.startsWith('QuestionId_')
          ? f.questionId
          : (f.id && f.id.startsWith('QuestionId_') ? f.id : `QuestionId_${cleanFields.length + 1}`);
        cleanFields.push({
          id: qId,
          type: f.type,
          title: f.title,
          questionId: qId,
          required: f.required,
          ...(f.options && f.options.length > 0 ? { options: f.options } : {}),
          ...(f.placeholder ? { placeholder: f.placeholder } : {}),
          ...(f.charLimit ? { charLimit: f.charLimit } : {}),
          ...(f.wordLimit ? { wordLimit: f.wordLimit } : {}),
          enabled: f.enabled ?? true,
          useAI: f.useAI ?? (f.type === 'text' || f.type === 'textarea'),
          ...(f.manualOverride ? { manualOverride: f.manualOverride } : {}),
        } as FormField);
        seen.add(f.title);
      }
    }

    const cleanRecipe = {
      url: config.recipe.url || window.location.href,
      fields: cleanFields,
    };

    const json = JSON.stringify(cleanRecipe, null, 2);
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

  const toggleQuestionProp = (title: string, prop: keyof FormField) => {
    if (!config?.recipe) return;
    const first = config.recipe.fields.find(f => f.title === title);
    if (!first) return;
    const newVal = !first[prop];
    const fields = config.recipe.fields.map(f => f.title === title ? { ...f, [prop]: newVal } : f);
    save({ recipe: { ...config.recipe, fields } });
  };

  const updateQuestion = (title: string, updates: Partial<FormField>) => {
    if (!config?.recipe) return;
    const fields = config.recipe.fields.map(f => f.title === title ? { ...f, ...updates } : f);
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
    const field = relatedFields[0];
    setTestingField(title);
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs[0]?.id) {
      await safeSend(tabs[0].id, { 
        type: 'TEST_QUESTION', 
        field, 
        disableEntropy: config.disableEntropy,
        speed: config.speed || 'normal',
      });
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
            
            {/* Speed Selection */}
            <div style={{ marginBottom: 12 }}>
              <label style={styles.label}>Automation Speed:</label>
              <div style={styles.speedSelector}>
                <button
                  onClick={() => save({ speed: 'slow', minDelayMs: 600, maxDelayMs: 1500 })}
                  style={{ ...styles.speedBtn, ...(config.speed === 'slow' ? styles.speedBtnActiveSlow : {}) }}
                  title="Slow & stealthy delays (600ms - 1500ms)"
                >
                  🐢 Slow
                </button>
                <button
                  onClick={() => save({ speed: 'normal', minDelayMs: 250, maxDelayMs: 600 })}
                  style={{ ...styles.speedBtn, ...((!config.speed || config.speed === 'normal') ? styles.speedBtnActive : {}) }}
                  title="Balanced human speed (250ms - 600ms)"
                >
                  ⚡ Normal
                </button>
                <button
                  onClick={() => save({ speed: 'fast', minDelayMs: 80, maxDelayMs: 250 })}
                  style={{ ...styles.speedBtn, ...(config.speed === 'fast' ? styles.speedBtnActiveFast : {}) }}
                  title="Super fast automation (80ms - 250ms)"
                >
                  🚀 Fast
                </button>
              </div>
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
            <EntropyZone
              isEntropyCharged={isEntropyCharged}
              onSaveConfig={save}
              safeSend={safeSend}
            />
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
                    <button onClick={() => {
                      try {
                        const r = JSON.parse(importText);
                        if (r.fields && Array.isArray(r.fields)) {
                          const seen = new Set<string>();
                          const cleanFields: FormField[] = [];
                          for (const f of r.fields) {
                            if (!seen.has(f.title)) {
                              const qId = f.questionId && f.questionId.startsWith('QuestionId_')
                                ? f.questionId
                                : (f.id && f.id.startsWith('QuestionId_') ? f.id : `QuestionId_${cleanFields.length + 1}`);
                              cleanFields.push({ ...f, id: qId, questionId: qId });
                              seen.add(f.title);
                            }
                          }
                          save({ recipe: { ...r, fields: cleanFields } });
                          setImportText('');
                          updateUIState({ showImport: false });
                        } else {
                          alert('JSON must have a "fields" array');
                        }
                      } catch {
                        alert('Invalid JSON');
                      }
                    }} style={styles.primaryBtn}>Import</button>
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
                  <button onClick={() => {
                    try {
                      const r = JSON.parse(importText);
                      if (r.fields && Array.isArray(r.fields)) {
                        const seen = new Set<string>();
                        const cleanFields: FormField[] = [];
                        for (const f of r.fields) {
                          if (!seen.has(f.title)) {
                            const qId = f.questionId && f.questionId.startsWith('QuestionId_')
                              ? f.questionId
                              : (f.id && f.id.startsWith('QuestionId_') ? f.id : `QuestionId_${cleanFields.length + 1}`);
                            cleanFields.push({ ...f, id: qId, questionId: qId });
                            seen.add(f.title);
                          }
                        }
                        save({ recipe: { ...r, fields: cleanFields } });
                        setImportText('');
                        updateUIState({ showImport: false });
                      }
                    } catch {
                      alert('Invalid JSON');
                    }
                  }} style={styles.primaryBtn}>Import</button>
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
                    const hasOptions = Array.isArray(f.options) && f.options.length > 0;
                    const isOptionsExpanded = expandedOptions[f.title] || false;
                    const isOverridden = f.manualOverride !== undefined && f.manualOverride !== null && f.manualOverride !== '';

                    return (
                      <div key={i} style={{ ...styles.questionItem, opacity: f.enabled ? 1 : 0.6 }}>
                        {/* Header */}
                        <div style={styles.questionHeader}>
                          <span style={{ ...styles.typeBadge, background: badge.color }}>{badge.label}</span>
                          <span style={styles.questionTitle} title={f.title}>{f.title}</span>
                          {f.required && <span style={styles.requiredStar} title="Required">*</span>}
                        </div>

                        {/* Controls */}
                        <div style={styles.questionControls}>
                          <button 
                            title={f.enabled ? 'Disable Question' : 'Enable Question'} 
                            onClick={() => toggleQuestionProp(f.title, 'enabled')} 
                            style={{ ...styles.toggleBtn, color: f.enabled ? '#0078d4' : '#9ca3af', borderColor: f.enabled ? '#0078d4' : '#e5e7eb' }}
                          >
                            {f.enabled ? <Eye size={13}/> : <EyeOff size={13}/>}
                          </button>

                          {(f.type === 'text' || f.type === 'textarea') && (
                            <button 
                              title={f.useAI ? 'AI Generation Enabled' : 'AI Generation Disabled'} 
                              onClick={() => toggleQuestionProp(f.title, 'useAI')} 
                              style={{ ...styles.toggleBtn, color: f.useAI ? '#7c3aed' : '#9ca3af', borderColor: f.useAI ? '#7c3aed' : '#e5e7eb' }}
                            >
                              <Sparkles size={13}/>
                            </button>
                          )}

                          <button 
                            title="Test this question on active tab" 
                            onClick={() => handleTestField(f.title)} 
                            disabled={testingField === f.title} 
                            style={styles.toggleBtn}
                          >
                            {testingField === f.title ? <RefreshCw size={13} className="spin"/> : <Play size={13}/>}
                          </button>

                          {isOverridden && (
                            <span style={styles.overrideIndicatorBadge} title={`Default answer: ${f.manualOverride}`}>
                              <CheckCircle2 size={11} color="#059669" /> Fixed
                            </span>
                          )}

                          <button 
                            title="Remove Question" 
                            onClick={() => handleRemoveField(f.title)} 
                            style={{ ...styles.toggleBtn, color: '#ef4444', marginLeft: 'auto' }}
                          >
                            <X size={13}/>
                          </button>
                        </div>

                        {/* Scanned Options Display */}
                        {hasOptions && (
                          <div style={styles.optionsContainer}>
                            <div style={styles.optionsHeader}>
                              <span style={styles.optionsLabel}>
                                <List size={12} /> Options ({f.options!.length})
                              </span>
                              {f.options!.length > 3 && (
                                <button
                                  onClick={() => setExpandedOptions(prev => ({ ...prev, [f.title]: !prev[f.title] }))}
                                  style={styles.expandBtn}
                                >
                                  {isOptionsExpanded ? 'Show less' : `+${f.options!.length - 3} more`}
                                </button>
                              )}
                            </div>
                            <div style={styles.optionsList}>
                              {(isOptionsExpanded ? f.options! : f.options!.slice(0, 3)).map((opt, optIdx) => (
                                <span key={optIdx} style={styles.optionTag} title={opt}>
                                  <span style={styles.optionNum}>{optIdx + 1}</span>
                                  <span style={styles.optionText}>{opt}</span>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Rating Scale Indicator */}
                        {f.type === 'rating' && (
                          <div style={styles.optionsContainer}>
                            <span style={styles.optionsLabel}>
                              <Star size={12} color="#f59e0b" /> Rating Scale: 1 to {f.options?.length || 5} Stars
                            </span>
                          </div>
                        )}

                        {/* NPS Scale Indicator */}
                        {f.type === 'nps' && (
                          <div style={styles.optionsContainer}>
                            <span style={styles.optionsLabel}>
                              <SlidersHorizontal size={12} color="#8764b8" /> NPS Score Scale (0 - 10)
                            </span>
                          </div>
                        )}

                        {/* Date Format Indicator */}
                        {f.type === 'date' && (
                          <div style={styles.optionsContainer}>
                            <span style={styles.optionsLabel}>
                              <Calendar size={12} color="#0078d4" /> Date Format: {f.placeholder || 'dd/MM/yyyy'}
                            </span>
                          </div>
                        )}

                        {/* Default Answer & Automation Settings */}
                        {f.enabled && (
                          <div style={styles.defaultAnswerContainer}>
                            <div style={styles.defaultAnswerHeader}>
                              <span style={styles.defaultAnswerLabel}>
                                <SlidersHorizontal size={11} /> Default Answer for Automation
                              </span>
                              {isOverridden ? (
                                <button
                                  onClick={() => updateQuestion(f.title, { manualOverride: undefined })}
                                  style={styles.clearOverrideBtn}
                                  title="Reset to random automation"
                                >
                                  <RotateCcw size={10} /> Reset
                                </button>
                              ) : (
                                <span style={styles.randomBadge}>🎲 Random</span>
                              )}
                            </div>

                            {/* Radio / Dropdown / Likert Selector */}
                            {(f.type === 'radio' || f.type === 'dropdown' || f.type === 'likert') && hasOptions && (
                              <select
                                value={f.manualOverride ?? ''}
                                onChange={e => updateQuestion(f.title, { manualOverride: e.target.value || undefined })}
                                style={styles.selectInput}
                              >
                                <option value="">🎲 Random (Auto-picked each run)</option>
                                {f.options!.map((opt, oIdx) => (
                                  <option key={oIdx} value={opt}>
                                    Option {oIdx + 1}: {opt}
                                  </option>
                                ))}
                              </select>
                            )}

                            {/* Checkbox Multi-Pill Selector */}
                            {f.type === 'checkbox' && hasOptions && (
                              <div style={styles.checkboxOptionPills}>
                                {f.options!.map((opt, oIdx) => {
                                  const selectedParts = (f.manualOverride || '').split(',').map(s => s.trim().toLowerCase());
                                  const isSelected = selectedParts.includes(opt.toLowerCase()) || selectedParts.includes(String(oIdx));
                                  return (
                                    <button
                                      key={oIdx}
                                      type="button"
                                      onClick={() => {
                                        let current = (f.manualOverride || '').split(',').map(s => s.trim()).filter(Boolean);
                                        if (isSelected) {
                                          current = current.filter(s => s.toLowerCase() !== opt.toLowerCase() && s !== String(oIdx));
                                        } else {
                                          current.push(opt);
                                        }
                                        updateQuestion(f.title, { manualOverride: current.length > 0 ? current.join(',') : undefined });
                                      }}
                                      style={{
                                        ...styles.checkboxPill,
                                        ...(isSelected ? styles.checkboxPillActive : {})
                                      }}
                                    >
                                      {isSelected && <Check size={10} />}
                                      <span>{opt}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Rating Selector */}
                            {f.type === 'rating' && (
                              <select
                                value={f.manualOverride ?? ''}
                                onChange={e => updateQuestion(f.title, { manualOverride: e.target.value || undefined })}
                                style={styles.selectInput}
                              >
                                <option value="">🎲 Random Rating (Weighted positive)</option>
                                {(f.options && f.options.length > 0 ? f.options : ['1 Star', '2 Stars', '3 Stars', '4 Stars', '5 Stars']).map((opt, oIdx) => (
                                  <option key={oIdx} value={String(oIdx + 1)}>
                                    ⭐ {oIdx + 1} Star - {opt}
                                  </option>
                                ))}
                              </select>
                            )}

                            {/* NPS Selector */}
                            {f.type === 'nps' && (
                              <div style={styles.npsRow}>
                                <button
                                  type="button"
                                  title="Random NPS score"
                                  onClick={() => updateQuestion(f.title, { manualOverride: undefined })}
                                  style={{
                                    ...styles.npsBtn,
                                    ...(!f.manualOverride ? styles.npsBtnActive : {})
                                  }}
                                >
                                  🎲
                                </button>
                                {['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map(score => (
                                  <button
                                    key={score}
                                    type="button"
                                    onClick={() => updateQuestion(f.title, { manualOverride: score })}
                                    style={{
                                      ...styles.npsBtn,
                                      ...(f.manualOverride === score ? styles.npsBtnActive : {})
                                    }}
                                  >
                                    {score}
                                  </button>
                                ))}
                              </div>
                            )}

                            {/* Date Selector */}
                            {f.type === 'date' && (
                              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                                <select
                                  value={f.manualOverride === 'today' ? 'today' : f.manualOverride ? 'custom' : ''}
                                  onChange={e => {
                                    const val = e.target.value;
                                    if (val === 'today') updateQuestion(f.title, { manualOverride: 'today' });
                                    else if (val === '') updateQuestion(f.title, { manualOverride: undefined });
                                    else updateQuestion(f.title, { manualOverride: f.manualOverride && f.manualOverride !== 'today' ? f.manualOverride : '15/06/2025' });
                                  }}
                                  style={{ ...styles.selectInput, flex: 1 }}
                                >
                                  <option value="">🎲 Random Date (2024-2026)</option>
                                  <option value="today">📅 Today's Date</option>
                                  <option value="custom">✍️ Specific Fixed Date</option>
                                </select>
                                {f.manualOverride && f.manualOverride !== 'today' && (
                                  <input
                                    placeholder="DD/MM/YYYY"
                                    value={f.manualOverride || ''}
                                    onChange={e => updateQuestion(f.title, { manualOverride: e.target.value })}
                                    style={{ ...styles.input, fontSize: 11, padding: '5px 8px', maxWidth: 110 }}
                                  />
                                )}
                              </div>
                            )}

                            {/* Text / Textarea Override */}
                            {(f.type === 'text' || f.type === 'textarea') && (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <input 
                                  placeholder={f.useAI ? "Fixed answer (leave empty for AI generation)..." : "Fixed default answer..."} 
                                  value={f.manualOverride || ''} 
                                  onChange={e => updateQuestion(f.title, { manualOverride: e.target.value || undefined })} 
                                  style={{ ...styles.input, fontSize: 11, padding: '5px 8px' }} 
                                />
                                <input 
                                  type="number" 
                                  placeholder="Limit" 
                                  title="Word limit" 
                                  value={f.wordLimit || ''} 
                                  onChange={e => updateQuestion(f.title, { wordLimit: parseInt(e.target.value) || undefined })} 
                                  style={{ ...styles.input, fontSize: 11, padding: '5px 8px', maxWidth: 55 }} 
                                />
                              </div>
                            )}

                            {/* Ranking Override */}
                            {f.type === 'ranking' && (
                              <input
                                placeholder="Order indices e.g. 0,1,2 (blank for random)"
                                value={f.manualOverride || ''}
                                onChange={e => updateQuestion(f.title, { manualOverride: e.target.value || undefined })}
                                style={{ ...styles.input, fontSize: 11, padding: '5px 8px' }}
                              />
                            )}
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
              {/* Quick Speed Switcher */}
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ ...styles.label, marginBottom: 0 }}>Automation Speed:</label>
                  <span style={{ fontSize: 10, color: config.speed === 'fast' ? '#e11d48' : config.speed === 'slow' ? '#059669' : '#0078d4', fontWeight: 700 }}>
                    {config.speed === 'fast' ? '🚀 Fast (~100ms)' : config.speed === 'slow' ? '🐢 Slow (Stealth)' : '⚡ Normal (~300ms)'}
                  </span>
                </div>
                <div style={styles.speedSelector}>
                  <button
                    onClick={() => save({ speed: 'slow', minDelayMs: 600, maxDelayMs: 1500 })}
                    style={{ ...styles.speedBtn, ...(config.speed === 'slow' ? styles.speedBtnActiveSlow : {}) }}
                    title="Slow & stealthy delays"
                  >
                    🐢 Slow
                  </button>
                  <button
                    onClick={() => save({ speed: 'normal', minDelayMs: 250, maxDelayMs: 600 })}
                    style={{ ...styles.speedBtn, ...((!config.speed || config.speed === 'normal') ? styles.speedBtnActive : {}) }}
                    title="Balanced human speed"
                  >
                    ⚡ Normal
                  </button>
                  <button
                    onClick={() => save({ speed: 'fast', minDelayMs: 80, maxDelayMs: 250 })}
                    style={{ ...styles.speedBtn, ...(config.speed === 'fast' ? styles.speedBtnActiveFast : {}) }}
                    title="Super fast automation"
                  >
                    🚀 Fast
                  </button>
                </div>
              </div>

              <div style={{ ...styles.row, marginBottom: 16 }}>
                <label style={styles.label}>Submissions Count:</label>
                <input type="number" min={1} max={1000} value={config.submissionsRequired} onChange={e => save({ submissionsRequired: parseInt(e.target.value) || 1 })} style={{ ...styles.input, maxWidth: 80 }} />
              </div>
              <button onClick={handleRun} disabled={isRunning || !config.recipe} style={styles.bigBtn}>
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

  overrideIndicatorBadge: { fontSize: 10, fontWeight: 700, color: '#059669', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '2px 6px', borderRadius: 6, display: 'flex', alignItems: 'center', gap: 4 },
  optionsContainer: { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '7px 9px', marginTop: 8 },
  optionsHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 },
  optionsLabel: { fontSize: 10, fontWeight: 700, color: '#64748b', display: 'flex', alignItems: 'center', gap: 4, textTransform: 'uppercase' as const, letterSpacing: '0.03em' },
  optionsList: { display: 'flex', flexWrap: 'wrap', gap: 4 },
  optionTag: { fontSize: 10, fontWeight: 600, color: '#334155', background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 5, padding: '2px 6px', display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%' },
  optionNum: { fontSize: 9, fontWeight: 800, color: '#64748b', background: '#f1f5f9', borderRadius: 3, padding: '0 3px' },
  optionText: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const, maxWidth: 220 },
  expandBtn: { background: 'none', border: 'none', fontSize: 10, fontWeight: 700, color: '#0078d4', cursor: 'pointer', padding: 0 },

  defaultAnswerContainer: { marginTop: 8, background: '#f0f7ff', border: '1px solid #cce3f8', borderRadius: 9, padding: '8px 10px' },
  defaultAnswerHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  defaultAnswerLabel: { fontSize: 10, fontWeight: 700, color: '#005a9e', display: 'flex', alignItems: 'center', gap: 4, textTransform: 'uppercase' as const, letterSpacing: '0.03em' },
  clearOverrideBtn: { background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 3, padding: '1px 4px', borderRadius: 4 },
  randomBadge: { fontSize: 10, fontWeight: 600, color: '#64748b' },
  selectInput: { width: '100%', padding: '5px 8px', border: '1px solid #cbd5e1', borderRadius: 7, fontSize: 11, background: '#ffffff', outline: 'none', color: '#1e293b', fontWeight: 500 },
  checkboxOptionPills: { display: 'flex', flexWrap: 'wrap', gap: 4 },
  checkboxPill: { background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 6, padding: '3px 8px', fontSize: 10, fontWeight: 600, color: '#475569', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, transition: 'all 0.15s ease' },
  checkboxPillActive: { background: '#0078d4', borderColor: '#0078d4', color: '#ffffff' },
  npsRow: { display: 'flex', gap: 2, overflowX: 'auto' as const, paddingBottom: 2 },
  npsBtn: { flex: 1, minWidth: 20, height: 24, border: '1px solid #cbd5e1', borderRadius: 5, background: '#ffffff', fontSize: 9, fontWeight: 700, color: '#334155', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 },
  npsBtnActive: { background: '#8764b8', borderColor: '#8764b8', color: '#ffffff' },

  speedSelector: { display: 'flex', background: '#f3f4f6', padding: 3, borderRadius: 10, gap: 4, width: '100%' },
  speedBtn: { flex: 1, padding: '7px 8px', background: 'none', border: 'none', borderRadius: 7, cursor: 'pointer', fontWeight: 700, color: '#64748b', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, transition: 'all 0.15s ease' },
  speedBtnActive: { background: '#ffffff', color: '#0078d4', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' },
  speedBtnActiveSlow: { background: '#ffffff', color: '#059669', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' },
  speedBtnActiveFast: { background: '#ffffff', color: '#e11d48', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' },
};
