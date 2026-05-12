import { GeminiService } from './gemini-service';
import { loadConfig, saveConfig } from '../common/store';

console.log('[Background] Service worker loaded.');

// ─── Message Handler ─────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: any, _sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {
  console.log('[Background] Received:', message.type);

  // Wrap the entire handler in a sync wrapper to ensure we return true immediately
  // while still being able to catch synchronous errors.
  try {
    const handleAsync = async () => {
      try {
        let response: any = { success: true };
        
        switch (message.type) {
          case 'SET_API_KEY':
            await GeminiService.storeKey(message.key);
            break;
          case 'GENERATE_TEXT':
            response = { text: await GeminiService.generateText(message.prompt) };
            break;
          case 'GET_CONFIG':
            response = await loadConfig();
            break;
          case 'SAVE_CONFIG':
            await saveConfig(message.config);
            break;
          case 'CHECK_KEY':
            response = { isSet: !!(await GeminiService.getKey()) };
            break;
          case 'VALIDATE_API_KEY':
            try {
              const validationText = await GeminiService.validateKey(message.testPrompt);
              response = { success: true, text: validationText };
            } catch (err: any) {
              response = { success: false, error: err.message };
            }
            break;
          case 'CLEANUP_STORAGE':
            response = await GeminiService.cleanupStorage();
            break;
          case 'QUEUE_STATUS':
            response = GeminiService.getQueueStatus();
            break;
          case 'ADD_LOG':
            const currentConfig = await loadConfig();
            const logs = currentConfig.logs || [];
            logs.push({ timestamp: Date.now(), level: message.level || 'info', message: message.message });
            if (logs.length > 200) logs.splice(0, logs.length - 200);
            await saveConfig({ logs });
            break;
          case 'UPDATE_PROGRESS':
            await saveConfig({
              currentSubmission: message.currentSubmission,
              successCount: message.successCount,
              failureCount: message.failureCount,
              status: message.status,
            });
            break;
          default:
            response = { error: `Unknown message type: ${message.type}` };
        }
        
        sendResponse(response);
      } catch (error: any) {
        console.error(`[Background] Error in ${message.type}:`, error);
        sendResponse({ success: false, error: error.message || 'Internal background error' });
      }
    };

    handleAsync();
    return true; // Keep port open
  } catch (syncError: any) {
    console.error('[Background] Sync error in listener:', syncError);
    sendResponse({ success: false, error: 'Background listener sync error' });
    return false;
  }
});
