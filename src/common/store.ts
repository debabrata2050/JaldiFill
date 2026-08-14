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
  uiState?: {
    activeTab?: string;
    showRecipe?: boolean;
    showLogs?: boolean;
    showImport?: boolean;
  };
  minDelayMs?: number;
  maxDelayMs?: number;
  disableEntropy?: boolean;
  speed?: 'slow' | 'normal' | 'fast';
  modelName?: string;
  testPrompt?: string;
}

export interface FormRecipe {
  url: string;
  fields: FormField[];
}

export interface FormField {
  id: string;
  type: 'text' | 'textarea' | 'radio' | 'checkbox' | 'dropdown' | 'date' | 'rating' | 'ranking' | 'file' | 'likert' | 'nps';
  title: string;
  questionId?: string;
  required: boolean;
  options?: string[];
  placeholder?: string;
  charLimit?: number;
  wordLimit?: number;
  constraints?: string;
  enabled: boolean;       // user can disable per-question
  useAI: boolean;         // user can toggle AI per-question
  manualOverride?: string; // user can type a fixed answer
  optionIndex?: number;    // used to identify specific option index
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
  uiState: {
    activeTab: 'main',
    showRecipe: false,
    showLogs: false,
  },
  minDelayMs: 400,
  maxDelayMs: 1200,
  disableEntropy: false,
  speed: 'normal',
  modelName: 'gemini-flash-latest',
};

export const loadConfig = async (): Promise<AutomationConfig> => {
  try {
    const storage = getStorageArea();
    const data = await storage.get('config');
    if (data && data.config) return { ...defaultConfig, ...(data.config as any) } as AutomationConfig;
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
