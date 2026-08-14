import type { FormField } from '../common/store';

/**
 * Automatic DOM scanner for Microsoft Forms.
 * Traverses the entire form DOM to detect all question types:
 * Choice (Single/Multiple), Text (Single/Multi-line), Rating, Date, Ranking, Likert, Net Promoter Score®, Section.
 */
export class FormScanner {

  /**
   * Scan the entire form and return a structured list of FormFields (1 field per question).
   * Appends newly discovered questions to existingFields across multi-part forms,
   * while preserving user overrides and avoiding duplicates.
   */
  scan(existingFields: FormField[] = []): FormField[] {
    // Check if on landing / start page and click "Start now" if present
    this.checkAndClickStartPage();

    // Start with existing fields already in memory
    const fields: FormField[] = [...existingFields];

    const containers = this.findQuestionContainers();
    console.log(`[Scanner] Found ${containers.length} question containers on current view`);

    let addedCount = 0;
    let updatedCount = 0;

    for (let i = 0; i < containers.length; i++) {
      const container = containers[i];
      const detected = this.analyzeContainer(container, i);
      
      for (const field of detected) {
        // Look for existing field in memory by id or title match
        const existingIdx = fields.findIndex(f => 
          (f.id && field.id && f.id === field.id) ||
          f.title.trim().toLowerCase() === field.title.trim().toLowerCase()
        );

        if (existingIdx !== -1) {
          // Update existing field's DOM metadata/options while preserving user customization
          const prev = fields[existingIdx];
          fields[existingIdx] = {
            ...field,
            id: field.id || prev.id,
            questionId: field.questionId || prev.questionId,
            options: (field.options && field.options.length > 0) ? field.options : prev.options,
            enabled: prev.enabled ?? field.enabled,
            useAI: prev.useAI ?? field.useAI,
            manualOverride: prev.manualOverride ?? field.manualOverride,
            wordLimit: prev.wordLimit ?? field.wordLimit,
            charLimit: field.charLimit ?? prev.charLimit,
            placeholder: field.placeholder ?? prev.placeholder,
          };
          updatedCount++;
        } else {
          // Append newly scanned question from this part/page into memory
          fields.push(field);
          addedCount++;
        }
      }
    }

    console.log(`[Scanner] Appended ${addedCount} new questions, updated ${updatedCount}. Total in memory: ${fields.length}`);
    return fields;
  }

  /**
   * Detect and handle all MS Forms cover page layouts (SVG foreignObject, video background, section covers).
   */
  public checkAndClickStartPage(): boolean {
    // Avoid running on Thank You page (promotional ad cards contain "Start now")
    if (
      document.querySelector('[data-automation-id="thankYouMessage"]') ||
      document.querySelector('[data-automation-id="submitAnother"]') ||
      document.querySelector('img[src*="checkmark.png"]')
    ) {
      return false;
    }

    const isCoverPresent = !!(
      document.querySelector('#cover-page-root1, .cover-page, [id^="cover-page"]') ||
      document.querySelector('svg foreignObject button') ||
      (document.querySelectorAll('[data-automation-id="questionItem"]').length === 0 && document.querySelector('#form-main-content1 button'))
    );

    const startButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter(b => {
      // Exclude promotional ads on thank you footer
      if (b.getAttribute('data-automation-id') === 'promotionBottomTry' || b.closest('.-aF-298, .-_-330, #branding-footer')) {
        return false;
      }
      const text = b.textContent?.trim().toLowerCase() || '';
      return text.includes('start now') || text === 'start' || text.includes('start survey') || text.includes('get started') || text.includes('begin');
    }) as HTMLElement[];

    if (startButtons.length > 0 && document.querySelectorAll('[data-automation-id="questionItem"]').length === 0) {
      console.log(`[Scanner] Detected cover page layout (${isCoverPresent ? 'cover-page root' : 'standard'}). Found ${startButtons.length} start buttons. Triggering click...`);
      for (const btn of startButtons) {
        try {
          btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
          btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          btn.click();
        } catch (e) {
          console.warn('[Scanner] Error clicking start button:', e);
        }
      }
      return true;
    }
    return false;
  }

  private findQuestionContainers(): Element[] {
    const selectors = [
      '[data-automation-id="questionItem"]',
      '.office-form-question',
      '[role="listitem"]',
      '.question-content',
    ];

    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > 0) {
        return Array.from(found).filter(el => {
          // Filter out section headers that aren't question items
          if (el.querySelector('[data-automation-id="sectionTitle"]') && !el.querySelector('input, textarea, [role="radio"], [role="radiogroup"], [role="listbox"], [data-automation-id="textInput"]')) {
            return false;
          }
          // Only take top-level question containers
          return !el.parentElement?.closest(sel);
        });
      }
    }

    // Fallback: search form container
    const formEl = document.querySelector('form, [role="form"], #form-main-content1, #question-list');
    if (formEl) {
      const questions = formEl.querySelectorAll('[data-automation-id="questionItem"], [id^="QuestionId_"]');
      if (questions.length > 0) return Array.from(questions);
    }

    return [];
  }

  public analyzeContainer(container: Element, index: number): FormField[] {
    const title = this.extractTitle(container);
    if (!title) return [];

    const questionId = this.extractQuestionId(container) || `QuestionId_${index + 1}`;
    const required = this.isRequired(container);
    const type = this.detectType(container);

    // 1. Special handling for Likert grids
    if (type === 'likert') {
      return this.handleLikertGrid(container, title, required, questionId, index);
    }

    const options = this.extractOptions(container, type);
    const placeholder = this.extractPlaceholder(container);
    const charLimit = this.extractCharLimit(container);

    // 2. Radio & Checkbox: return 1 clean field with options array
    if (type === 'radio' || type === 'checkbox') {
      return [{
        id: questionId,
        type,
        title,
        questionId,
        required,
        options,
        placeholder,
        charLimit,
        enabled: true,
        useAI: false,
      }];
    }

    // 3. Dropdown
    if (type === 'dropdown') {
      return [{
        id: questionId,
        type: 'dropdown',
        title,
        questionId,
        required,
        options,
        enabled: true,
        useAI: false,
      }];
    }

    // 4. Rating (Star / Number scale)
    if (type === 'rating') {
      return [{
        id: questionId,
        type: 'rating',
        title,
        questionId,
        required,
        options: options.length > 0 ? options : ['1 Star', '2 Star', '3 Star', '4 Star', '5 Star'],
        enabled: true,
        useAI: false,
      }];
    }

    // 5. Net Promoter Score® (NPS)
    if (type === 'nps') {
      const npsOptions = options.length > 0 ? options : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
      return [{
        id: questionId,
        type: 'nps',
        title,
        questionId,
        required,
        options: npsOptions,
        enabled: true,
        useAI: false,
      }];
    }

    // 6. Ranking (Drag / Arrow reorder)
    if (type === 'ranking') {
      return [{
        id: questionId,
        type: 'ranking',
        title,
        questionId,
        required,
        options,
        enabled: true,
        useAI: false,
      }];
    }

    // 7. Date field
    if (type === 'date') {
      return [{
        id: questionId,
        type: 'date',
        title,
        questionId,
        required,
        placeholder: placeholder || 'dd/MM/yyyy',
        enabled: true,
        useAI: false,
      }];
    }

    // 8. File upload
    if (type === 'file') {
      return [{
        id: questionId,
        type: 'file',
        title,
        questionId,
        required,
        enabled: false,
        useAI: false,
      }];
    }

    // 9. Default: Text / Textarea
    return [{
      id: questionId,
      type,
      title,
      questionId,
      required,
      placeholder,
      charLimit,
      enabled: true,
      useAI: true,
    }];
  }

  public extractQuestionId(container: Element): string {
    const idEl = container.querySelector('[id^="QuestionId_"]');
    if (idEl?.id) return idEl.id;
    if (container.id && container.id.startsWith('QuestionId_')) return container.id;
    return '';
  }

  public extractTitle(container: Element): string {
    // 1. Check for ordinal number e.g. "1."
    const ordinalEl = container.querySelector('[data-automation-id="questionOrdinal"], .-hY-219, .-hY-221');
    const ordinal = ordinalEl?.textContent?.trim() || '';

    // 2. Check for question title element
    const titleEl = container.querySelector(
      '[data-automation-id="questionTitle"], .office-form-question-title, [data-automation-id="sectionTitle"]'
    );

    if (titleEl) {
      // Clone element to safely remove screen-reader spans, stars, notes without modifying DOM
      const clone = titleEl.cloneNode(true) as HTMLElement;
      clone.querySelectorAll(
        '[id^="QuestionInfo_"], [data-automation-id="requiredStar"], .css-90, [role="note"], [role="log"], [data-automation-id="questionOrdinal"]'
      ).forEach(el => el.remove());

      let cleanText = clone.textContent?.replace(/\*$/, '').replace(/\s+/g, ' ').trim() || '';

      if (cleanText) {
        return ordinal ? `${ordinal} ${cleanText}` : cleanText;
      }
    }

    // 3. Fallback to heading or label
    const heading = container.querySelector('span[role="heading"], label');
    if (heading?.textContent?.trim()) {
      const clean = heading.textContent.replace(/\*$/, '').replace(/\s+/g, ' ').trim();
      return ordinal ? `${ordinal} ${clean}` : clean;
    }

    return '';
  }

  private isRequired(container: Element): boolean {
    if (container.querySelector('[data-automation-id="requiredStar"], [aria-label="Required to answer"], .office-form-required-star, .required-star')) {
      return true;
    }
    const inputs = container.querySelectorAll('input, textarea, select');
    for (const input of inputs) {
      if (input.getAttribute('aria-required') === 'true' || (input as HTMLInputElement).required) return true;
    }
    return false;
  }

  private detectType(container: Element): FormField['type'] {
    // 1. Primary Signal: MS Forms QuestionInfo screen-reader text
    const questionInfoSpan = container.querySelector('[id^="QuestionInfo_"], [id*="QuestionInfo"]');
    const infoText = questionInfoSpan?.textContent?.toLowerCase() || '';

    if (infoText.includes('single choice')) return 'radio';
    if (infoText.includes('multiple choice')) return 'checkbox';
    if (infoText.includes('single line text')) return 'text';
    if (infoText.includes('multi-line text') || infoText.includes('long text')) return 'textarea';
    if (infoText.includes('net promoter score') || infoText.includes('nps')) return 'nps';
    if (infoText.includes('likert')) return 'likert';
    if (infoText.includes('rating')) return 'rating';
    if (infoText.includes('date')) return 'date';
    if (infoText.includes('ranking')) return 'ranking';
    if (infoText.includes('drop-down') || infoText.includes('dropdown')) return 'dropdown';
    if (infoText.includes('upload file') || infoText.includes('file')) return 'file';

    // 2. Secondary Signals based on DOM structure (ordered from most specific to general)

    // NPS
    if (container.querySelector('[data-automation-id="npsContainer"], [data-automation-id="npsCell"], [id*="NPSId"]')) {
      return 'nps';
    }

    // Likert table
    if (container.querySelector('[data-automation-id="likerTableTr"], [data-automation-id="likerTableHeadTr"], .office-form-likert, [role="grid"]')) {
      return 'likert';
    }

    // Ranking list
    if (container.querySelector('.lrp-ranking-container, [data-automation-id="rankingItemContent"], [data-automation-id="rankingItem"], .office-form-ranking')) {
      return 'ranking';
    }

    // Date Picker
    if (container.querySelector('[data-automation-id="dateContainer"], .ms-DatePicker, input[aria-label="Date picker"], input[placeholder*="date"], input[placeholder*="dd/MM/yyyy"]')) {
      return 'date';
    }

    // Rating (Stars / Number scale)
    if (
      container.querySelector('[aria-label*="Star"], [aria-label*="Selected number"], [data-automation-id="ratingItem"], .office-form-rating') ||
      container.querySelectorAll('[role="radio"][aria-posinset]').length === 5 ||
      container.querySelectorAll('[role="radio"][aria-posinset]').length === 10
    ) {
      // Make sure it's not NPS
      if (!container.querySelector('[data-automation-id="npsContainer"]')) {
        return 'rating';
      }
    }

    // Checkbox
    if (container.querySelector('[data-automation-id="checkbox"], input[type="checkbox"], [role="checkbox"]')) {
      return 'checkbox';
    }

    // Radio
    if (container.querySelector('[data-automation-id="choiceItem"], [data-automation-id="radio"], input[type="radio"], [role="radiogroup"]')) {
      return 'radio';
    }

    // Dropdown
    if (container.querySelector('select, .office-form-dropdown, [data-automation-id="dropdownTitle"]')) {
      return 'dropdown';
    }

    // Textarea (Long text)
    if (container.querySelector('textarea')) {
      return 'textarea';
    }

    // Text (Short text)
    if (container.querySelector('[data-automation-id="textInput"], input[type="text"], input:not([type])')) {
      return 'text';
    }

    return 'text';
  }

  private extractOptions(container: Element, type: FormField['type']): string[] {
    if (type === 'radio') return this.extractRadioOptions(container);
    if (type === 'checkbox') return this.extractCheckboxOptions(container);
    if (type === 'dropdown') return this.extractDropdownOptions(container);
    if (type === 'rating') return this.extractRatingScale(container);
    if (type === 'nps') return this.extractNPSScale(container);
    if (type === 'ranking') return this.extractRankingItems(container);
    return [];
  }

  private extractRadioOptions(container: Element): string[] {
    const options: string[] = [];
    const choiceItems = container.querySelectorAll('[data-automation-id="choiceItem"]');

    if (choiceItems.length > 0) {
      for (const item of choiceItems) {
        const textEl = item.querySelector('.text-format-content, label, span[data-automation-value]');
        const text = textEl?.textContent?.trim() || item.getAttribute('data-automation-value') || '';
        if (text) options.push(text);
      }
      if (options.length > 0) return options;
    }

    const radioItems = container.querySelectorAll('[role="radio"], input[type="radio"]');
    for (const radio of radioItems) {
      const label = this.findLabelForElement(radio, container);
      if (label) options.push(label);
    }
    return options;
  }

  private extractCheckboxOptions(container: Element): string[] {
    const options: string[] = [];
    const choiceItems = container.querySelectorAll('[data-automation-id="choiceItem"]');

    if (choiceItems.length > 0) {
      for (const item of choiceItems) {
        const textEl = item.querySelector('.text-format-content, label, span[data-automation-value]');
        const text = textEl?.textContent?.trim() || '';
        if (text) options.push(text);
      }
      if (options.length > 0) return options;
    }

    const checkboxItems = container.querySelectorAll('[role="checkbox"], input[type="checkbox"]');
    for (const cb of checkboxItems) {
      const label = this.findLabelForElement(cb, container);
      if (label) options.push(label);
    }
    return options;
  }

  private extractDropdownOptions(container: Element): string[] {
    const options: string[] = [];
    const select = container.querySelector('select');
    if (select) {
      for (const opt of select.options) {
        if (opt.value) options.push(opt.textContent?.trim() || opt.value);
      }
      return options;
    }

    const optionEls = container.querySelectorAll('[role="option"], .office-form-dropdown-option');
    for (const el of optionEls) {
      const text = el.textContent?.trim();
      if (text) options.push(text);
    }
    return options;
  }

  private extractRatingScale(container: Element): string[] {
    const items = container.querySelectorAll('[aria-label*="Star"], [role="radio"][aria-posinset], [data-automation-id="ratingItem"]');
    const options: string[] = [];
    for (const item of items) {
      const label = item.getAttribute('aria-label') || item.textContent?.trim() || '';
      if (label) options.push(label);
    }
    if (options.length === 0) {
      for (let i = 1; i <= 5; i++) options.push(`${i} Star`);
    }
    return options;
  }

  private extractNPSScale(container: Element): string[] {
    const cells = container.querySelectorAll('[data-automation-id="npsCell"] input, [data-automation-id="npsCell"] span[data-text]');
    if (cells.length > 0) {
      return Array.from({ length: cells.length }, (_, i) => String(i));
    }
    return ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];
  }

  private extractRankingItems(container: Element): string[] {
    const contentItems = container.querySelectorAll('[data-automation-id="rankingItemContent"], .rank-item [role="option"]');
    if (contentItems.length > 0) {
      return Array.from(contentItems).map(el => el.textContent?.trim() || '').filter(Boolean);
    }
    const items = container.querySelectorAll('[data-automation-id="rankingItem"], .office-form-ranking-item');
    return Array.from(items).map(el => el.textContent?.trim() || '').filter(Boolean);
  }

  private extractPlaceholder(container: Element): string | undefined {
    const input = container.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null;
    return input?.placeholder || undefined;
  }

  private extractCharLimit(container: Element): number | undefined {
    const input = container.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null;
    if (input?.maxLength && input.maxLength > 0 && input.maxLength < 100000) return input.maxLength;
    return undefined;
  }

  private handleLikertGrid(container: Element, parentTitle: string, required: boolean, questionId?: string, index?: number): FormField[] {
    const fields: FormField[] = [];
    
    // 1. Columns (options): Strongly Agree, Agree, Neutral, Disagree, Strongly Disagree
    const thElements = Array.from(container.querySelectorAll(
      'thead [data-automation-id="likerTableTh"], [data-automation-id="likerTableHeadTr"] [data-automation-id="likerTableTh"], thead th:not(:first-child), .office-form-likert-column-label, [role="columnheader"]:not(:first-child)'
    ));
    const rawLabels = thElements.map(el => el.textContent?.trim() || '').filter(Boolean);
    const columnLabels = rawLabels.filter((val, idx, self) => self.indexOf(val) === idx);

    // 2. Rows (statements): Statement 1, Statement 2, ...
    const rows = Array.from(container.querySelectorAll(
      '[data-automation-id="likerTableTr"], tr[role="radiogroup"], .office-form-likert-row'
    ));
    
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const statementEl = row.querySelector('[data-automation-id="likerStatementTd"] .text-format-content, [data-automation-id="likerStatementTd"], th');
      const subTitle = statementEl?.textContent?.trim() || `Statement ${rIdx + 1}`;
      const fullTitle = `${parentTitle} - ${subTitle}`;

      const cells = Array.from(row.querySelectorAll('[data-automation-id="likerRadioTd"], td'));
      if (cells.length === 0) continue;

      const options = columnLabels.length === cells.length ? columnLabels :
                      cells.map((_, i) => `Option ${i + 1}`);

      const baseQId = questionId || `QuestionId_${(index ?? 0) + 1}`;
      const rowQId = `${baseQId}_${rIdx + 1}`;

      // Create 1 field per statement with options array
      fields.push({
        id: rowQId,
        type: 'likert',
        title: fullTitle,
        questionId: rowQId,
        required,
        options,
        enabled: true,
        useAI: false,
      });
    }

    return fields;
  }

  private findLabelForElement(element: Element, container: Element): string {
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel.trim();

    const id = element.getAttribute('id');
    if (id) {
      const label = container.querySelector(`label[for="${id}"]`);
      if (label?.textContent) return label.textContent.trim();
    }

    const parentLabel = element.closest('label');
    if (parentLabel) {
      const clone = parentLabel.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('input, [role="radio"], [role="checkbox"]').forEach(el => el.remove());
      const text = clone.textContent?.trim();
      if (text) return text;
    }

    return '';
  }
}
