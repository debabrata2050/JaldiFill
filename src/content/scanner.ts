import type { FormField } from '../common/store';

/**
 * Automatic DOM scanner for Microsoft Forms.
 * Traverses the entire form DOM to detect all question types without requiring user interaction.
 */
export class FormScanner {

  /**
   * Scan the entire form and return a structured list of FormFields.
   * If existingFields is provided, it merges new fields avoiding duplicates by ID.
   */
  scan(existingFields: FormField[] = []): FormField[] {
    const fields: FormField[] = [...existingFields];
    const existingIds = new Set(fields.map(f => f.id));

    const containers = this.findQuestionContainers();
    console.log(`[Scanner] Found ${containers.length} question containers`);

    for (let i = 0; i < containers.length; i++) {
      const container = containers[i];
      const detected = this.analyzeContainer(container, i);
      
      for (const field of detected) {
        if (!existingIds.has(field.id)) {
          fields.push(field);
          existingIds.add(field.id);
        }
      }
    }

    console.log(`[Scanner] Total unique fields in recipe: ${fields.length}`);
    return fields;
  }

  private findQuestionContainers(): Element[] {
    // MS Forms question container selectors (try multiple patterns)
    const selectors = [
      '[data-automation-id="questionItem"]',
      '.office-form-question',
      '[role="listitem"]',
      '.question-content',
    ];

    for (const sel of selectors) {
      const found = document.querySelectorAll(sel);
      if (found.length > 0) {
        // Filter out nested containers
        return Array.from(found).filter(el => {
          // Only take top-level question containers (not nested inside another)
          return !el.parentElement?.closest(sel);
        });
      }
    }

    // Fallback: look for any form-like structure
    const formEl = document.querySelector('form, [role="form"]');
    if (formEl) {
      const inputs = formEl.querySelectorAll('input, textarea, select, [role="radiogroup"], [role="group"]');
      return Array.from(inputs);
    }

    return [];
  }

  private analyzeContainer(container: Element, _index: number): FormField[] {
    const title = this.extractTitle(container);
    if (!title) return [];

    const required = this.isRequired(container);
    const type = this.detectType(container);

    // Special handling for Likert grids
    if (type === 'likert') {
      return this.handleLikertGrid(container, title, required);
    }

    const options = this.extractOptions(container, type);
    const placeholder = this.extractPlaceholder(container);
    const charLimit = this.extractCharLimit(container);

    // For radio/checkbox, create one field per option so automation can pick randomly
    if ((type === 'radio' || type === 'checkbox') && options.length > 0) {
      return options.map((_opt, optIndex) => ({
        id: `ROBUST|${title.trim()}|${type}|${optIndex}`,
        type,
        title: title.trim(),
        required,
        options,
        placeholder,
        charLimit,
        enabled: true,
        useAI: false,
        optionIndex: optIndex,
      } as FormField));
    }

    // For dropdown, create a single field with all options
    if (type === 'dropdown' && options.length > 0) {
      return [{
        id: `ROBUST|${title.trim()}|dropdown|0`,
        type: 'dropdown',
        title: title.trim(),
        required,
        options,
        enabled: true,
        useAI: false,
      }];
    }

    // For rating, extract scale info
    if (type === 'rating') {
      const ratingOptions = this.extractRatingScale(container);
      return [{
        id: `ROBUST|${title.trim()}|rating|0`,
        type: 'rating',
        title: title.trim(),
        required,
        options: ratingOptions,
        enabled: true,
        useAI: false,
      }];
    }

    // For ranking, extract items
    if (type === 'ranking') {
      return [{
        id: `ROBUST|${title.trim()}|ranking|0`,
        type: 'ranking',
        title: title.trim(),
        required,
        options,
        enabled: true,
        useAI: false,
      }];
    }

    // Date field
    if (type === 'date') {
      return [{
        id: `ROBUST|${title.trim()}|date|0`,
        type: 'date',
        title: title.trim(),
        required,
        enabled: true,
        useAI: false,
      }];
    }

    // File upload
    if (type === 'file') {
      return [{
        id: `ROBUST|${title.trim()}|file|0`,
        type: 'file',
        title: title.trim(),
        required,
        enabled: false, // disabled by default — file upload is risky to automate
        useAI: false,
      }];
    }

    // Default: text/textarea
    return [{
      id: `ROBUST|${title.trim()}|${type}|0`,
      type,
      title: title.trim(),
      required,
      placeholder,
      charLimit,
      enabled: true,
      useAI: true,
    }];
  }

  private extractTitle(container: Element): string {
    const selectors = [
      '[data-automation-id="questionTitle"]',
      '.office-form-question-title',
      'span[role="heading"]',
      'label',
      '.question-title',
    ];

    for (const sel of selectors) {
      const el = container.querySelector(sel);
      if (el?.textContent?.trim()) {
        // Remove the required star if present
        return el.textContent.replace(/\*$/, '').trim();
      }
    }
    return '';
  }

  private isRequired(container: Element): boolean {
    // Check for required star
    if (container.querySelector('.office-form-required-star, .required-star')) return true;
    // Check aria-required on any input
    const inputs = container.querySelectorAll('input, textarea, select');
    for (const input of inputs) {
      if (input.getAttribute('aria-required') === 'true' || (input as HTMLInputElement).required) return true;
    }
    // Check for "required" text near the question
    const text = container.textContent || '';
    if (/\*\s*$/.test(text.split('\n')[0])) return true;
    return false;
  }

  private detectType(container: Element): FormField['type'] {
    // Likert — check multiple signals
    const likertRows = container.querySelectorAll('[role="radiogroup"]');
    const likerSubQuestions = container.querySelectorAll('[data-automation-id="likerSubQuestion"]');
    // Check for hidden "Likert." text in the question info span (e.g. QuestionInfo_xxx)
    const questionInfoSpan = container.querySelector('[id^="QuestionInfo_"]');
    const hasLikertText = questionInfoSpan?.textContent?.toLowerCase().includes('likert') || false;
    
    if (
      container.querySelector('.office-form-likert, [data-automation-id="likertQuestionItem"], [role="grid"], [data-automation-id="matrixQuestionItem"]') ||
      likertRows.length > 1 ||
      likerSubQuestions.length > 0 ||
      hasLikertText
    ) return 'likert';
    
    // Radio group
    if (container.querySelector('[role="radiogroup"], input[type="radio"], [role="radio"]')) return 'radio';
    // Checkbox
    if (container.querySelector('input[type="checkbox"], [role="checkbox"]')) return 'checkbox';
    // Dropdown / combobox
    if (container.querySelector('select, [role="combobox"], [role="listbox"], .office-form-dropdown, [data-automation-id="dropdownTitle"]')) return 'dropdown';
    // Rating (stars or number scale)
    if (container.querySelector('.office-form-rating, [data-automation-id="ratingItem"], [role="slider"]')) return 'rating';
    // Ranking (drag and drop)
    if (container.querySelector('.office-form-ranking, [data-automation-id="rankingItem"]')) return 'ranking';
    // Date
    if (container.querySelector('input[type="date"], [data-automation-id="datePicker"], .office-form-date')) return 'date';
    // File upload
    if (container.querySelector('input[type="file"], [data-automation-id="fileUpload"], .office-form-file-upload')) return 'file';
    // Textarea (long text)
    if (container.querySelector('textarea')) return 'textarea';
    // Text (short text)
    if (container.querySelector('input[type="text"], input:not([type])')) return 'text';

    return 'text'; // fallback
  }

  private extractOptions(container: Element, type: FormField['type']): string[] {
    if (type === 'radio') {
      return this.extractRadioOptions(container);
    }
    if (type === 'checkbox') {
      return this.extractCheckboxOptions(container);
    }
    if (type === 'dropdown') {
      return this.extractDropdownOptions(container);
    }
    if (type === 'ranking') {
      return this.extractRankingItems(container);
    }
    return [];
  }

  private extractRadioOptions(container: Element): string[] {
    const options: string[] = [];
    // MS Forms radio buttons have labels nearby
    const radioItems = container.querySelectorAll('[role="radio"], input[type="radio"]');
    for (const radio of radioItems) {
      const label = this.findLabelForElement(radio, container);
      if (label) options.push(label);
    }
    if (options.length === 0) {
      // Fallback: look for labeled items
      const labels = container.querySelectorAll('.office-form-question-choice, label, [data-automation-id="choiceText"]');
      for (const lbl of labels) {
        const text = lbl.textContent?.trim();
        if (text) options.push(text);
      }
    }
    return options;
  }

  private extractCheckboxOptions(container: Element): string[] {
    const options: string[] = [];
    const checkboxItems = container.querySelectorAll('[role="checkbox"], input[type="checkbox"]');
    for (const cb of checkboxItems) {
      const label = this.findLabelForElement(cb, container);
      if (label) options.push(label);
    }
    if (options.length === 0) {
      const labels = container.querySelectorAll('.office-form-question-choice, label, [data-automation-id="choiceText"]');
      for (const lbl of labels) {
        const text = lbl.textContent?.trim();
        if (text) options.push(text);
      }
    }
    return options;
  }

  private extractDropdownOptions(container: Element): string[] {
    const options: string[] = [];
    // Standard <select>
    const select = container.querySelector('select');
    if (select) {
      for (const opt of select.options) {
        if (opt.value) options.push(opt.textContent?.trim() || opt.value);
      }
      return options;
    }
    // Fluent UI / MS Forms custom dropdown — options may be in [role="option"] children
    const optionEls = container.querySelectorAll('[role="option"], .office-form-dropdown-option');
    for (const el of optionEls) {
      const text = el.textContent?.trim();
      if (text) options.push(text);
    }
    // If dropdown isn't open, options won't be visible. We'll try to trigger it during automation.
    return options;
  }

  private extractRatingScale(container: Element): string[] {
    // Rating items are usually numbered buttons or stars
    const items = container.querySelectorAll('[data-automation-id="ratingItem"], .office-form-rating-item, button[aria-label]');
    const options: string[] = [];
    for (const item of items) {
      const label = item.getAttribute('aria-label') || item.textContent?.trim() || '';
      if (label) options.push(label);
    }
    // Fallback: generate a 1-5 or 1-10 scale
    if (options.length === 0) {
      for (let i = 1; i <= 5; i++) options.push(String(i));
    }
    return options;
  }

  private extractRankingItems(container: Element): string[] {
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
    // Check for character limit hint text
    const limitText = container.querySelector('.office-form-char-limit, .char-limit');
    if (limitText?.textContent) {
      const match = limitText.textContent.match(/(\d+)/);
      if (match) return parseInt(match[1]);
    }
    return undefined;
  }

  private handleLikertGrid(container: Element, parentTitle: string, required: boolean): FormField[] {
    const fields: FormField[] = [];
    
    // 1. Find columns (options) — desktop uses column headers, mobile uses option labels inside each row
    let columnLabels = Array.from(container.querySelectorAll('.office-form-likert-column-label, [role="columnheader"]'))
      .map(el => el.textContent?.trim() || '')
      .filter(Boolean);

    // 2. Find rows (sub-questions)
    let rows = Array.from(container.querySelectorAll('.office-form-likert-row, [role="row"]:not([role="rowheader"]), [data-automation-id="likerSubQuestion"]'));
    if (rows.length === 0) {
      // Fallback to radiogroups
      rows = Array.from(container.querySelectorAll('[role="radiogroup"]'));
    }
    
    for (const row of rows) {
      // Try multiple selectors for sub-question title
      let subTitle = '';
      
      // Standard desktop selectors
      const rowTitleEl = row.querySelector('.office-form-likert-row-label, [role="rowheader"], td:first-child');
      if (rowTitleEl) {
        subTitle = rowTitleEl.textContent?.trim() || '';
      }
      
      // Mobile: the title is in a div that contains a span.text-format-content
      // This is the first direct child div of likerSubQuestion
      if (!subTitle) {
        const mobileTitle = row.querySelector('[class*="-ta-"]');
        if (mobileTitle) {
          subTitle = mobileTitle.textContent?.trim() || '';
        }
      }
      
      // Fallback: aria-label
      if (!subTitle && row.hasAttribute('aria-label')) {
        subTitle = row.getAttribute('aria-label')?.trim() || '';
      }

      if (!subTitle) {
        // Extract from first radio button's aria-label
        const firstRadio = row.querySelector('[role="radio"], input[type="radio"]');
        if (firstRadio) {
          const ariaLabel = firstRadio.getAttribute('aria-label') || '';
          if (ariaLabel) {
            // Labels are like "Q5. Tesco demonstrates... 1" — extract everything before the last number
            const match = ariaLabel.match(/^(.+?)\s+\d+$/);
            if (match) {
              subTitle = match[1].trim();
            } else {
              subTitle = ariaLabel;
            }
          }
        }
      }

      const fullTitle = subTitle ? `${parentTitle} - ${subTitle}` : parentTitle;
      const radioButtons = Array.from(row.querySelectorAll('[role="radio"], input[type="radio"]'));
      if (radioButtons.length === 0) continue;
      
      // If column labels are missing, try to extract from likerOption labels in this row
      if (columnLabels.length === 0 || columnLabels.length !== radioButtons.length) {
        const rowColumnLabels = Array.from(row.querySelectorAll('[data-automation-id="likerOption"]'))
          .map(opt => {
            const labelEl = opt.querySelector('[class*="-kl-"]');
            return labelEl?.textContent?.trim() || '';
          })
          .filter(Boolean);
        if (rowColumnLabels.length === radioButtons.length) {
          columnLabels = rowColumnLabels;
        }
      }

      const options = columnLabels.length === radioButtons.length ? columnLabels : 
                      radioButtons.map((_, i) => `${subTitle} Option ${i + 1}`);

      // Create one field per option for this row
      radioButtons.forEach((_btn, optIndex) => {
        fields.push({
          id: `ROBUST|${fullTitle}|radio|${optIndex}`,
          type: 'likert',
          title: fullTitle,
          required,
          options,
          enabled: true,
          useAI: false,
          optionIndex: optIndex,
        } as FormField);
      });
    }

    return fields;
  }

  private findLabelForElement(element: Element, container: Element): string {
    // 1. Check aria-label
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel.trim();

    // 2. Check associated label via ID
    const id = element.getAttribute('id');
    if (id) {
      const label = container.querySelector(`label[for="${id}"]`);
      if (label?.textContent) return label.textContent.trim();
    }

    // 3. Check parent label
    const parentLabel = element.closest('label');
    if (parentLabel) {
      // Get text excluding the input itself
      const clone = parentLabel.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('input, [role="radio"], [role="checkbox"]').forEach(el => el.remove());
      const text = clone.textContent?.trim();
      if (text) return text;
    }

    // 4. Check adjacent span/div with text
    const parent = element.parentElement;
    if (parent) {
      const spans = parent.querySelectorAll('span, div');
      for (const span of spans) {
        if (span !== element && span.textContent?.trim()) {
          return span.textContent.trim();
        }
      }
    }

    return '';
  }
}
