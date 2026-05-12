import { FormScanner } from './scanner';
import { FormAnalyzer } from './analyzer';
import { EntropyCollector } from './entropy';
import { Humanizer } from './humanizer';
import { DataGenerator } from '../engine/generator';
import type { FormField, FormRecipe } from '../common/store';

const scanner = new FormScanner();
const analyzer = new FormAnalyzer();
const entropy = new EntropyCollector();

let automationRunning = false;
let automationStopped = false;

// ─── Logging helper ──────────────────────────────────────────────────

function log(level: 'info' | 'warn' | 'error' | 'success', message: string) {
  const prefix = { info: '📋', warn: '⚠️', error: '❌', success: '✅' }[level];
  console.log(`[FormAutomation] ${prefix} ${message}`);
  chrome.runtime.sendMessage({ type: 'ADD_LOG', level, message }).catch(() => {});
}

// ─── Progress helper — writes directly to storage ────────────────────

async function updateProgress(update: { currentSubmission: number; successCount: number; failureCount: number; status: string }) {
  try {
    const data = await chrome.storage.local.get('config');
    const current = data?.config || {};
    await chrome.storage.local.set({ config: { ...current, ...update } });
  } catch (e) {
    console.warn('[Progress] Storage write failed:', e);
  }
}

// ─── Message Handler ─────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: any, _sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {

  if (message.type === 'SCAN_FORM') {
    log('info', 'Scanning for questions...');
    setTimeout(() => {
      const existingFields = message.recipe?.fields || [];
      const fields = scanner.scan(existingFields);
      const recipe: FormRecipe = { url: window.location.href, fields };
      log('success', `Scan complete: ${fields.length} total fields in recipe`);
      sendResponse({ success: true, recipe });
    }, 1000);
    return true;
  }

  if (message.type === 'START_RECORDING') {
    analyzer.startRecording();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'STOP_RECORDING') {
    const fields = analyzer.stopRecording();
    const recipe: FormRecipe = { url: window.location.href, fields };
    sendResponse({ success: true, recipe });
    return true;
  }

  if (message.type === 'START_ENTROPY') {
    entropy.start();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'STOP_ENTROPY') {
    entropy.stop();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'RUN_AUTOMATION') {
    automationStopped = false;
    const minDelay = message.minDelay || 400;
    const maxDelay = message.maxDelay || 1200;
    Humanizer.entropyDisabled = message.disableEntropy || false;
    runAutomationLoop(message.recipe, message.totalSubmissions || 1, minDelay, maxDelay)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'STOP_AUTOMATION') {
    automationStopped = true;
    automationRunning = false;
    log('warn', 'Automation stop requested by user');
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'TEST_QUESTION') {
    Humanizer.entropyDisabled = message.disableEntropy || false;
    testQuestion(message.field)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'GET_ENTROPY_PROGRESS') {
    sendResponse({ progress: entropy.getProgress() });
    return true;
  }

  return false;
});

// ─── Testing a single question ──────────────────────────────────────

async function testQuestion(field: FormField) {
  log('info', `Testing question: "${field.title}"`);
  let currentSeed = entropy.getSeed() + Math.random();
  DataGenerator.generatePersona(currentSeed);

  try {
    if (field.type === 'text' || field.type === 'textarea') {
      const element = await findElementByRobustSelector(field.id);
      if (!element) throw new Error('Element not found');
      const answer = await DataGenerator.generateAnswer(field, currentSeed);
      entropy.feed(answer);
      currentSeed = entropy.getSeed();
      await Humanizer.simulateTyping(element as HTMLInputElement, answer);
    } else if (field.type === 'radio' || field.type === 'likert') {
      const element = await findElementByRobustSelector(field.id);
      if (element) {
        await Humanizer.simulateMouseClick(element);
      } else throw new Error(`${field.type} option not found`);
    } else if (field.type === 'checkbox') {
      const element = await findElementByRobustSelector(field.id);
      if (element) await Humanizer.simulateMouseClick(element);
      else throw new Error('Checkbox not found');
    } else if (field.type === 'dropdown') {
      const container = findQuestionContainer(field.title);
      if (container) await Humanizer.simulateDropdownSelect(container, field.optionIndex || 0);
      else throw new Error('Dropdown not found');
    } else if (field.type === 'rating') {
      const container = findQuestionContainer(field.title);
      if (container) await Humanizer.simulateRating(container, field.optionIndex || 0);
      else throw new Error('Rating not found');
    } else {
      log('warn', `Test not fully supported for type: ${field.type}`);
    }
  } catch (err: any) {
    log('error', `Test failed: ${err.message}`);
    throw err;
  }
}

// ─── Form Field Interaction ─────────────────────────────────────────

async function findElementByRobustSelector(selector: string): Promise<HTMLElement | null> {
  if (!selector.startsWith('ROBUST|')) {
    return document.querySelector(selector) as HTMLElement;
  }

  const parts = selector.split('|');
  const title = parts[1];
  const type = parts[2];
  const indexStr = parts[3];
  const index = parseInt(indexStr);

  // Find all question containers
  const containers = Array.from(document.querySelectorAll(
    '[data-automation-id="questionItem"], [role="listitem"], .office-form-question'
  ));

  // Find the container that matches our title
  let targetContainer = containers.find(c => {
    const titleEl = c.querySelector(
      '[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]'
    );
    const containerTitle = titleEl?.textContent?.trim().replace(/\*$/, '').trim() || '';
    return title.startsWith(containerTitle);
  });

  if (!targetContainer) return null;

  // If it's a Likert row, narrow down to the specific row
  if (title.includes(' - ')) {
    const subTitle = title.split(' - ').slice(1).join(' - ').trim();
    const rows = Array.from(targetContainer.querySelectorAll('.office-form-likert-row, [role="row"], [role="radiogroup"], [data-automation-id="likerSubQuestion"]'));
    const targetRow = rows.find(r => {
      const rowHeader = r.querySelector('.office-form-likert-row-label, [role="rowheader"], td:first-child, .-ta-471');
      const headerText = rowHeader?.textContent?.trim().replace(/\s+$/, '') || '';
      if (headerText === subTitle) return true;
      if (r.getAttribute('aria-label')?.trim() === subTitle) return true;
      
      const firstRadio = r.querySelector('[role="radio"], input[type="radio"]');
      if (firstRadio) {
          const ariaLabel = firstRadio.getAttribute('aria-label') || '';
          if (ariaLabel.startsWith(subTitle)) return true;
      }
      return false;
    });
    if (targetRow) targetContainer = targetRow;
  }

  // Find the appropriate input element based on type and index
  let candidates: Element[];
  switch (type) {
    case 'radio':
      candidates = Array.from(targetContainer.querySelectorAll('[role="radio"], input[type="radio"]'));
      break;
    case 'checkbox':
      candidates = Array.from(targetContainer.querySelectorAll('[role="checkbox"], input[type="checkbox"]'));
      break;
    case 'dropdown':
      candidates = Array.from(targetContainer.querySelectorAll('[role="combobox"], select, [data-automation-id="dropdownTitle"], .office-form-dropdown'));
      break;
    case 'rating':
      candidates = Array.from(targetContainer.querySelectorAll('[data-automation-id="ratingItem"], .office-form-rating-item, button[aria-label], [role="radio"]'));
      break;
    case 'ranking':
      candidates = Array.from(targetContainer.querySelectorAll('[data-automation-id="rankingItem"], .office-form-ranking-item'));
      break;
    case 'date':
      candidates = Array.from(targetContainer.querySelectorAll('input[type="date"], input[type="text"], input'));
      break;
    case 'textarea':
      candidates = Array.from(targetContainer.querySelectorAll('textarea'));
      break;
    default:
      candidates = Array.from(targetContainer.querySelectorAll('input[type="text"], input:not([type]), input, textarea'));
      break;
  }

  return (candidates[index] || candidates[0] || null) as HTMLElement;
}

function findQuestionContainer(title: string): Element | null {
  const containers = Array.from(document.querySelectorAll(
    '[data-automation-id="questionItem"], [role="listitem"], .office-form-question'
  ));
  let targetContainer = containers.find(c => {
    const titleEl = c.querySelector(
      '[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]'
    );
    const containerTitle = titleEl?.textContent?.trim().replace(/\*$/, '').trim() || '';
    return title.startsWith(containerTitle);
  }) || null;

  if (!targetContainer) return null;

  if (title.includes(' - ')) {
    const subTitle = title.split(' - ').slice(1).join(' - ').trim();
    const rows = Array.from(targetContainer.querySelectorAll('.office-form-likert-row, [role="row"], [role="radiogroup"]'));
    const targetRow = rows.find(r => {
      const rowHeader = r.querySelector('.office-form-likert-row-label, [role="rowheader"], td:first-child');
      const headerText = rowHeader?.textContent?.trim() || '';
      if (headerText === subTitle) return true;
      if (r.getAttribute('aria-label')?.trim() === subTitle) return true;
      
      const firstRadio = r.querySelector('[role="radio"], input[type="radio"]');
      if (firstRadio) {
          const ariaLabel = firstRadio.getAttribute('aria-label') || '';
          if (ariaLabel.startsWith(subTitle)) return true;
      }
      return false;
    });
    if (targetRow) return targetRow;
  }

  return targetContainer;
}

// ─── Fill a single form ─────────────────────────────────────────────

async function fillForm(recipe: FormRecipe, minDelay: number, maxDelay: number) {
  let currentSeed = entropy.getSeed();
  DataGenerator.generatePersona(currentSeed);

  // Group fields by question title to avoid duplicate processing
  const questionGroups = new Map<string, FormField[]>();
  for (const field of recipe.fields) {
    if (!field.enabled) continue;
    const existing = questionGroups.get(field.title) || [];
    existing.push(field);
    questionGroups.set(field.title, existing);
  }

  // ── Async AI Prefetch: generate all text answers in parallel ──
  const aiAnswers = new Map<string, Promise<string>>();
  for (const [title, fields] of questionGroups) {
    const first = fields[0];
    if ((first.type === 'text' || first.type === 'textarea') && first.useAI) {
      const fieldSeed = currentSeed + title.length * 0.001;
      aiAnswers.set(title, DataGenerator.generateAnswer(first, fieldSeed));
    }
  }

  for (const [title, fields] of questionGroups) {
    if (automationStopped) break;

    const firstField = fields[0];
    log('info', `Filling: "${title}" (${firstField.type})`);

    try {
      if (firstField.type === 'text' || firstField.type === 'textarea') {
        const element = await findElementByRobustSelector(firstField.id);
        if (!element) {
          log('warn', `Field not found: "${title}"`);
          continue;
        }
        // Use prefetched AI answer if available, else generate now
        const answer = aiAnswers.has(title) 
          ? await aiAnswers.get(title)! 
          : await DataGenerator.generateAnswer(firstField, currentSeed);
        entropy.feed(answer);
        currentSeed = entropy.getSeed();
        await Humanizer.simulateTyping(element as HTMLInputElement, answer);

      } else if (firstField.type === 'radio' || firstField.type === 'likert') {
        const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
        entropy.feed(answer);
        currentSeed = entropy.getSeed();
        const optionIndex = parseInt(answer) || 0;
        const targetField = fields[optionIndex] || fields[Math.floor(Math.random() * fields.length)];
        const element = await findElementByRobustSelector(targetField.id);
        if (element) {
          await Humanizer.simulateMouseClick(element);
        } else {
          log('warn', `${firstField.type} option not found for: "${title}"`);
        }

      } else if (firstField.type === 'checkbox') {
        const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
        entropy.feed(answer);
        currentSeed = entropy.getSeed();
        const indices = answer.split(',').map(Number);
        for (const idx of indices) {
          const targetField = fields[idx] || fields[0];
          const element = await findElementByRobustSelector(targetField.id);
          if (element) {
            await Humanizer.simulateMouseClick(element);
            await Humanizer.sleep(100, 300);
          }
        }

      } else if (firstField.type === 'dropdown') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
          entropy.feed(answer);
          currentSeed = entropy.getSeed();
          const optionIndex = parseInt(answer) || 0;
          await Humanizer.simulateDropdownSelect(container, optionIndex);
        }

      } else if (firstField.type === 'rating') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
          entropy.feed(answer);
          currentSeed = entropy.getSeed();
          const ratingIndex = parseInt(answer) || 0;
          await Humanizer.simulateRating(container, ratingIndex);
        }

      } else if (firstField.type === 'date') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
          entropy.feed(answer);
          currentSeed = entropy.getSeed();
          await Humanizer.simulateDateInput(container, answer);
        }

      } else if (firstField.type === 'ranking') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, currentSeed);
          entropy.feed(answer);
          currentSeed = entropy.getSeed();
          const order = answer.split(',').map(Number);
          await Humanizer.simulateRanking(container, order);
        }

      } else if (firstField.type === 'file') {
        log('warn', `Skipping file upload: "${title}"`);
        continue;
      }

      // Pause between fields
      await Humanizer.sleep(minDelay, maxDelay);

    } catch (err: any) {
      log('error', `Error filling "${title}": ${err.message}`);
    }
  }
}

// ─── Multi-Submission Loop ──────────────────────────────────────────

async function runAutomationLoop(recipe: FormRecipe, totalSubmissions: number, minDelay: number, maxDelay: number) {
  if (automationRunning) {
    log('warn', 'Automation already running');
    return;
  }

  automationRunning = true;
  automationStopped = false;
  let successCount = 0;
  let failureCount = 0;
  const fastMode = Humanizer.entropyDisabled;

  log('info', `Starting automation: ${totalSubmissions} submissions${fastMode ? ' (FAST MODE)' : ''}`);

  for (let i = 0; i < totalSubmissions; i++) {
    if (automationStopped) {
      log('warn', `Automation stopped by user at submission ${i + 1}`);
      break;
    }

    const submissionNum = i + 1;
    log('info', `──── Submission ${submissionNum}/${totalSubmissions} ────`);

    // Report progress directly to storage
    await updateProgress({
      currentSubmission: successCount + failureCount,
      successCount,
      failureCount,
      status: 'filling',
    });

    try {
      // If we're on the "Thank You" page, click "Submit another response"
      const isThankYou = await detectThankYouPage();
      if (isThankYou) {
        log('info', 'On "Thank You" page. Clicking "Submit another response"...');
        const clicked = await clickSubmitAnother();
        if (!clicked) {
          log('warn', 'Could not find "Submit another response". Reloading...');
          window.location.href = recipe.url || window.location.href;
          await waitMs(fastMode ? 2000 : 4000);
        }
        await waitForFormReady();
      }

      let pageComplete = false;
      while (!pageComplete && !automationStopped) {
        // Fill what's on the current page
        await fillForm(recipe, minDelay, maxDelay);
        if (automationStopped) break;

        // Check for "Next" vs "Submit"
        const nextBtn = (
          document.querySelector('button[data-automation-id="nextButton"]') ||
          Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Next'))
        ) as HTMLElement | null;

        const submitBtn = (
          document.querySelector('button[data-automation-id="submitButton"]') ||
          document.querySelector('.office-form-bottom-button') ||
          Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Submit'))
        ) as HTMLElement | null;

        if (nextBtn && (!submitBtn || nextBtn.offsetParent !== null)) {
          log('info', 'Multi-step: Clicking Next...');
          await Humanizer.simulateMouseClick(nextBtn);
          await waitMs(1000); // Wait for validation to trigger

          // CHECK FOR ERRORS
          const errors = await detectErrors();
          if (errors.length > 0) {
            log('warn', `Validation errors found: ${errors.join(', ')}`);
            log('info', 'Attempting emergency refill of missed fields...');
            await fillForm(recipe, minDelay, maxDelay);
            await waitMs(500);
            await Humanizer.simulateMouseClick(nextBtn);
            await waitMs(fastMode ? 800 : 2000);
          } else {
            await waitMs(fastMode ? 800 : 2000);
          }
          await waitForFormReady();
        } else {
          pageComplete = true;
        }
      }

      if (automationStopped) break;

      // Final Submit
      log('info', 'Clicking Submit...');
      await updateProgress({
        currentSubmission: successCount + failureCount,
        successCount,
        failureCount,
        status: 'submitting',
      });

      const submitted = await Humanizer.findAndClickSubmit();
      if (submitted) {
        // Wait a moment for validation errors to potentially appear
        await waitMs(1500);
        const errors = await detectErrors();
        
        if (errors.length > 0) {
          log('error', `Submission failed due to validation: ${errors.join(' | ')}`);
          failureCount++;
          // Optional: Try one emergency refill pass and click submit again?
          // For now, we'll just log it as a failure to avoid infinite loops
        } else {
          successCount++;
          log('success', `Submission ${submissionNum} completed`);
        }

        await updateProgress({
          currentSubmission: successCount + failureCount,
          successCount,
          failureCount,
          status: 'waiting',
        });

        // If more submissions remain, wait for thank-you page then restart
        if (submissionNum < totalSubmissions && !automationStopped) {
          log('info', 'Waiting for confirmation page...');
          await waitForThankYouPage(fastMode ? 5000 : 10000);
          
          log('info', 'Clicking "Submit another response"...');
          const clicked = await clickSubmitAnother();
          if (!clicked) {
            log('warn', '"Submit another response" not found. Navigating to form URL...');
            window.location.href = recipe.url || window.location.href;
            await waitMs(fastMode ? 2000 : 5000);
          }

          // Wait for form to be ready
          await waitForFormReady();
          
          // Brief pause between submissions
          await waitMs(fastMode ? 300 : 1500);
        }
      } else {
        failureCount++;
        log('error', `Submit button not found for submission ${submissionNum}`);
        await updateProgress({
          currentSubmission: successCount + failureCount,
          successCount,
          failureCount,
          status: 'waiting',
        });
      }

    } catch (err: any) {
      failureCount++;
      log('error', `Submission ${submissionNum} failed: ${err.message}`);
      await updateProgress({
        currentSubmission: successCount + failureCount,
        successCount,
        failureCount,
        status: 'waiting',
      });

      // Try to recover
      if (submissionNum < totalSubmissions && !automationStopped) {
        log('info', 'Recovery: navigating to form URL...');
        window.location.href = recipe.url || window.location.href;
        await waitMs(fastMode ? 3000 : 6000);
        await waitForFormReady();
      }
    }
  }

  automationRunning = false;

  const finalStatus = automationStopped ? 'paused' : 'done';
  log('success', `Automation complete: ${successCount} succeeded, ${failureCount} failed`);

  await updateProgress({
    currentSubmission: successCount + failureCount,
    successCount,
    failureCount,
    status: finalStatus,
  });
}

// ── Helper: fixed-time wait (not affected by entropyDisabled) ──
function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Detect if we're on the Thank You page ──
async function detectThankYouPage(): Promise<boolean> {
  return !!(
    document.querySelector('[data-automation-id="thankYouMessage"]') ||
    document.querySelector('[class*="thank"]') ||
    Array.from(document.querySelectorAll('div, span')).find(
      el => el.textContent?.includes('Your response was submitted') || 
            el.textContent?.includes('Thank you!')
    )
  );
}

// ── Wait for Thank You page to appear ──
async function waitForThankYouPage(maxWait = 10000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    if (await detectThankYouPage()) return;
    await waitMs(300);
  }
  log('warn', 'Thank you page not detected within timeout');
}

// ── Click "Submit another response" with robust selectors ──
async function clickSubmitAnother(): Promise<boolean> {
  // Wait a moment for the page to render
  await waitMs(500);

  const link = (
    document.querySelector('[data-automation-id="submitAnother"]') ||
    document.querySelector('a[data-automation-id="submitAnotherResponse"]') ||
    document.querySelector('.office-form-submit-another-response') ||
    Array.from(document.querySelectorAll('a, button, [role="link"], [role="button"], span')).find(
      el => {
        const text = el.textContent?.toLowerCase() || '';
        return text.includes('submit another response') || text.includes('another response');
      }
    )
  ) as HTMLElement | null;

  if (link) {
    link.click();
    // Wait for navigation/reload
    await waitMs(2000);
    return true;
  }
  return false;
}

/**
 * Wait for the form to be ready (DOM loaded, question containers present).
 */
async function waitForFormReady(maxWait = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const containers = document.querySelectorAll(
      '[data-automation-id="questionItem"], [role="listitem"], .office-form-question, [data-automation-id="sectionTitle"]'
    );
    if (containers.length > 0) {
      await Humanizer.sleep(200, 400); // Faster buffer
      return;
    }
    await Humanizer.sleep(200, 300); // Faster poll
  }
  log('warn', 'Form took too long to load — proceeding anyway');
}
/**
 * Detect validation errors on the current page.
 */
async function detectErrors(): Promise<string[]> {
  const errors: string[] = [];
  
  // 1. Question-level errors (missing required, etc)
  const questionErrors = document.querySelectorAll('[data-automation-id="validationError"], .office-form-question-error');
  questionErrors.forEach(el => {
    const text = el.textContent?.trim();
    if (text) {
      // Find parent question title to give better context
      const container = el.closest('[data-automation-id="questionItem"], .office-form-question');
      const titleEl = container?.querySelector('[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]');
      const title = titleEl?.textContent?.trim().replace(/^\d+\.\s*/, '').replace(/\*$/, '').trim() || 'Question';
      errors.push(`${title}: ${text}`);
    }
  });

  // 2. Global submit error block
  const globalError = document.querySelector('[data-automation-id="submitError"], .office-form-bottom-error');
  if (globalError) {
    const text = globalError.textContent?.trim();
    if (text && !errors.some(e => text.includes(e.split(': ')[1]))) {
      errors.push(`Global Error: ${text}`);
    }
  }

  // 3. Fallback: check for elements with red color or alert roles that might be errors
  if (errors.length === 0) {
    const alerts = document.querySelectorAll('[role="alert"]');
    alerts.forEach(al => {
      const text = al.textContent?.trim();
      if (text && (text.includes('required') || text.includes('must be') || text.includes('error'))) {
        errors.push(`Alert: ${text}`);
      }
    });
  }

  return errors;
}
