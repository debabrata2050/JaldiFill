/**
 * Gemini API service with request queue, concurrency limiting,
 * exponential backoff with jitter, and detailed failure logging.
 */

import { loadConfig } from '../common/store';

const COOKIE_URL = 'https://generativelanguage.googleapis.com';
const COOKIE_NAME = 'GEMINI_API_KEY';

interface QueueItem {
  prompt: string;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  addedAt: number;
}

interface QueueStatus {
  pending: number;
  inFlight: number;
  totalProcessed: number;
  totalFailed: number;
  isRateLimited: boolean;
  lastError: string | null;
}

export class GeminiService {
  private static queue: QueueItem[] = [];
  private static inFlight = 0;
  private static maxConcurrency = 2; // Max parallel requests
  private static totalProcessed = 0;
  private static totalFailed = 0;
  private static isRateLimited = false;
  private static rateLimitUntil = 0;
  private static lastError: string | null = null;
  private static processing = false;

  // ─── Key Management ──────────────────────────────────────────────────

  static async storeKey(key: string): Promise<void> {
    await chrome.storage.local.set({ [COOKIE_NAME]: key.trim() });
  }

  static async getKey(): Promise<string | null> {
    const data = await chrome.storage.local.get(COOKIE_NAME);
    const key = data[COOKIE_NAME];
    return typeof key === 'string' ? key : null;
  }

  static async clearKey(): Promise<void> {
    await chrome.storage.local.remove(COOKIE_NAME);
  }
  
  static async validateKey(): Promise<string> {
    const key = await this.getKey();
    if (!key) throw new Error('No API key configured');

    const prompt = 'Write a short sentence about why data diversity is important in AI.';
    const config = await loadConfig();
    const model = config.modelName || 'gemma-4-31b-it';
    const response = await fetch(
      `${COOKIE_URL}/v1beta/models/${model}:generateContent?key=${key}`,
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
      const status = response.status;
      
      if (status === 404) {
        throw new Error(`Model "${model}" not found. Please check the model name.`);
      }
      if (status === 400 && apiMsg.toLowerCase().includes('key')) {
        throw new Error('Invalid API key. Please check your key in settings.');
      }
      throw new Error(`API Error ${status}: ${apiMsg}`);
    }

    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  }

  // ─── Queue Status ────────────────────────────────────────────────────

  static getQueueStatus(): QueueStatus {
    return {
      pending: this.queue.length,
      inFlight: this.inFlight,
      totalProcessed: this.totalProcessed,
      totalFailed: this.totalFailed,
      isRateLimited: this.isRateLimited,
      lastError: this.lastError,
    };
  }

  // ─── Queued Generation ───────────────────────────────────────────────

  /**
   * Add a text generation request to the queue.
   * Returns a promise that resolves with the generated text.
   */
  static async generateText(prompt: string): Promise<string> {
    return new Promise((resolve, reject) => {
      this.queue.push({ prompt, resolve, reject, addedAt: Date.now() });
      this.processQueue();
    });
  }

  private static async processQueue() {
    if (this.processing) return;
    this.processing = true;

    while (this.queue.length > 0) {
      // Check rate limit cooldown
      if (this.isRateLimited && Date.now() < this.rateLimitUntil) {
        const waitTime = this.rateLimitUntil - Date.now();
        console.log(`[Gemini] Rate limited. Waiting ${Math.ceil(waitTime / 1000)}s...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        this.isRateLimited = false;
      }

      // Respect concurrency limit
      if (this.inFlight >= this.maxConcurrency) {
        await new Promise(resolve => setTimeout(resolve, 500));
        continue;
      }

      const item = this.queue.shift();
      if (!item) break;

      this.inFlight++;
      this.executeRequest(item).finally(() => {
        this.inFlight--;
      });
    }

    this.processing = false;
  }

  private static async executeRequest(item: QueueItem, attempt = 1): Promise<void> {
    const key = await this.getKey();
    if (!key) {
      this.totalFailed++;
      this.lastError = 'No API key configured';
      item.resolve(this.generateFallback(item.prompt));
      return;
    }

    try {
      const config = await loadConfig();
      const model = config.modelName || 'gemma-4-31b-it';
      const response = await fetch(
        `${COOKIE_URL}/v1beta/models/${model}:generateContent?key=${key}`,
        {
          method: 'POST',
          headers: { 
            'Content-Type': 'application/json',
            'X-goog-api-key': key
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: item.prompt }] }],
            generationConfig: {
              temperature: 0.8 + Math.random() * 0.4, // Vary temperature 0.8-1.2
              maxOutputTokens: 200,
            },
          }),
        }
      );

      if (response.status === 429) {
        throw new Error('RESOURCE_EXHAUSTED');
      }

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new Error(`API Error ${response.status}: ${errorBody.substring(0, 200)}`);
      }

      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

      if (!text) {
        throw new Error('Empty response from Gemini');
      }

      this.totalProcessed++;
      this.lastError = null;
      item.resolve(text);

    } catch (error: any) {
      const isRateLimit = error.message === 'RESOURCE_EXHAUSTED';

      if (isRateLimit && attempt <= 4) {
        // Exponential backoff with jitter: 2s, 5s, 15s, 30s + random jitter
        const baseDelay = [2000, 5000, 15000, 30000][attempt - 1];
        const jitter = Math.floor(Math.random() * 2000); // 0-2s jitter
        const totalDelay = baseDelay + jitter;

        console.warn(`[Gemini] 429 RESOURCE_EXHAUSTED (attempt ${attempt}/4). Retrying in ${totalDelay}ms...`);
        this.lastError = `Rate limited (retry ${attempt}/4)`;
        this.isRateLimited = true;
        this.rateLimitUntil = Date.now() + totalDelay;

        await new Promise(resolve => setTimeout(resolve, totalDelay));
        this.isRateLimited = false;
        return this.executeRequest(item, attempt + 1);
      }

      // Exhausted retries or non-rate-limit error
      console.error(`[Gemini] Request failed after ${attempt} attempts:`, error.message);
      this.totalFailed++;
      this.lastError = error.message;

      // Fallback to local generation
      item.resolve(this.generateFallback(item.prompt));
    }
  }

  /**
   * Generate a fallback response when Gemini is unavailable.
   * Extracts context from the prompt to create a semi-relevant response.
   */
  private static generateFallback(prompt: string): string {
    // Extract the field title from the prompt if possible
    const titleMatch = prompt.match(/titled:\s*"([^"]+)"/);
    const title = titleMatch ? titleMatch[1].toLowerCase() : '';

    const responses = [
      'I think this is a great initiative and I fully support it.',
      'In my experience, the quality of the program has been excellent.',
      'I would recommend improving the communication and feedback process.',
      'Overall, I am satisfied with the experience and look forward to future opportunities.',
      'The program met my expectations and I found it very beneficial.',
      'I appreciate the effort put into organizing this and hope to see more events like this.',
      'There are some areas that could use improvement but the overall experience was positive.',
      'I believe the program has great potential and could benefit from more practical sessions.',
    ];

    if (title.includes('feedback') || title.includes('comment') || title.includes('suggestion')) {
      return responses[Math.floor(Math.random() * responses.length)];
    }

    return responses[Math.floor(Math.random() * responses.length)];
  }
}
