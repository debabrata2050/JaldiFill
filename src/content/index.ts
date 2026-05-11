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

// ─── Message Handler ─────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: any, _sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {

  if (message.type === 'SCAN_FORM') {
    log('info', 'Starting automatic form scan...');
    // Wait a moment for any lazy-loaded content
    setTimeout(() => {
      const fields = scanner.scan();
      const recipe: FormRecipe = { url: window.location.href, fields };
      log('success', `Scan complete: ${fields.length} fields detected`);
      sendResponse({ success: true, recipe });
    }, 1500);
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
    runAutomationLoop(message.recipe, message.totalSubmissions || 1)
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

  return false;
});

// ─── Robust Element Finder ──────────────────────────────────────────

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
  const targetContainer = containers.find(c => {
    const titleEl = c.querySelector(
      '[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]'
    );
    return titleEl?.textContent?.trim().replace(/\*$/, '').trim() === title.trim();
  });

  if (!targetContainer) return null;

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
  return containers.find(c => {
    const titleEl = c.querySelector(
      '[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]'
    );
    return titleEl?.textContent?.trim().replace(/\*$/, '').trim() === title.trim();
  }) || null;
}

// ─── Fill a single form ─────────────────────────────────────────────

async function fillForm(recipe: FormRecipe) {
  const seed = entropy.getSeed();
  DataGenerator.generatePersona(seed);

  // Group fields by question title to avoid duplicate processing
  const questionGroups = new Map<string, FormField[]>();
  for (const field of recipe.fields) {
    if (!field.enabled) continue;
    const existing = questionGroups.get(field.title) || [];
    existing.push(field);
    questionGroups.set(field.title, existing);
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
        const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
        await Humanizer.simulateTyping(element as HTMLInputElement, answer);

      } else if (firstField.type === 'radio') {
        // Pick a random option from the available radio buttons
        const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
        const optionIndex = parseInt(answer) || 0;
        const targetField = fields[optionIndex] || fields[Math.floor(Math.random() * fields.length)];
        const element = await findElementByRobustSelector(targetField.id);
        if (element) {
          await Humanizer.simulateMouseClick(element);
        } else {
          log('warn', `Radio option not found for: "${title}"`);
        }

      } else if (firstField.type === 'checkbox') {
        // Select random checkboxes
        const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
        const indices = answer.split(',').map(Number);
        for (const idx of indices) {
          const targetField = fields[idx] || fields[0];
          const element = await findElementByRobustSelector(targetField.id);
          if (element) {
            await Humanizer.simulateMouseClick(element);
            await Humanizer.sleep(200, 500);
          }
        }

      } else if (firstField.type === 'dropdown') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
          const optionIndex = parseInt(answer) || 0;
          await Humanizer.simulateDropdownSelect(container, optionIndex);
        }

      } else if (firstField.type === 'rating') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
          const ratingIndex = parseInt(answer) || 0;
          await Humanizer.simulateRating(container, ratingIndex);
        }

      } else if (firstField.type === 'date') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
          await Humanizer.simulateDateInput(container, answer);
        }

      } else if (firstField.type === 'ranking') {
        const container = findQuestionContainer(title);
        if (container) {
          const answer = await DataGenerator.generateAnswer(firstField, seed + Math.random());
          const order = answer.split(',').map(Number);
          await Humanizer.simulateRanking(container, order);
        }

      } else if (firstField.type === 'file') {
        log('warn', `Skipping file upload: "${title}"`);
        continue;
      }

      // Randomized pause between fields
      await Humanizer.sleep(400, 1200);

    } catch (err: any) {
      log('error', `Error filling "${title}": ${err.message}`);
    }
  }
}

// ─── Multi-Submission Loop ──────────────────────────────────────────

async function runAutomationLoop(recipe: FormRecipe, totalSubmissions: number) {
  if (automationRunning) {
    log('warn', 'Automation already running');
    return;
  }

  automationRunning = true;
  automationStopped = false;
  let successCount = 0;
  let failureCount = 0;

  log('info', `Starting automation: ${totalSubmissions} submissions`);

  for (let i = 0; i < totalSubmissions; i++) {
    if (automationStopped) {
      log('warn', `Automation stopped by user at submission ${i + 1}`);
      break;
    }

    const submissionNum = i + 1;
    log('info', `──── Submission ${submissionNum}/${totalSubmissions} ────`);

    // Report progress
    chrome.runtime.sendMessage({
      type: 'UPDATE_PROGRESS',
      currentSubmission: submissionNum,
      successCount,
      failureCount,
      status: 'filling',
    }).catch(() => {});

    try {
      // Wait for form to be fully loaded
      await waitForFormReady();

      // Fill the form
      await fillForm(recipe);

      if (automationStopped) break;

      // Submit
      log('info', 'Clicking submit button...');
      chrome.runtime.sendMessage({
        type: 'UPDATE_PROGRESS',
        currentSubmission: submissionNum,
        successCount,
        failureCount,
        status: 'submitting',
      }).catch(() => {});

      const submitted = await Humanizer.findAndClickSubmit();
      if (submitted) {
        successCount++;
        log('success', `Submission ${submissionNum} completed`);

        // Update progress
        chrome.runtime.sendMessage({
          type: 'UPDATE_PROGRESS',
          currentSubmission: submissionNum,
          successCount,
          failureCount,
          status: 'waiting',
        }).catch(() => {});

        // If more submissions remain, click "Submit another response"
        if (submissionNum < totalSubmissions && !automationStopped) {
          log('info', 'Looking for "Submit another response" link...');
          const reloaded = await Humanizer.findAndClickSubmitAnother();
          if (!reloaded) {
            log('warn', '"Submit another response" not found. Reloading page...');
            window.location.reload();
            await Humanizer.sleep(3000, 6000);
          }

          // Randomized delay between submissions (5-15 seconds for human-like behavior)
          const delay = 5000 + Math.floor(Math.random() * 10000);
          log('info', `Waiting ${Math.ceil(delay / 1000)}s before next submission...`);
          await Humanizer.sleep(delay, delay + 2000);
        }
      } else {
        failureCount++;
        log('error', `Submit button not found for submission ${submissionNum}`);
      }

    } catch (err: any) {
      failureCount++;
      log('error', `Submission ${submissionNum} failed: ${err.message}`);

      // Try to recover by reloading
      if (submissionNum < totalSubmissions && !automationStopped) {
        log('info', 'Attempting recovery by reloading...');
        window.location.reload();
        await Humanizer.sleep(5000, 8000);
      }
    }
  }

  automationRunning = false;

  const finalStatus = automationStopped ? 'paused' : 'done';
  log('success', `Automation complete: ${successCount} succeeded, ${failureCount} failed`);

  chrome.runtime.sendMessage({
    type: 'UPDATE_PROGRESS',
    currentSubmission: successCount + failureCount,
    successCount,
    failureCount,
    status: finalStatus,
  }).catch(() => {});
}

/**
 * Wait for the form to be ready (DOM loaded, question containers present).
 */
async function waitForFormReady(maxWait = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const containers = document.querySelectorAll(
      '[data-automation-id="questionItem"], [role="listitem"], .office-form-question'
    );
    if (containers.length > 0) {
      await Humanizer.sleep(500, 1000); // Extra buffer
      return;
    }
    await Humanizer.sleep(500, 1000);
  }
  log('warn', 'Form took too long to load — proceeding anyway');
}
