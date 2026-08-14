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
    const current = (data?.config as Record<string, any>) || {};
    await chrome.storage.local.set({ config: { ...current, ...update } });
  } catch (e) {
    console.warn('[Progress] Storage write failed:', e);
  }
}

// ─── Message Handler ─────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message: any, _sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => {

  if (message.type === 'SCAN_FORM') {
    log('info', 'Scanning for questions...');
    (async () => {
      try {
        const clickedStart = scanner.checkAndClickStartPage();
        if (clickedStart) {
          log('info', 'Clicked "Start now", loading questions...');
          await waitMs(1000);
          await waitForFormReady(5000);
        } else {
          await waitMs(300);
        }

        const existingFields = message.recipe?.fields || [];
        const prevCount = existingFields.length;
        const fields = scanner.scan(existingFields);
        const addedCount = Math.max(0, fields.length - prevCount);
        const recipe: FormRecipe = { 
          url: message.recipe?.url || window.location.href, 
          fields 
        };
        if (addedCount > 0) {
          log('success', `Scan complete: +${addedCount} new question(s) appended (${fields.length} total in memory)`);
        } else {
          log('info', `Scan complete: questions synced (${fields.length} total in memory)`);
        }
        sendResponse({ success: true, recipe });
      } catch (err: any) {
        log('error', `Scan error: ${err.message}`);
        sendResponse({ error: err.message });
      }
    })();
    return true;
  }

  if (message.type === 'START_RECORDING') {
    analyzer.startRecording();
    sendResponse({ success: true });
    return true;
  }

  if (message.type === 'STOP_RECORDING') {
    const newlyRecorded = analyzer.stopRecording();
    const existingFields = message.recipe?.fields || [];
    const fields = [...existingFields];
    for (const f of newlyRecorded) {
      const idx = fields.findIndex(item => item.title.trim().toLowerCase() === f.title.trim().toLowerCase());
      if (idx !== -1) {
        fields[idx] = { ...fields[idx], ...f };
      } else {
        fields.push(f);
      }
    }
    const recipe: FormRecipe = { 
      url: message.recipe?.url || window.location.href, 
      fields 
    };
    log('success', `Recording saved: ${fields.length} total question(s) in memory`);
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
    const minDelay = message.minDelay || 300;
    const maxDelay = message.maxDelay || 800;
    Humanizer.entropyDisabled = message.disableEntropy || false;
    Humanizer.speed = message.speed || 'normal';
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
    Humanizer.speed = message.speed || 'normal';
    testQuestion(message.field)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === 'GET_ENTROPY_PROGRESS') {
    sendResponse({ progress: entropy.getProgress() });
    return true;
  }

  if (message.type === 'SET_ENTROPY_SEED') {
    if (typeof message.seed === 'number') {
      entropy.setSeed(message.seed);
    }
    sendResponse({ success: true });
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
      const element = await findElementForQuestion(field, 0);
      if (!element) throw new Error('Element not found');
      const answer = await DataGenerator.generateAnswer(field, currentSeed);
      entropy.feed(answer);
      currentSeed = entropy.getSeed();
      await Humanizer.simulateTyping(element as HTMLInputElement, answer);
    } else if (field.type === 'radio' || field.type === 'likert') {
      const answer = await DataGenerator.generateAnswer(field, currentSeed);
      let optIdx = parseInt(answer, 10);
      if (isNaN(optIdx) && field.options) {
        const matched = field.options.findIndex(o => o.trim().toLowerCase() === answer.trim().toLowerCase());
        optIdx = matched !== -1 ? matched : (field.optionIndex ?? 0);
      }
      const targetOpt = !isNaN(optIdx) ? optIdx : (field.optionIndex ?? 0);
      const element = await findElementForQuestion(field, targetOpt);
      if (element) {
        entropy.feed(answer);
        currentSeed = entropy.getSeed();
        await Humanizer.simulateMouseClick(element);
      } else throw new Error(`${field.type} option not found`);
    } else if (field.type === 'checkbox') {
      const answer = await DataGenerator.generateAnswer(field, currentSeed);
      const indices = answer.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
      if (indices.length > 0) {
        for (const idx of indices) {
          const element = await findElementForQuestion(field, idx);
          if (element) {
            await Humanizer.simulateMouseClick(element);
            await Humanizer.sleep(100, 250);
          }
        }
      } else {
        const element = await findElementForQuestion(field, 0);
        if (element) await Humanizer.simulateMouseClick(element);
        else throw new Error('Checkbox not found');
      }
    } else if (field.type === 'dropdown') {
      const container = findQuestionContainer(field.title, field.id || field.questionId);
      if (container) {
        const answer = await DataGenerator.generateAnswer(field, currentSeed);
        let optIdx = parseInt(answer, 10);
        if (isNaN(optIdx) && field.options) {
          const matched = field.options.findIndex(o => o.trim().toLowerCase() === answer.trim().toLowerCase());
          optIdx = matched !== -1 ? matched : 0;
        }
        await Humanizer.simulateDropdownSelect(container as HTMLElement, isNaN(optIdx) ? 0 : optIdx);
      } else throw new Error('Dropdown container not found');
    } else if (field.type === 'rating') {
      const container = findQuestionContainer(field.title, field.id || field.questionId);
      if (container) {
        const answer = await DataGenerator.generateAnswer(field, currentSeed);
        const ratingIdx = parseInt(answer, 10);
        await Humanizer.simulateRating(container as HTMLElement, isNaN(ratingIdx) ? 0 : ratingIdx);
      } else throw new Error('Rating not found');
    } else if (field.type === 'nps') {
      const container = findQuestionContainer(field.title, field.id || field.questionId);
      if (container) {
        const answer = await DataGenerator.generateAnswer(field, currentSeed);
        await Humanizer.simulateNPS(container as HTMLElement, answer);
      } else throw new Error('NPS container not found');
    } else if (field.type === 'date') {
      const container = findQuestionContainer(field.title, field.id || field.questionId);
      if (container) {
        let answer = await DataGenerator.generateAnswer(field, currentSeed);
        if (answer.toLowerCase() === 'today') {
          const now = new Date();
          const day = String(now.getDate()).padStart(2, '0');
          const month = String(now.getMonth() + 1).padStart(2, '0');
          const year = now.getFullYear();
          answer = `${day}/${month}/${year}`;
        }
        await Humanizer.simulateDateInput(container as HTMLElement, answer);
      } else throw new Error('Date input not found');
    } else if (field.type === 'ranking') {
      const container = findQuestionContainer(field.title, field.id || field.questionId);
      if (container) {
        const answer = await DataGenerator.generateAnswer(field, currentSeed);
        const order = answer.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
        await Humanizer.simulateRanking(container as HTMLElement, order);
      } else throw new Error('Ranking container not found');
    } else {
      log('warn', `Test not fully supported for type: ${field.type}`);
    }
  } catch (err: any) {
    log('error', `Test failed: ${err.message}`);
    throw err;
  }
}

// ─── Form Field Interaction ─────────────────────────────────────────

function findQuestionContainer(title: string, questionId?: string): Element | null {
  // 1. Exact ID match or base ID match if available
  if (questionId) {
    let el = document.getElementById(questionId);
    if (!el && questionId.includes('_')) {
      const baseId = questionId.replace(/_\d+$/, '');
      el = document.getElementById(baseId);
    }
    if (el) {
      const container = el.closest('[data-automation-id="questionItem"], [role="listitem"], .office-form-question') || el;
      if (container) return container;
    }
  }

  // 2. Query all question containers
  const containers = Array.from(document.querySelectorAll(
    '[data-automation-id="questionItem"], [role="listitem"], .office-form-question'
  ));

  const cleanSearchTitle = title.replace(/^\d+\.\s*/, '').trim().toLowerCase();

  // Match by container title
  let targetContainer = containers.find(c => {
    const cTitle = scanner.extractTitle(c).toLowerCase();
    const cTitleNoNum = cTitle.replace(/^\d+\.\s*/, '').trim();
    if (cTitle === title.toLowerCase()) return true;
    if (cTitleNoNum === cleanSearchTitle) return true;
    if (title.toLowerCase().startsWith(cTitle) || cTitle.startsWith(title.toLowerCase())) return true;
    return false;
  }) || null;

  // 3. Fallback: match by ordinal number e.g. "1."
  if (!targetContainer) {
    const match = title.match(/^(\d+)\./);
    if (match) {
      const ord = match[1] + '.';
      targetContainer = containers.find(c => {
        const ordEl = c.querySelector('[data-automation-id="questionOrdinal"], .-hY-219, .-hY-221');
        return ordEl?.textContent?.trim() === ord;
      }) || null;
    }
  }

  if (!targetContainer) return null;

  // Likert sub-row matching
  if (title.includes(' - ')) {
    const subTitle = title.split(' - ').slice(1).join(' - ').trim().toLowerCase();
    const rows = Array.from(targetContainer.querySelectorAll(
      '[data-automation-id="likerTableTr"], .office-form-likert-row, [role="row"], [role="radiogroup"]'
    ));
    const targetRow = rows.find(r => {
      const statementEl = r.querySelector('[data-automation-id="likerStatementTd"], .office-form-likert-row-label, th');
      const stText = statementEl?.textContent?.trim().toLowerCase() || '';
      return stText === subTitle || stText.includes(subTitle);
    });
    if (targetRow) return targetRow;
  }

  return targetContainer;
}

async function findElementByRobustSelector(selector: string): Promise<HTMLElement | null> {
  if (!selector.startsWith('ROBUST|')) {
    return document.querySelector(selector) as HTMLElement;
  }

  const parts = selector.split('|');
  const title = parts[1];
  const type = parts[2];
  const indexStr = parts[3];
  const index = parseInt(indexStr) || 0;

  const targetContainer = findQuestionContainer(title);
  if (!targetContainer) return null;

  // If Likert sub-row
  if (type === 'likert' && title.includes(' - ')) {
    const subTitle = title.split(' - ').slice(1).join(' - ').trim().toLowerCase();
    const rows = Array.from(targetContainer.querySelectorAll(
      '[data-automation-id="likerTableTr"], tr[role="radiogroup"]'
    ));
    const row = rows.find(r => {
      const stEl = r.querySelector('[data-automation-id="likerStatementTd"], th');
      return stEl?.textContent?.trim().toLowerCase().includes(subTitle);
    }) || targetContainer;
    const radios = Array.from(row.querySelectorAll(
      '[data-automation-id="likerRadioTd"] label, [data-automation-id="likerRadioTd"] input, [role="radio"], input[type="radio"]'
    ));
    return (radios[index] || radios[0] || null) as HTMLElement;
  }

  // Find candidate based on type
  let candidates: Element[];
  switch (type) {
    case 'radio':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="choiceItem"] label, [data-automation-id="radio"], [role="radio"], input[type="radio"]'
      ));
      break;
    case 'checkbox':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="choiceItem"] label, [data-automation-id="checkbox"], [role="checkbox"], input[type="checkbox"]'
      ));
      break;
    case 'dropdown':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[role="combobox"], select, [data-automation-id="dropdownTitle"], .office-form-dropdown'
      ));
      break;
    case 'rating':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[aria-label*="Star"], [data-automation-id="ratingItem"], [role="radio"][aria-posinset], .office-form-rating-item, button[aria-label]'
      ));
      break;
    case 'nps':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="npsCell"] label, [data-automation-id="npsCell"] input, input[name*="nps-"]'
      ));
      break;
    case 'ranking':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="rankingItemContent"], .rank-item, [data-automation-id="rankingItem"]'
      ));
      break;
    case 'date':
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="dateContainer"] input, input[aria-label="Date picker"], .ms-DatePicker input, input[type="date"], input[type="text"], input'
      ));
      break;
    case 'textarea':
      candidates = Array.from(targetContainer.querySelectorAll(
        'textarea, [data-automation-id="textInput"]'
      ));
      break;
    default:
      candidates = Array.from(targetContainer.querySelectorAll(
        '[data-automation-id="textInput"], input[type="text"], input:not([type]), input, textarea'
      ));
      break;
  }

  return (candidates[index] || candidates[0] || null) as HTMLElement;
}

async function findElementForQuestion(field: FormField, optionIndex: number = 0): Promise<HTMLElement | null> {
  const container = findQuestionContainer(field.title, field.id || field.questionId);
  if (!container) {
    return findElementByRobustSelector(`ROBUST|${field.title}|${field.type}|${optionIndex}`);
  }

  // If Likert sub-row
  if (field.type === 'likert') {
    const subTitle = field.title.includes(' - ') 
      ? field.title.split(' - ').slice(1).join(' - ').trim().toLowerCase()
      : field.title.trim().toLowerCase();

    const rows = Array.from(container.querySelectorAll(
      '[data-automation-id="likerTableTr"], tr[role="radiogroup"], .office-form-likert-row'
    ));

    // Try finding row by matching statement text or by id suffix (e.g. _1, _2)
    let targetRow = rows.find(r => {
      const stEl = r.querySelector('[data-automation-id="likerStatementTd"], .office-form-likert-row-label, th');
      const stText = stEl?.textContent?.trim().toLowerCase() || '';
      return stText === subTitle || stText.includes(subTitle) || subTitle.includes(stText);
    });

    if (!targetRow && field.id && field.id.includes('_')) {
      const rowSuffix = parseInt(field.id.split('_').pop() || '0', 10);
      if (rowSuffix > 0 && rowSuffix <= rows.length) {
        targetRow = rows[rowSuffix - 1];
      }
    }

    const row = targetRow || container;
    const radios = Array.from(row.querySelectorAll(
      '[data-automation-id="likerRadioTd"] label, [data-automation-id="likerRadioTd"] input, [role="radio"], input[type="radio"]'
    ));
    return (radios[optionIndex] || radios[0] || null) as HTMLElement;
  }

  switch (field.type) {
    case 'radio': {
      const candidates = Array.from(container.querySelectorAll(
        '[data-automation-id="choiceItem"] label, [data-automation-id="choiceItem"], [data-automation-id="radio"], [role="radio"], input[type="radio"], .office-form-question-choice-item label'
      ));
      return (candidates[optionIndex] || candidates[0] || null) as HTMLElement;
    }
    case 'checkbox': {
      const candidates = Array.from(container.querySelectorAll(
        '[data-automation-id="choiceItem"] label, [data-automation-id="checkbox"], [role="checkbox"], input[type="checkbox"]'
      ));
      return (candidates[optionIndex] || candidates[0] || null) as HTMLElement;
    }
    case 'dropdown': {
      const select = container.querySelector('[role="combobox"], select, [data-automation-id="dropdownTitle"], .office-form-dropdown');
      return select as HTMLElement;
    }
    case 'rating': {
      const candidates = Array.from(container.querySelectorAll(
        '[aria-label*="Star"], [data-automation-id="ratingItem"], [role="radio"][aria-posinset], .office-form-rating-item, button[aria-label]'
      ));
      return (candidates[optionIndex] || candidates[0] || null) as HTMLElement;
    }
    case 'nps': {
      const candidates = Array.from(container.querySelectorAll(
        '[data-automation-id="npsCell"] label, [data-automation-id="npsCell"] input, input[name*="nps-"]'
      ));
      return (candidates[optionIndex] || candidates[0] || null) as HTMLElement;
    }
    case 'ranking': {
      return container as HTMLElement;
    }
    case 'date': {
      const input = container.querySelector(
        '[data-automation-id="dateContainer"] input, input[aria-label="Date picker"], .ms-DatePicker input, input[type="date"], input[type="text"], input'
      );
      return input as HTMLElement;
    }
    case 'textarea': {
      const ta = container.querySelector('textarea, [data-automation-id="textInput"]');
      return ta as HTMLElement;
    }
    default: {
      const input = container.querySelector(
        '[data-automation-id="textInput"], input[type="text"], input:not([type]), input, textarea'
      );
      return input as HTMLElement;
    }
  }
}

// ─── Question Filling Logic ─────────────────────────────────────────

function isQuestionAnswered(container: Element): boolean {
  // Likert
  const likertRows = Array.from(container.querySelectorAll(
    '[data-automation-id="likerTableTr"], tr[role="radiogroup"], .office-form-likert-row'
  ));
  if (likertRows.length > 0) {
    return likertRows.every(row => {
      const checked = row.querySelector('input[type="radio"]:checked, [role="radio"][aria-checked="true"]');
      return !!checked;
    });
  }

  // Radio buttons / Checkboxes
  const checked = container.querySelectorAll(
    'input[type="radio"]:checked, input[type="checkbox"]:checked, [role="radio"][aria-checked="true"], [role="checkbox"][aria-checked="true"], [data-automation-id="choiceItem"] [aria-checked="true"]'
  );
  if (checked.length > 0) return true;

  // Dropdown
  const select = container.querySelector('select') as HTMLSelectElement | null;
  if (select && select.selectedIndex > 0) return true;

  const dropdownText = container.querySelector('.office-form-dropdown, [role="combobox"]');
  if (dropdownText && dropdownText.textContent?.trim() && !dropdownText.textContent.includes('Select your answer') && !dropdownText.textContent.includes('Choose')) {
    return true;
  }

  // Text / Textarea
  const textInput = container.querySelector(
    '[data-automation-id="textInput"], textarea, input[type="text"], input:not([type])'
  ) as HTMLInputElement | HTMLTextAreaElement | null;
  if (textInput) {
    return (textInput.value || '').trim().length > 0;
  }

  // Rating
  const ratingItems = Array.from(container.querySelectorAll('[aria-checked="true"], [aria-pressed="true"], .office-form-rating-item-checked'));
  if (ratingItems.length > 0) return true;

  // NPS
  const npsSelected = Array.from(container.querySelectorAll('[data-automation-id="npsCell"] input:checked, [data-automation-id="npsCell"] [aria-checked="true"]'));
  if (npsSelected.length > 0) return true;

  // Date
  const dateInput = container.querySelector('[data-automation-id="dateContainer"] input, .ms-DatePicker input') as HTMLInputElement | null;
  if (dateInput) {
    return (dateInput.value || '').trim().length > 0;
  }

  return false;
}

async function fillSingleField(field: FormField, container: Element, currentSeed: number, minDelay: number, maxDelay: number) {
  if (field.type === 'text' || field.type === 'textarea') {
    const input = container.querySelector(
      '[data-automation-id="textInput"], textarea, input[type="text"], input:not([type]), input'
    ) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!input) throw new Error('Text input element not found');

    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    await Humanizer.simulateTyping(input, answer);

  } else if (field.type === 'radio') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    const optionIndex = parseInt(answer, 10);
    const targetOpt = !isNaN(optionIndex) ? optionIndex : 0;

    const choiceContainers = Array.from(container.querySelectorAll(
      '[data-automation-id="choiceItem"], .office-form-question-choice-item, .office-form-choice-item'
    ));

    let element: HTMLElement | null = null;
    if (choiceContainers.length > 0) {
      const targetChoice = choiceContainers[targetOpt] || choiceContainers[0];
      element = (targetChoice.querySelector('label, input, [role="radio"]') || targetChoice) as HTMLElement;
    } else {
      const direct = Array.from(container.querySelectorAll('label, [role="radio"], input[type="radio"]'));
      element = (direct[targetOpt] || direct[0] || null) as HTMLElement;
    }

    if (element) {
      await Humanizer.simulateMouseClick(element);
    } else {
      throw new Error(`Radio option ${targetOpt} not found`);
    }

  } else if (field.type === 'likert') {
    const rows = Array.from(container.querySelectorAll(
      '[data-automation-id="likerTableTr"], tr[role="radiogroup"], .office-form-likert-row'
    ));

    if (rows.length > 0) {
      const subTitle = field.title.includes(' - ')
        ? field.title.split(' - ').slice(1).join(' - ').trim().toLowerCase()
        : field.title.trim().toLowerCase();

      let targetRow = rows.find(r => {
        const stEl = r.querySelector('[data-automation-id="likerStatementTd"], .office-form-likert-row-label, th');
        const stText = stEl?.textContent?.trim().toLowerCase() || '';
        return stText === subTitle || stText.includes(subTitle) || subTitle.includes(stText);
      });

      if (!targetRow && field.id && field.id.includes('_')) {
        const rowSuffix = parseInt(field.id.split('_').pop() || '0', 10);
        if (rowSuffix > 0 && rowSuffix <= rows.length) targetRow = rows[rowSuffix - 1];
      }

      const row = targetRow || rows[0];
      const answer = await DataGenerator.generateAnswer(field, currentSeed);
      entropy.feed(answer);

      let optIdx = parseInt(answer, 10);
      if (isNaN(optIdx) && field.options) {
        const matched = field.options.findIndex(o => o.trim().toLowerCase() === answer.trim().toLowerCase());
        optIdx = matched !== -1 ? matched : 0;
      }
      const targetOpt = (!isNaN(optIdx) && optIdx >= 0) ? optIdx : 0;

      const cells = Array.from(row.querySelectorAll('[data-automation-id="likerRadioTd"], td'));
      let btn: HTMLElement | null = null;
      if (cells.length > 0) {
        const targetCell = cells[targetOpt] || cells[0];
        btn = (targetCell.querySelector('label, [role="radio"], input[type="radio"]') || targetCell) as HTMLElement;
      } else {
        const radios = Array.from(row.querySelectorAll('[role="radio"], input[type="radio"]'));
        btn = (radios[targetOpt] || radios[0]) as HTMLElement;
      }
      if (btn) await Humanizer.simulateMouseClick(btn);
    }

  } else if (field.type === 'checkbox') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    const indices = answer.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
    const choiceContainers = Array.from(container.querySelectorAll(
      '[data-automation-id="choiceItem"], .office-form-question-choice-item, .office-form-choice-item'
    ));

    for (const idx of (indices.length > 0 ? indices : [0])) {
      let element: HTMLElement | null = null;
      if (choiceContainers.length > 0) {
        const targetChoice = choiceContainers[idx] || choiceContainers[0];
        element = (targetChoice.querySelector('label, input, [role="checkbox"]') || targetChoice) as HTMLElement;
      } else {
        const direct = Array.from(container.querySelectorAll('label, [role="checkbox"], input[type="checkbox"]'));
        element = (direct[idx] || direct[0] || null) as HTMLElement;
      }
      if (element) {
        await Humanizer.simulateMouseClick(element);
        await waitMs(100);
      }
    }

  } else if (field.type === 'dropdown') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    let optIdx = parseInt(answer, 10);
    if (isNaN(optIdx) && field.options) {
      const matched = field.options.findIndex(o => o.trim().toLowerCase() === answer.trim().toLowerCase());
      optIdx = matched !== -1 ? matched : 0;
    }
    await Humanizer.simulateDropdownSelect(container as HTMLElement, isNaN(optIdx) ? 0 : optIdx);

  } else if (field.type === 'rating') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    const ratingIdx = parseInt(answer, 10);
    await Humanizer.simulateRating(container as HTMLElement, isNaN(ratingIdx) ? 0 : ratingIdx);

  } else if (field.type === 'nps') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    await Humanizer.simulateNPS(container as HTMLElement, answer);

  } else if (field.type === 'date') {
    let answer = await DataGenerator.generateAnswer(field, currentSeed);
    if (answer.toLowerCase() === 'today') {
      const now = new Date();
      const day = String(now.getDate()).padStart(2, '0');
      const month = String(now.getMonth() + 1).padStart(2, '0');
      const year = now.getFullYear();
      answer = `${day}/${month}/${year}`;
    }
    entropy.feed(answer);
    await Humanizer.simulateDateInput(container as HTMLElement, answer);

  } else if (field.type === 'ranking') {
    const answer = await DataGenerator.generateAnswer(field, currentSeed);
    entropy.feed(answer);
    const order = answer.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
    if (order.length > 0) {
      await Humanizer.simulateRanking(container as HTMLElement, order);
    }
  }

  await Humanizer.sleep(minDelay, maxDelay);
}

/**
 * Fill all questions currently visible on the page.
 * Handles dynamic/conditional questions that appear after answering preceding questions.
 * Validates that every question on the page is answered before allowing navigation to the next page.
 */
async function fillCurrentPage(recipe: FormRecipe, minDelay: number, maxDelay: number): Promise<boolean> {
  const maxPasses = 5; // Support up to 5 tiers of conditional branching questions on one page
  let currentSeed = entropy.getSeed();
  DataGenerator.generatePersona(currentSeed);

  for (let pass = 0; pass < maxPasses; pass++) {
    if (automationStopped) return false;

    // 1. Find all question containers currently present & visible in the DOM
    const allContainers = Array.from(document.querySelectorAll(
      '[data-automation-id="questionItem"], [role="listitem"], .office-form-question'
    )).filter(c => {
      const style = window.getComputedStyle(c);
      return style.display !== 'none' && style.visibility !== 'hidden' && (c as HTMLElement).offsetParent !== null;
    });

    if (allContainers.length === 0) {
      log('info', 'No question containers visible on current view.');
      return true;
    }

    let answeredAny = false;

    for (let i = 0; i < allContainers.length; i++) {
      if (automationStopped) return false;

      const container = allContainers[i];
      const title = scanner.extractTitle(container);
      const questionId = scanner.extractQuestionId(container) || container.id || '';

      // Check if already answered
      if (isQuestionAnswered(container)) {
        continue;
      }

      // Check if this container is a Likert Grid (multiple statement rows)
      const likertRows = Array.from(container.querySelectorAll(
        '[data-automation-id="likerTableTr"], tr[role="radiogroup"], .office-form-likert-row'
      ));

      if (likertRows.length > 0) {
        log('info', `Answering Likert Grid (${likertRows.length} statements): "${title}"`);
        const subFields = recipe.fields.filter(f =>
          f.type === 'likert' && (
            (f.id && questionId && (f.id === questionId || f.id.startsWith(questionId + '_'))) ||
            (f.questionId && questionId && (f.questionId === questionId || f.questionId.startsWith(questionId + '_'))) ||
            (title && f.title.toLowerCase().includes(title.toLowerCase()))
          )
        );

        for (let rIdx = 0; rIdx < likertRows.length; rIdx++) {
          if (automationStopped) return false;
          const row = likertRows[rIdx];
          const isRowAnswered = row.querySelector('input[type="radio"]:checked, [role="radio"][aria-checked="true"]') !== null;
          if (isRowAnswered) continue;

          const stEl = row.querySelector('[data-automation-id="likerStatementTd"], .office-form-likert-row-label, th');
          const stText = stEl?.textContent?.trim() || '';

          // Match subField
          let subField = subFields.find(f => {
            if (stText && (f.title.toLowerCase().includes(stText.toLowerCase()) || stText.toLowerCase().includes(f.title.toLowerCase()))) return true;
            if (f.id && f.id.endsWith(`_${rIdx + 1}`)) return true;
            return false;
          }) || subFields[rIdx];

          if (!subField) {
            subField = {
              id: `${questionId}_${rIdx + 1}`,
              type: 'likert',
              title: `${title} - ${stText || `Statement ${rIdx + 1}`}`,
              required: true,
              enabled: true,
              useAI: false,
            };
          }

          if (!subField.enabled) continue;

          try {
            const answer = await DataGenerator.generateAnswer(subField, currentSeed + rIdx * 0.17);
            entropy.feed(answer);

            const cells = Array.from(row.querySelectorAll('[data-automation-id="likerRadioTd"], td'));
            let optIdx = parseInt(answer, 10);
            if (isNaN(optIdx) && subField.options) {
              const matched = subField.options.findIndex(o => o.trim().toLowerCase() === answer.trim().toLowerCase());
              optIdx = matched !== -1 ? matched : 0;
            }
            const targetOpt = (!isNaN(optIdx) && optIdx >= 0) ? optIdx : 0;

            let clickTarget: HTMLElement | null = null;
            if (cells.length > 0) {
              const targetCell = cells[targetOpt] || cells[0];
              clickTarget = (targetCell.querySelector('label, [role="radio"], input[type="radio"]') || targetCell) as HTMLElement;
            } else {
              const radios = Array.from(row.querySelectorAll('[role="radio"], input[type="radio"]'));
              clickTarget = (radios[targetOpt] || radios[0] || null) as HTMLElement;
            }

            if (clickTarget) {
              await Humanizer.simulateMouseClick(clickTarget);
              answeredAny = true;
              await waitMs(Humanizer.entropyDisabled ? 20 : 75);
            }
          } catch (err: any) {
            log('warn', `Failed filling Likert statement ${rIdx + 1}: ${err.message}`);
          }
        }
        await Humanizer.sleep(minDelay, maxDelay);
        continue;
      }

      // Standard single-question handling
      let field = recipe.fields.find(f => 
        (f.id && questionId && f.id === questionId) ||
        (f.questionId && questionId && f.questionId === questionId) ||
        (title && f.title.toLowerCase().trim() === title.toLowerCase().trim()) ||
        (title && f.title.toLowerCase().includes(title.toLowerCase())) ||
        (title && title.toLowerCase().includes(f.title.toLowerCase()))
      );

      // If not found in pre-scanned recipe, dynamically analyze this field on the fly
      if (!field) {
        log('info', `Dynamic question detected: "${title || `Question ${i + 1}`}"`);
        const detected = scanner.analyzeContainer(container, i);
        field = detected[0];
      }

      if (!field || !field.enabled) continue;

      log('info', `Answering: "${field.title}" (${field.type})`);

      try {
        await fillSingleField(field, container, currentSeed, minDelay, maxDelay);
        answeredAny = true;
        await waitMs(150); // allow dynamic conditional questions to render in DOM
      } catch (err: any) {
        log('warn', `Failed filling "${field.title}": ${err.message}`);
      }
    }

    // Check if any unanswered questions remain on the page
    const remainingUnanswered = allContainers.filter(c => !isQuestionAnswered(c));
    if (remainingUnanswered.length === 0) {
      log('success', `All ${allContainers.length} question(s) on current page answered.`);
      break;
    }

    if (!answeredAny) {
      log('warn', `${remainingUnanswered.length} question(s) on current page could not be answered automatically.`);
      break;
    }
  }

  return true;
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
      // 1. Check if on Landing Page ("Start now")
      const isStartPage = scanner.checkAndClickStartPage();
      if (isStartPage) {
        log('info', 'Clicked "Start now" on cover page...');
        await waitMs(fastMode ? 800 : 1500);
        await waitForFormReady();
      }

      // 2. If on Thank You page, click "Submit another response"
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
      let pageNum = 1;
      const maxPages = 30;

      while (!pageComplete && !automationStopped && pageNum <= maxPages) {
        log('info', `── Processing Page ${pageNum} ──`);

        // 1. Fill all questions visible on this page (including newly spawned conditional questions)
        await fillCurrentPage(recipe, minDelay, maxDelay);
        if (automationStopped) break;

        // 2. Check for Next button vs Submit button
        const nextBtn = (
          document.querySelector('button[data-automation-id="nextButton"]') ||
          document.querySelector('button[data-automation-id="pageNextButton"]') ||
          Array.from(document.querySelectorAll('button')).find(b => {
            const t = b.textContent?.trim().toLowerCase() || '';
            const aria = b.getAttribute('aria-label')?.toLowerCase() || '';
            return t === 'next' || aria === 'next' || t.includes('next');
          })
        ) as HTMLElement | null;

        const submitBtn = (
          document.querySelector('button[data-automation-id="submitButton"]') ||
          document.querySelector('.office-form-bottom-button') ||
          Array.from(document.querySelectorAll('button')).find(b => {
            const t = b.textContent?.trim().toLowerCase() || '';
            const aria = b.getAttribute('aria-label')?.toLowerCase() || '';
            return t === 'submit' || aria === 'submit' || t.includes('submit');
          })
        ) as HTMLElement | null;

        const isSubmitVisible = !!(submitBtn && (submitBtn.offsetParent !== null || window.getComputedStyle(submitBtn).display !== 'none'));
        const isNextVisible = !!(nextBtn && (nextBtn.offsetParent !== null || window.getComputedStyle(nextBtn).display !== 'none'));

        if (isNextVisible && !isSubmitVisible) {
          log('info', `Page ${pageNum} complete. Clicking Next...`);
          await Humanizer.simulateMouseClick(nextBtn);
          await waitMs(fastMode ? 600 : 1200);

          // 3. Check for blocking validation error after clicking Next
          let errors = await detectErrors();
          let retryCount = 0;
          while (errors.length > 0 && retryCount < 3 && !automationStopped) {
            log('warn', `Validation error: ${errors.join(' | ')}`);
            log('info', 'Refilling missing/unanswered questions on page...');
            await fillCurrentPage(recipe, minDelay, maxDelay);
            await waitMs(400);
            await Humanizer.simulateMouseClick(nextBtn);
            await waitMs(fastMode ? 600 : 1200);
            errors = await detectErrors();
            retryCount++;
          }

          await waitForFormReady(5000);
          pageNum++;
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
        await waitMs(1500);
        const errors = await detectErrors();
        
        if (errors.length > 0) {
          log('error', `Validation errors on submit: ${errors.join(' | ')}`);
          failureCount++;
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

        if (submissionNum < totalSubmissions && !automationStopped) {
          log('info', 'Waiting for confirmation page...');
          await waitForThankYouPage(fastMode ? 5000 : 10000);
          
          log('info', 'Clicking "Submit another response"...');
          const clicked = await clickSubmitAnother();
          if (!clicked) {
            log('warn', 'Reloading form URL...');
            window.location.href = recipe.url || window.location.href;
            await waitMs(fastMode ? 2000 : 5000);
          }

          await waitForFormReady();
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

      if (submissionNum < totalSubmissions && !automationStopped) {
        log('info', 'Recovery: reloading form URL...');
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

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function detectThankYouPage(): Promise<boolean> {
  return !!(
    document.querySelector('[data-automation-id="thankYouMessage"]') ||
    document.querySelector('[data-automation-id="submitAnother"]') ||
    document.querySelector('img[src*="checkmark.png"]') ||
    document.querySelector('[data-automation-id="saveAndEditButton"]') ||
    Array.from(document.querySelectorAll('div, span, h1, h2')).find(
      el => {
        const text = el.textContent?.toLowerCase() || '';
        return text.includes('your response has been submitted') || 
               text.includes('thank you for participating') ||
               text.includes('your response was submitted');
      }
    )
  );
}

async function waitForThankYouPage(maxWait = 10000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    if (await detectThankYouPage()) return;
    await waitMs(300);
  }
  log('warn', 'Thank you page not detected within timeout');
}

async function clickSubmitAnother(): Promise<boolean> {
  await waitMs(500);

  // 1. Precise MS Forms element matching: <div role="link"><span data-automation-id="submitAnother">Submit another response</span></div>
  const submitAnotherSpan = document.querySelector('[data-automation-id="submitAnother"], [data-automation-id="submitAnotherResponse"]') as HTMLElement | null;
  if (submitAnotherSpan) {
    const parentLink = (submitAnotherSpan.closest('[role="link"], [tabindex="0"], a, div') || submitAnotherSpan) as HTMLElement;
    
    // Dispatch mouse events on both parent and span
    for (const target of [parentLink, submitAnotherSpan]) {
      try {
        target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
        target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        target.click();
      } catch {}
    }
    await waitMs(2000);
    return true;
  }

  // 2. Query any role="link", a, button containing "submit another"
  const candidate = Array.from(document.querySelectorAll('[role="link"], a, button, div[tabindex="0"], span')).find(el => {
    const text = el.textContent?.trim().toLowerCase() || '';
    return text.includes('submit another response') || text === 'submit another response';
  }) as HTMLElement | null;

  if (candidate) {
    candidate.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    candidate.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    candidate.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    candidate.click();
    await waitMs(2000);
    return true;
  }

  return false;
}

async function waitForFormReady(maxWait = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWait) {
    const containers = document.querySelectorAll(
      '[data-automation-id="questionItem"], [role="listitem"], .office-form-question, [data-automation-id="sectionTitle"]'
    );
    if (containers.length > 0) {
      await Humanizer.sleep(200, 400);
      return;
    }
    await Humanizer.sleep(200, 300);
  }
  log('warn', 'Form load timeout — proceeding anyway');
}

async function detectErrors(): Promise<string[]> {
  const errors: string[] = [];
  
  const questionErrors = document.querySelectorAll('[data-automation-id="validationError"], .office-form-question-error');
  questionErrors.forEach(el => {
    const text = el.textContent?.trim();
    if (text) {
      const container = el.closest('[data-automation-id="questionItem"], .office-form-question');
      const titleEl = container?.querySelector('[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]');
      const title = titleEl?.textContent?.trim().replace(/^\d+\.\s*/, '').replace(/\*$/, '').trim() || 'Question';
      errors.push(`${title}: ${text}`);
    }
  });

  const globalError = document.querySelector('[data-automation-id="submitError"], .office-form-bottom-error');
  if (globalError) {
    const text = globalError.textContent?.trim();
    if (text && !errors.some(e => text.includes(e.split(': ')[1]))) {
      errors.push(`Global Error: ${text}`);
    }
  }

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
