import { GeminiService } from './gemini-service';
import { loadConfig, saveConfig } from '../common/store';

console.log('[Background] Service worker loaded.');

// ─── Message Handler ─────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: any, _sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {
  console.log('[Background] Received message:', message.type);

  const handleAsync = async () => {
    try {
      switch (message.type) {
        case 'SET_API_KEY':
          await GeminiService.storeKey(message.key);
          sendResponse({ success: true });
          break;

        case 'GENERATE_TEXT':
          const text = await GeminiService.generateText(message.prompt);
          sendResponse({ text });
          break;

        case 'GET_CONFIG':
          const config = await loadConfig();
          sendResponse(config);
          break;

        case 'SAVE_CONFIG':
          await saveConfig(message.config);
          sendResponse({ success: true });
          break;

        case 'CHECK_KEY':
          const key = await GeminiService.getKey();
          sendResponse({ isSet: !!key });
          break;
          
        case 'VALIDATE_API_KEY':
          try {
            const validationText = await GeminiService.validateKey();
            sendResponse({ success: true, text: validationText });
          } catch (err: any) {
            sendResponse({ success: false, error: err.message });
          }
          break;

        case 'QUEUE_STATUS':
          const status = GeminiService.getQueueStatus();
          sendResponse(status);
          break;

        case 'ADD_LOG':
          const currentConfig = await loadConfig();
          const logs = currentConfig.logs || [];
          logs.push({
            timestamp: Date.now(),
            level: message.level || 'info',
            message: message.message,
          });
          // Keep only last 200 logs
          if (logs.length > 200) logs.splice(0, logs.length - 200);
          await saveConfig({ logs });
          sendResponse({ success: true });
          break;

        case 'UPDATE_PROGRESS':
          await saveConfig({
            currentSubmission: message.currentSubmission,
            successCount: message.successCount,
            failureCount: message.failureCount,
            status: message.status,
          });
          sendResponse({ success: true });
          break;

        default:
          sendResponse({ error: 'Unknown message type' });
      }
    } catch (error: any) {
      console.error('[Background] Error handling message:', error);
      sendResponse({ error: error.message || 'Internal background error' });
    }
  };

  handleAsync();
  return true; // Keep message port open for async response
});
