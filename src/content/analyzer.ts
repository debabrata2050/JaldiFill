import type { FormField } from '../common/store';

/**
 * Event-driven form analyzer (recording mode).
 * Falls back / supplements the automatic scanner by recording user interactions.
 */
export class FormAnalyzer {
  private activeFields: Map<string, FormField> = new Map();
  private isRecording: boolean = false;
  private currentTitle: string = '';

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
      const titleEl = questionContainer.querySelector('[data-automation-id="questionTitle"], .office-form-question-title, span[role="heading"]');
      if (titleEl) {
        this.currentTitle = (titleEl.textContent || '').replace(/\*$/, '').trim();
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

    const input = target.closest('input, [role="radio"], [role="checkbox"]') as HTMLElement;
    if (input) {
      this.updateTitle(input);
      this.registerField(input as HTMLInputElement);
    }
  };

  private registerField(target: HTMLInputElement | HTMLTextAreaElement) {
    if (!this.currentTitle) return;

    const container = target.closest('[data-automation-id="questionItem"], [role="listitem"], .office-form-question') as HTMLElement;
    if (!container) return;

    let type: FormField['type'] = 'text';
    const role = target.getAttribute('role');
    const inputType = (target as HTMLInputElement).type;

    if (inputType === 'radio' || role === 'radio') type = 'radio';
    else if (inputType === 'checkbox' || role === 'checkbox') type = 'checkbox';
    else if (target.tagName === 'TEXTAREA') type = 'textarea';

    const allInputsInQuestion = Array.from(container.querySelectorAll('input, textarea, [role="radio"], [role="checkbox"]'));
    const index = allInputsInQuestion.indexOf(target);

    const id = `ROBUST|${this.currentTitle.trim()}|${type}|${index}`;

    const isRequired = container.querySelector('.office-form-required-star') !== null || target.getAttribute('aria-required') === 'true';

    if (!this.activeFields.has(id)) {
      this.activeFields.set(id, {
        id,
        title: this.currentTitle.trim(),
        type,
        required: isRequired,
        enabled: true,
        useAI: type === 'text' || type === 'textarea',
      });
      console.log(`[FormAutomation] Learned field: ${this.currentTitle} -> Index ${index} (${type})`);
    }
  }
}
