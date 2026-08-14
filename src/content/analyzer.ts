import type { FormField } from '../common/store';

/**
 * Event-driven form analyzer (recording mode).
 * Falls back / supplements the automatic scanner by recording user interactions.
 */
export class FormAnalyzer {
  private activeFields: Map<string, FormField> = new Map();
  private isRecording: boolean = false;
  private currentTitle: string = '';
  private currentQuestionId: string = '';

  startRecording() {
    this.isRecording = true;
    this.activeFields.clear();

    document.addEventListener('focusin', this.handleFocus, true);
    document.addEventListener('change', this.handleChange, true);
    document.addEventListener('click', this.handleClick, true);

    console.log('[FormAutomation] Recording mode started.');
  }

  stopRecording(): FormField[] {
    this.isRecording = false;
    document.removeEventListener('focusin', this.handleFocus, true);
    document.removeEventListener('change', this.handleChange, true);
    document.removeEventListener('click', this.handleClick, true);

    console.log('[FormAutomation] Recording mode stopped.', this.activeFields);
    return Array.from(this.activeFields.values());
  }

  private handleFocus = (e: Event) => {
    if (!this.isRecording) return;
    const target = e.target as HTMLElement;
    this.updateTitle(target);
  };

  private updateTitle(target: HTMLElement) {
    const questionContainer = target.closest('[data-automation-id="questionItem"], [role="listitem"], .office-form-question');
    if (questionContainer) {
      const qIdEl = questionContainer.querySelector('[id^="QuestionId_"]');
      this.currentQuestionId = qIdEl?.id || questionContainer.id || '';

      const ordinalEl = questionContainer.querySelector('[data-automation-id="questionOrdinal"], .-hY-219, .-hY-221');
      const ordinal = ordinalEl?.textContent?.trim() || '';

      const titleEl = questionContainer.querySelector(
        '[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]'
      );

      if (titleEl) {
        const clone = titleEl.cloneNode(true) as HTMLElement;
        clone.querySelectorAll(
          '[id^="QuestionInfo_"], [data-automation-id="requiredStar"], .css-90, [role="note"], [role="log"], [data-automation-id="questionOrdinal"]'
        ).forEach(el => el.remove());
        const clean = clone.textContent?.replace(/\*$/, '').replace(/\s+/g, ' ').trim() || '';
        this.currentTitle = ordinal ? `${ordinal} ${clean}` : clean;
      }
    }
  }

  private handleChange = (e: Event) => {
    if (!this.isRecording) return;
    const target = e.target as HTMLInputElement | HTMLTextAreaElement;
    this.registerField(target);
  };

  private handleClick = (e: Event) => {
    if (!this.isRecording) return;
    const target = e.target as HTMLElement;

    const input = target.closest('input, textarea, [role="radio"], [role="checkbox"], button, [data-automation-id="npsCell"]') as HTMLElement;
    if (input) {
      this.updateTitle(input);
      this.registerField(input as HTMLInputElement);
    }
  };

  private registerField(target: HTMLElement) {
    if (!this.currentTitle) return;

    const container = target.closest('[data-automation-id="questionItem"], [role="listitem"], .office-form-question') as HTMLElement;
    if (!container) return;

    let type: FormField['type'] = 'text';
    const role = target.getAttribute('role');
    const inputType = (target as HTMLInputElement).type;

    if (container.querySelector('[data-automation-id="npsContainer"]')) {
      type = 'nps';
    } else if (container.querySelector('[aria-label*="Star"], [data-automation-id="ratingItem"]')) {
      type = 'rating';
    } else if (container.querySelector('[data-automation-id="dateContainer"], .ms-DatePicker')) {
      type = 'date';
    } else if (container.querySelector('.lrp-ranking-container, [data-automation-id="rankingItemContent"]')) {
      type = 'ranking';
    } else if (inputType === 'radio' || role === 'radio') {
      type = 'radio';
    } else if (inputType === 'checkbox' || role === 'checkbox') {
      type = 'checkbox';
    } else if (target.tagName === 'TEXTAREA') {
      type = 'textarea';
    }

    const qId = this.currentQuestionId || `QuestionId_${this.activeFields.size + 1}`;
    const isRequired = container.querySelector('[data-automation-id="requiredStar"], .office-form-required-star') !== null || target.getAttribute('aria-required') === 'true';

    // Extract options if choice type
    let options: string[] | undefined;
    if (type === 'radio' || type === 'checkbox') {
      const choiceItems = container.querySelectorAll('[data-automation-id="choiceItem"], [role="radio"], [role="checkbox"]');
      if (choiceItems.length > 0) {
        options = Array.from(choiceItems).map(item => {
          const textEl = item.querySelector('.text-format-content, label, span[data-automation-value]');
          return textEl?.textContent?.trim() || item.getAttribute('data-automation-value') || '';
        }).filter(Boolean);
      }
    }

    if (!this.activeFields.has(this.currentTitle)) {
      this.activeFields.set(this.currentTitle, {
        id: qId,
        title: this.currentTitle,
        questionId: qId,
        type,
        required: isRequired,
        options,
        enabled: true,
        useAI: type === 'text' || type === 'textarea',
      });
      console.log(`[FormAutomation] Learned question: ${this.currentTitle} (${type})`);
    }
  }
}
