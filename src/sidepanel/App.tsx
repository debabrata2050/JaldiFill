import { useState, useEffect, useCallback } from 'react';
import { Play, RefreshCw, Key, Database, MousePointer2, Download, Upload, AlertTriangle, StopCircle, Scan, Eye, EyeOff, Sparkles, ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { AutomationConfig, FormRecipe, LogEntry } from '../common/store';
import { defaultConfig } from '../common/store';

const TYPE_BADGES: Record<string, { label: string; color: string }> = {
  text: { label: 'Text', color: '#0078d4' },
  textarea: { label: 'Text', color: '#5c2d91' },
  radio: { label: 'Choice', color: '#e3008c' },
  checkbox: { label: 'Choice', color: '#008272' },
  dropdown: { label: 'Choice', color: '#ca5010' },
  likert: { label: 'Likert', color: '#004e8c' },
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
  const [importText, setImportText] = useState('');
  const [connError, setConnError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [isCheckingKey, setIsCheckingKey] = useState(false);
  const [validationText, setValidationText] = useState<string | null>(null);
  const [testingField, setTestingField] = useState<string | null>(null);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);

  const isEntropyCharged = config?.isEntropyCharged || false;
  const isRunning = config?.status === 'filling' || config?.status === 'submitting' || config?.status === 'waiting';

  // Poll config from storage directly while running (bypasses sleeping service worker)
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

  useEffect(() => {
    const fetchInitial = async () => {
      console.log('[Sidepanel] Loading config directly from storage...');
      
      // Load config directly from chrome.storage.local — no background needed
      try {
        const data = await chrome.storage.local.get('config');
        if (data && data.config) {
          setConfig({ ...defaultConfig, ...data.config });
          console.log('[Sidepanel] Config loaded from storage');
        } else {
          console.log('[Sidepanel] No saved config, using defaults');
          setConfig(defaultConfig);
        }
      } catch (e) {
        console.error('[Sidepanel] Storage read error:', e);
        setConfig(defaultConfig);
      }

      // Check API key directly from chrome.storage.local
      try {
        const keyData = await chrome.storage.local.get('GEMINI_API_KEY');
        const k = keyData.GEMINI_API_KEY;
        if (typeof k === 'string' && k.length > 0) {
          setIsApiKeySet(true);
          setMaskedKey('***' + k.slice(-4));
        } else {
          setIsApiKeySet(false);
          setMaskedKey(null);
        }
      } catch {
        setIsApiKeySet(false);
      }
    };

    fetchInitial();

    // Unified state listener: Sync across popup and sidepanel
    const listener = (changes: { [key: string]: chrome.storage.StorageChange }) => {
      if (changes.config) {
        setConfig(changes.config.newValue as AutomationConfig);
      }
      if (changes.GEMINI_API_KEY) {
        const newKey = changes.GEMINI_API_KEY.newValue;
        if (typeof newKey === 'string' && newKey.length > 0) {
          setIsApiKeySet(true);
          setMaskedKey('***' + newKey.slice(-4));
        } else {
          setIsApiKeySet(false);
          setMaskedKey(null);
        }
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);

  const safeSend = useCallback(async (tabId: number, msg: any): Promise<any> => {
    // Check if the tab is still open and has a valid URL
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !tab.url || !tab.url.includes('forms.')) {
      setConnError('Please open a Microsoft Forms page first.');
      return null;
    }

    return new Promise(resolve => {
      chrome.tabs.sendMessage(tabId, msg, r => {
        if (chrome.runtime.lastError) { 
          setConnError('Connection lost. Please refresh the Microsoft Forms tab.'); 
          resolve(null); 
        }
        else { setConnError(null); resolve(r); }
      });
    });
  }, []);

  // Save config directly to chrome.storage.local — no background needed
  const save = async (c: Partial<AutomationConfig>) => {
    try {
      const data = await chrome.storage.local.get('config');
      const current = data?.config || {};
      const merged = { ...defaultConfig, ...current, ...c };
      await chrome.storage.local.set({ config: merged });
      setConfig(merged);
    } catch (e) {
      console.error('[Sidepanel] Save error:', e);
    }
  };

  // Save API key directly to chrome.storage.local
  const handleSaveKey = async () => {
    if (!apiKey.trim()) return;
    try {
      await chrome.storage.local.set({ GEMINI_API_KEY: apiKey.trim() });
      setIsApiKeySet(true);
      setMaskedKey('***' + apiKey.trim().slice(-4));
      setApiKey('');
      setValidationText(null);
    } catch (e) {
      console.error('[Sidepanel] Failed to save API key:', e);
    }
  };

  const handleDeleteKey = async () => {
    try {
      await chrome.storage.local.remove('GEMINI_API_KEY');
      setIsApiKeySet(false);
      setMaskedKey(null);
      setValidationText(null);
    } catch (e) {
      console.error('[Sidepanel] Failed to delete API key:', e);
    }
  };

  const handleValidateKey = async () => {
    setIsCheckingKey(true);
    setValidationText(null);
    try {
      // Read key and model directly from storage
      const keyData = await chrome.storage.local.get('GEMINI_API_KEY');
      const key = keyData.GEMINI_API_KEY as string | undefined;
      if (!key) {
        setValidationText('Error: No API key saved. Please paste your key and click Save first.');
        setIsCheckingKey(false);
        return;
      }

      const configData = await chrome.storage.local.get('config') as { config?: AutomationConfig };
      const model = configData?.config?.modelName || 'gemma-4-31b-it';
      const prompt = configData?.config?.testPrompt || 'Write a short sentence about why data diversity is important in AI.';

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'X-goog-api-key': key
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { maxOutputTokens: 50 },
          }),
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const apiMsg = errorData.error?.message || 'Unknown error';
        if (response.status === 404) {
          setValidationText(`Error: Model "${model}" not found. Try changing the model name in settings (e.g. "gemini-1.5-flash").`);
        } else {
          setValidationText(`Error: API ${response.status} - ${apiMsg}`);
        }
        setIsCheckingKey(false);
        return;
      }

      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Success! (No text returned)';
      setValidationText(text);
    } catch (e: any) {
      setValidationText('Error: ' + (e.message || 'Network request failed'));
    }
    setIsCheckingKey(false);
  };

  const handleScanForm = async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0]?.id) return;
    setScanning(true);
    const resp = await safeSend(tabs[0].id, { type: 'SCAN_FORM', recipe: config?.recipe });
    setScanning(false);
    if (resp?.recipe) { save({ recipe: resp.recipe, status: 'idle' }); }
  };

  const handleClearRecipe = () => {
    if (confirm('Are you sure you want to clear the current recipe?')) {
      save({ recipe: null });
    }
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
    setIsCharging(true); 
    setCountdown(0);
    
    const iv = setInterval(async () => {
      if (!tabs[0].id) return;
      const progressResp = await safeSend(tabs[0].id, { type: 'GET_ENTROPY_PROGRESS' });
      if (progressResp && typeof progressResp.progress === 'number') {
        setCountdown(progressResp.progress);
        if (progressResp.progress >= 100) {
          clearInterval(iv);
          await safeSend(tabs[0].id, { type: 'STOP_ENTROPY' });
          setIsCharging(false);
          save({ isEntropyCharged: true });
        }
      } else {
        // Fallback if communication fails
        clearInterval(iv);
        setIsCharging(false);
      }
    }, 500);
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
    if (tabs[0]?.id) await safeSend(tabs[0].id, { type: 'STOP_AUTOMATION' });
    save({ status: 'paused' });
  };

  const toggleField = (idx: number, key: 'enabled' | 'useAI') => {
    if (!config?.recipe) return;
    const fields = [...config.recipe.fields];
    fields[idx] = { ...fields[idx], [key]: !fields[idx][key] };
    save({ recipe: { ...config.recipe, fields } });
  };

  const handleRemoveField = (title: string) => {
    if (!config?.recipe) return;
    const fields = config.recipe.fields.filter(f => f.title !== title);
    save({ recipe: { ...config.recipe, fields } });
  };

  const setOverride = (idx: number, value: string) => {
    if (!config?.recipe) return;
    const fields = [...config.recipe.fields];
    fields[idx] = { ...fields[idx], manualOverride: value };
    save({ recipe: { ...config.recipe, fields } });
  };

  const handleTestField = async (title: string) => {
    if (!config?.recipe) return;
    // Allow testing even if field is disabled — test is just a preview
    const relatedFields = config.recipe.fields.filter(f => f.title === title);
    if (relatedFields.length === 0) return;
    
    const field = relatedFields[Math.floor(Math.random() * relatedFields.length)];
    
    setTestingField(title);
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tabs[0]?.id) {
        await safeSend(tabs[0].id, { type: 'TEST_QUESTION', field, disableEntropy: config.disableEntropy });
      }
    } catch (e) {
      console.error('[Test] Error:', e);
    }
    setTestingField(null);
  };

  const handleExport = () => { if (config?.recipe) { navigator.clipboard.writeText(JSON.stringify(config.recipe, null, 2)); alert('Recipe copied!'); } };
  const handleImport = async () => { 
    try { 
      const r: FormRecipe = JSON.parse(importText); 
      if (r?.fields) { 
        await save({ recipe: r, status: 'idle', uiState: { ...config?.uiState, showImport: false } }); 
        setImportText(''); 
      } else {
        alert('Invalid recipe: no fields found');
      }
    } catch { 
      alert('Invalid JSON'); 
    } 
  };

  const updateUIState = (updates: Partial<AutomationConfig['uiState']>) => {
    save({ uiState: { ...config?.uiState, ...updates } });
  };

  if (!config) return <div style={styles.loading}><RefreshCw size={28} className="spin" /><div>Initializing...</div></div>;

  const logs = config.logs || [];
  
  const uniqueQuestions = config.recipe 
    ? Array.from(new Set(config.recipe.fields.map(f => f.title)))
        .map(title => config.recipe!.fields.find(f => f.title === title)!)
        .sort((a, b) => {
          const aMatch = a.title.match(/^(\d+)/);
          const bMatch = b.title.match(/^(\d+)/);
          if (aMatch && bMatch) return parseInt(aMatch[1]) - parseInt(bMatch[1]);
          return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' });
        })
    : [];
  const activeTab = config.uiState?.activeTab || 'main';
  const showRecipe = config.uiState?.showRecipe || false;
  const showImport = config.uiState?.showImport || false;
  const showLogs = config.uiState?.showLogs || false;

  return (
    <div style={styles.root}>
      <header style={styles.header}>
        <Database size={24} color="#0078d4" />
        <h1 style={styles.h1}>FormPulse AI</h1>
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

      <div style={styles.tabs}>
        <button onClick={() => updateUIState({ activeTab: 'main' })} style={{ ...styles.tabBtn, ...(activeTab === 'main' ? styles.tabBtnActive : {}) }}>Main</button>
        <button onClick={() => updateUIState({ activeTab: 'settings' })} style={{ ...styles.tabBtn, ...(activeTab === 'settings' ? styles.tabBtnActive : {}) }}>Settings</button>
      </div>

      {activeTab === 'settings' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* API Key */}
          <section style={styles.card}>
            <div style={styles.cardHeader}>
              <h3 style={styles.cardTitle}><Key size={16} /> API Configuration</h3>
              {isApiKeySet ? <span style={styles.greenBadge}>✓ Present</span> : <span style={{ ...styles.greenBadge, color: '#d13438' }}>✗ Empty</span>}
            </div>
            
            {isApiKeySet && maskedKey && (
              <div style={{ ...styles.row, marginBottom: 10, background: '#f0fff4', padding: '6px 10px', borderRadius: 6, border: '1px solid #c6f6d5' }}>
                <span style={{ fontSize: 12, fontFamily: 'monospace', flex: 1 }}>Saved: {maskedKey}</span>
                <button onClick={handleDeleteKey} style={{ ...styles.toggleBtn, color: '#d13438', border: '1px solid #d13438' }}>
                  <Trash2 size={12}/> Delete
                </button>
              </div>
            )}
            
            <div style={{ ...styles.row, marginBottom: 12 }}>
              <input type="password" placeholder="Paste Gemini API Key..." value={apiKey} onChange={e => setApiKey(e.target.value)} style={styles.input} />
              <button onClick={handleSaveKey} style={styles.primaryBtn}>Save</button>
            </div>
            
            <div style={{ marginBottom: 12 }}>
              <label style={{ ...styles.small, display: 'block', marginBottom: 4 }}>Test Prompt:</label>
              <input type="text" placeholder="Write a short sentence about..." value={config.testPrompt || ''} onChange={e => save({ testPrompt: e.target.value })} style={styles.input} />
            </div>
            
            <button onClick={handleValidateKey} disabled={!isApiKeySet || isCheckingKey} style={{ ...styles.fullBtn, background: '#f3f2f1' }}>
              {isCheckingKey ? <><RefreshCw size={14} className="spin" /> Checking...</> : <><Sparkles size={14} /> Test My API Key</>}
            </button>
            
            {validationText && (
              <div style={styles.validationResult}>
                <div style={{ fontSize: 10, color: '#999', marginBottom: 4 }}>Gemini Response:</div>
                <div style={{ fontSize: 12, fontStyle: 'italic', color: '#444' }}>"{validationText}"</div>
              </div>
            )}
          </section>
          
          {/* Automation Settings */}
          <section style={styles.card}>
            <div style={styles.cardHeader}><h3 style={styles.cardTitle}>Automation Settings</h3></div>
            
            <div style={{ ...styles.row, marginBottom: 12 }}>
              <label style={{ ...styles.small, width: 100 }}>Model Name:</label>
              <input type="text" value={config.modelName || 'gemma-4-31b-it'} onChange={e => save({ modelName: e.target.value })} style={styles.input} />
            </div>

            <div style={{ ...styles.row, marginBottom: 12 }}>
              <label style={{ ...styles.small, flex: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={config.disableEntropy || false} onChange={e => save({ disableEntropy: e.target.checked, ...(e.target.checked ? { isEntropyCharged: true } : {}) })} />
                <strong>Fast Forward (Disable Entropy)</strong>
              </label>
            </div>
            <div style={{ ...styles.row, marginBottom: 8 }}>
              <label style={{ ...styles.small, width: 100 }}>Min Delay (ms):</label>
              <input type="number" min={0} value={config.minDelayMs ?? 400} onChange={e => save({ minDelayMs: parseInt(e.target.value) || 0 })} style={styles.input} />
            </div>
            <div style={{ ...styles.row, marginBottom: 12 }}>
              <label style={{ ...styles.small, width: 100 }}>Max Delay (ms):</label>
              <input type="number" min={0} value={config.maxDelayMs ?? 1200} onChange={e => save({ maxDelayMs: parseInt(e.target.value) || 0 })} style={styles.input} />
            </div>
            
            <div style={{ ...styles.small, marginTop: 4, color: '#666' }}>Fast Forward skips entropy collection and removes randomized pauses.</div>
          </section>

          {/* Entropy — moved from Main */}
          {!config.disableEntropy && (
            <section style={{ ...styles.card, ...(isEntropyCharged ? styles.chargedCard : {}), padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '14px 14px 4px 14px' }}>
                <h3 style={styles.cardTitle}><MousePointer2 size={16} /> Human Entropy Generator</h3>
                <p style={{ ...styles.small, margin: '4px 0 10px 0' }}>Capture organic movement to seed the random data generator.</p>
              </div>
              
              {isCharging ? (
                <div style={styles.entropyLargeZone}>
                  <div style={styles.entropyVisualizer}>
                    {[...Array(5)].map((_, i) => (
                      <div key={i} className="pulse" style={{ 
                        position: 'absolute', 
                        left: `${20 + i * 15}%`, 
                        top: `${30 + (i % 3) * 20}%`,
                        width: 4, height: 4, borderRadius: '50%', background: '#0078d4'
                      }} />
                    ))}
                    <div style={styles.countdownNumLarge}>{countdown}%</div>
                  </div>
                  <div style={styles.progressBarLarge}>
                    <div style={{ ...styles.progressFillLarge, width: `${countdown}%` }} />
                  </div>
                  <div style={{ ...styles.small, fontWeight: 600, color: '#0078d4' }}>
                    Wiggle mouse &amp; scroll active page!
                  </div>
                </div>
              ) : (
                <div style={{ padding: 14 }}>
                  <button onClick={handleStartEntropy} style={{ 
                    ...styles.fullBtn, 
                    height: 60,
                    fontSize: 14,
                    flexDirection: 'column',
                    background: isEntropyCharged ? '#107c41' : '#ffb900', 
                    color: isEntropyCharged ? '#fff' : '#323130',
                    border: 'none',
                    boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                      {isEntropyCharged ? <><Database size={18} /> Entropy Charged</> : 'Start Charging'}
                    </div>
                    <div style={{ fontSize: 10, opacity: 0.8, marginTop: 2 }}>
                      {isEntropyCharged ? 'Used for all random decisions' : 'Move mouse on the Forms page for 7 seconds'}
                    </div>
                  </button>
                </div>
              )}
            </section>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Form Scanning */}
          <section style={styles.card}>
            <div style={styles.cardHeader}>
              <h3 style={styles.cardTitle}><Scan size={16} /> Form Analysis</h3>
              <div style={styles.row}>
                <button onClick={() => updateUIState({ showImport: !showImport })} style={styles.iconBtn}><Upload size={16} /></button>
                {config.recipe && (
                  <>
                    <button onClick={handleExport} style={styles.iconBtn}><Download size={16} /></button>
                    <button onClick={handleClearRecipe} style={{ ...styles.iconBtn, color: '#d13438' }}><RefreshCw size={16} /></button>
                  </>
                )}
              </div>
            </div>

            {showImport && (
              <div style={{ marginBottom: 12 }}>
                <textarea placeholder="Paste recipe JSON..." value={importText} onChange={e => setImportText(e.target.value)} style={styles.textarea} />
                <button onClick={handleImport} style={{ ...styles.fullBtn, background: '#0078d4', color: '#fff' }}>Import</button>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginBottom: 4 }}>
              <button onClick={handleScanForm} disabled={scanning || isRunning} title="Instantly scan entire form DOM" style={{ ...styles.fullBtn, background: '#0078d4', color: '#fff', flex: 2 }}>
                {scanning ? <><RefreshCw size={14} className="spin" /> Scanning...</> : <><Scan size={14} /> Auto Scan</>}
              </button>
              {config.status === 'recording' ? (
                <button onClick={handleStopRecording} style={{ ...styles.fullBtn, background: '#d13438', color: '#fff', flex: 1 }}>Stop Record</button>
              ) : (
                <button onClick={handleStartRecording} disabled={isRunning} title="Record clicks manually" style={{ ...styles.fullBtn, flex: 1 }}>Record</button>
              )}
            </div>
            <div style={{ ...styles.small, marginBottom: 8, textAlign: 'center' }}>Auto Scan finds all questions instantly. Record captures your manual clicks.</div>

            {config.recipe && <div style={styles.fieldSummary}>
              <span style={{ color: '#107c41' }}>✓ {uniqueQuestions.length} questions mapped</span>
              <button onClick={() => updateUIState({ showRecipe: !showRecipe })} style={styles.linkBtn}>{showRecipe ? <><ChevronUp size={14}/> Hide</> : <><ChevronDown size={14}/> View</>}</button>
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
                        <button onClick={() => handleTestField(f.title)} disabled={testingField === f.title} style={styles.toggleBtn}>
                          {testingField === f.title ? <><RefreshCw size={13} className="spin"/> Testing...</> : <><Play size={13}/> Test</>}
                        </button>
                        <button onClick={() => handleRemoveField(f.title)} style={{ ...styles.toggleBtn, color: '#d13438', marginLeft: 'auto' }}>
                          <Trash2 size={13}/> Remove
                        </button>
                      </div>
                      {f.enabled && (f.type === 'text' || f.type === 'textarea') && (
                        <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                          <input placeholder="Manual override (fixed answer)" value={f.manualOverride || ''} onChange={e => setOverride(realIdx, e.target.value)}
                            style={{ ...styles.input, fontSize: 11, flex: 2 }} />
                          <input type="number" placeholder="Word limit" value={f.wordLimit || ''} onChange={e => {
                            if (!config?.recipe) return;
                            const fields = [...config.recipe.fields];
                            fields[realIdx] = { ...fields[realIdx], wordLimit: parseInt(e.target.value) || undefined };
                            save({ recipe: { ...config.recipe, fields } });
                          }} style={{ ...styles.input, fontSize: 11, flex: 1, maxWidth: 80 }} />
                        </div>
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
            <button onClick={handleRun} disabled={!config.recipe || isRunning || (!config.disableEntropy && !isEntropyCharged)} style={{ ...styles.fullBtn, background: (!config.recipe || isRunning || (!config.disableEntropy && !isEntropyCharged)) ? '#e1e1e1' : '#107c41', color: '#fff', fontSize: 16, padding: '14px' }}>
              <Play size={18} fill="currentColor" style={{ marginRight: 6 }} /> {isRunning ? 'Running...' : 'Start Automation'}
            </button>
          </section>


          {/* Logs */}
          {logs.length > 0 && (
            <section style={styles.card}>
              <div style={styles.cardHeader}>
                <h3 style={styles.cardTitle}>Logs ({logs.length})</h3>
                <button onClick={() => updateUIState({ showLogs: !showLogs })} style={styles.linkBtn}>{showLogs ? 'Hide' : 'Show'}</button>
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
  tabs: { display: 'flex', borderBottom: '1px solid #ddd', marginBottom: 10 },
  tabBtn: { flex: 1, padding: 8, background: 'none', border: 'none', borderBottom: '2px solid transparent', cursor: 'pointer', fontWeight: 600, color: '#666' },
  tabBtnActive: { color: '#0078d4', borderBottomColor: '#0078d4' },
  entropyLargeZone: { background: '#f0f4ff', padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 15, alignItems: 'center' },
  entropyVisualizer: { width: '100%', height: 60, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,120,212,0.05)', borderRadius: 8 },
  countdownNumLarge: { fontSize: 32, fontWeight: 800, color: '#0078d4', zIndex: 1 },
  progressBarLarge: { width: '100%', height: 10, background: '#e1e1e1', borderRadius: 5, overflow: 'hidden' },
  progressFillLarge: { height: '100%', background: 'linear-gradient(90deg, #0078d4, #00c6ff)', transition: 'width 0.2s ease-out' },
  validationResult: { marginTop: 12, padding: 10, background: '#f8f9fa', borderRadius: 6, borderLeft: '3px solid #0078d4' },
};
