// ─── Types ───────────────────────────────────────────────────────────

export interface AutomationConfig {
  submissionsRequired: number;
  currentSubmission: number;
  successCount: number;
  failureCount: number;
  status: 'idle' | 'recording' | 'scanning' | 'filling' | 'submitting' | 'waiting' | 'paused' | 'done' | 'error';
  recipe: FormRecipe | null;
  isEntropyCharged?: boolean;
  logs: LogEntry[];
  useAI: boolean;
}

export interface FormRecipe {
  url: string;
  fields: FormField[];
}

export interface FormField {
  id: string;
  type: 'text' | 'textarea' | 'radio' | 'checkbox' | 'dropdown' | 'date' | 'rating' | 'ranking' | 'file';
  title: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  charLimit?: number;
  constraints?: string;
  enabled: boolean;       // user can disable per-question
  useAI: boolean;         // user can toggle AI per-question
  manualOverride?: string; // user can type a fixed answer
}

export interface LogEntry {
  timestamp: number;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
}

// ─── Storage helpers ─────────────────────────────────────────────────

const getStorageArea = () => {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    return chrome.storage.local;
  }
  throw new Error('Chrome storage local is not available.');
};

export const defaultConfig: AutomationConfig = {
  submissionsRequired: 1,
  currentSubmission: 0,
  successCount: 0,
  failureCount: 0,
  status: 'idle',
  recipe: null,
  isEntropyCharged: false,
  logs: [],
  useAI: true,
};

export const loadConfig = async (): Promise<AutomationConfig> => {
  try {
    const storage = getStorageArea();
    const data = await storage.get('config');
    if (data && data.config) return { ...defaultConfig, ...data.config } as AutomationConfig;
  } catch (e) {
    console.error('Error loading config from storage:', e);
  }
  return { ...defaultConfig };
};

export const saveConfig = async (config: Partial<AutomationConfig>) => {
  const current = await loadConfig();
  const storage = getStorageArea();
  await storage.set({ config: { ...current, ...config } });
};
