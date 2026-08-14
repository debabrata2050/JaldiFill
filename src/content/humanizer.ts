/**
 * Human-like interaction engine.
 * Simulates realistic mouse movements (Bézier curves), typing with jitter,
 * dropdown interactions, rating clicks, date picker interactions, and ranking drag-and-drop.
 */
export class Humanizer {
  static entropyDisabled = false;
  static speed: 'slow' | 'normal' | 'fast' = 'normal';

  // ─── Timing ──────────────────────────────────────────────────────────

  static async sleep(min: number, max: number) {
    if (this.entropyDisabled) return Promise.resolve();
    const mult = this.speed === 'fast' ? 0.2 : this.speed === 'slow' ? 1.25 : 0.55;
    const effectiveMin = Math.max(5, Math.floor(min * mult));
    const effectiveMax = Math.max(effectiveMin, Math.floor(max * mult));
    const delay = Math.floor(Math.random() * (effectiveMax - effectiveMin + 1) + effectiveMin);
    return new Promise(resolve => setTimeout(resolve, delay));
  }

  // ─── Mouse Movement (Bézier curve approximation) ─────────────────────

  /**
   * Dispatch a series of mousemove events along a Bézier curve from current position to target.
   * This creates non-linear, human-like cursor trajectories.
   */
  static async simulateMousePath(targetElement: HTMLElement) {
    if (this.entropyDisabled) return;
    if (this.speed === 'fast') {
      const rect = targetElement.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
      return;
    }

    const rect = targetElement.getBoundingClientRect();
    const targetX = rect.left + rect.width / 2 + (Math.random() * 8 - 4);
    const targetY = rect.top + rect.height / 2 + (Math.random() * 8 - 4);

    // Start from a random nearby position
    const startX = targetX + (Math.random() * 120 - 60);
    const startY = targetY + (Math.random() * 120 - 60);

    // Generate Bézier control points for natural curve
    const cp1x = startX + (targetX - startX) * 0.3 + (Math.random() * 30 - 15);
    const cp1y = startY + (targetY - startY) * 0.1 + (Math.random() * 30 - 15);
    const cp2x = startX + (targetX - startX) * 0.7 + (Math.random() * 20 - 10);
    const cp2y = startY + (targetY - startY) * 0.9 + (Math.random() * 20 - 10);

    const steps = this.speed === 'slow' ? 10 : 4;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = u * u * u * startX + 3 * u * u * t * cp1x + 3 * u * t * t * cp2x + t * t * t * targetX;
      const y = u * u * u * startY + 3 * u * u * t * cp1y + 3 * u * t * t * cp2y + t * t * t * targetY;

      document.dispatchEvent(new MouseEvent('mousemove', {
        clientX: x,
        clientY: y,
        bubbles: true,
      }));

      const delay = this.speed === 'slow' ? 12 : 5;
      await new Promise(r => setTimeout(r, delay));
    }
  }

  // ─── Click ───────────────────────────────────────────────────────────

  static async simulateMouseClick(element: HTMLElement) {
    if (this.entropyDisabled) {
      // Fast mode: minimal events, no delays
      element.scrollIntoView({ behavior: 'auto', block: 'center' });
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
      try { element.click(); } catch {}
      
      const innerInput = element.querySelector('input') || (element.tagName === 'INPUT' ? element : null) as HTMLInputElement | null;
      if (innerInput && (innerInput.type === 'radio' || innerInput.type === 'checkbox')) {
        innerInput.checked = true;
        innerInput.dispatchEvent(new Event('input', { bubbles: true }));
        innerInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise(r => setTimeout(r, 20));
      return;
    }

    if (this.speed === 'fast') {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
      element.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
      try { element.click(); } catch {}
      const innerInput = element.querySelector('input') || (element.tagName === 'INPUT' ? element : null) as HTMLInputElement | null;
      if (innerInput && (innerInput.type === 'radio' || innerInput.type === 'checkbox')) {
        innerInput.checked = true;
        innerInput.dispatchEvent(new Event('input', { bubbles: true }));
        innerInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await this.sleep(30, 80);
      return;
    }

    // Normal / Slow mode: human simulation
    const scrollBehavior = this.speed === 'slow' ? 'smooth' : 'auto';
    element.scrollIntoView({ behavior: scrollBehavior as ScrollBehavior, block: 'center' });
    await this.sleep(80, 250);

    // Move cursor along Bézier path to element
    await this.simulateMousePath(element);

    // Mouse event sequence
    element.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await this.sleep(10, 40);
    element.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    await this.sleep(10, 30);
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await this.sleep(15, 50);
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
    try { element.click(); } catch {}

    const innerInput = element.querySelector('input') || (element.tagName === 'INPUT' ? element : null) as HTMLInputElement | null;
    if (innerInput && (innerInput.type === 'radio' || innerInput.type === 'checkbox')) {
      innerInput.checked = true;
      innerInput.dispatchEvent(new Event('input', { bubbles: true }));
      innerInput.dispatchEvent(new Event('change', { bubbles: true }));
    }

    await this.sleep(30, 100);
  }

  // ─── Typing ──────────────────────────────────────────────────────────

  static async simulateTyping(element: HTMLInputElement | HTMLTextAreaElement, text: string) {
    if (this.entropyDisabled) {
      element.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
        || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(element, text);
      } else {
        element.value = text;
      }
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.blur();
      await new Promise(r => setTimeout(r, 20));
      return;
    }

    if (this.speed === 'fast') {
      await this.simulateMouseClick(element);
      element.focus();
      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
          || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) {
          setter.call(element, element.value + char);
        } else {
          element.value += char;
        }
        element.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(r => setTimeout(r, 8));
      }
      element.dispatchEvent(new Event('change', { bubbles: true }));
      element.blur();
      await this.sleep(30, 70);
      return;
    }

    // Normal / Slow mode: human-like typing
    await this.simulateMouseClick(element);
    element.focus();
    await this.sleep(40, 120);

    // Clear existing text with realistic backspace sequence
    if (element.value.length > 0) {
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
        || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (nativeInputValueSetter) {
        nativeInputValueSetter.call(element, '');
      } else {
        element.value = '';
      }
      element.dispatchEvent(new Event('input', { bubbles: true }));
      element.dispatchEvent(new Event('change', { bubbles: true }));
      await this.sleep(30, 80);
    }

    // Type character by character with realistic jitter
    for (let i = 0; i < text.length; i++) {
      const char = text[i];

      element.dispatchEvent(new KeyboardEvent('keydown', {
        key: char, code: `Key${char.toUpperCase()}`,
        bubbles: true, cancelable: true,
      }));

      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
        || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) {
        setter.call(element, element.value + char);
      } else {
        element.value += char;
      }

      element.dispatchEvent(new Event('input', { bubbles: true }));

      element.dispatchEvent(new KeyboardEvent('keyup', {
        key: char, code: `Key${char.toUpperCase()}`,
        bubbles: true, cancelable: true,
      }));

      let delay: number;
      const baseMult = this.speed === 'slow' ? 1.4 : 0.6;
      const rand = Math.random();
      if (rand < 0.04) {
        delay = (120 + Math.random() * 180) * baseMult;
      } else if (char === ' ') {
        delay = (30 + Math.random() * 50) * baseMult;
      } else {
        delay = (15 + Math.random() * 35) * baseMult;
      }
      await this.sleep(delay, delay + 8);
    }

    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.blur();
    await this.sleep(60, 180);
  }

  // ─── Dropdown ────────────────────────────────────────────────────────

  /**
   * Simulate selecting an option from a dropdown.
   * Handles both native <select> and custom Fluent UI / MS Forms dropdowns.
   */
  static async simulateDropdownSelect(container: Element, optionIndex: number) {
    // Try native <select> first
    const select = container.querySelector('select') as HTMLSelectElement | null;
    if (select) {
      await this.simulateMouseClick(select);
      await this.sleep(200, 500);
      select.selectedIndex = optionIndex;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await this.sleep(100, 300);
      return;
    }

    // Custom dropdown — click to open, then click option
    const trigger = container.querySelector('[role="combobox"], [data-automation-id="dropdownTitle"], .office-form-dropdown') as HTMLElement | null;
    if (trigger) {
      await this.simulateMouseClick(trigger);
      await this.sleep(300, 700); // Wait for dropdown to open

      // Find and click the option
      const options = document.querySelectorAll('[role="option"], .office-form-dropdown-option');
      if (options[optionIndex]) {
        await this.sleep(100, 300);
        await this.simulateMouseClick(options[optionIndex] as HTMLElement);
      }
      await this.sleep(100, 300);
    }
  }

  // ─── Rating ──────────────────────────────────────────────────────────

  /**
   * Simulate clicking a rating value (star or number).
   */
  static async simulateRating(container: Element, ratingIndex: number) {
    const targetByPos = container.querySelector(`[aria-posinset="${ratingIndex + 1}"]`) as HTMLElement | null;
    if (targetByPos) {
      await this.simulateMouseClick(targetByPos);
      return;
    }

    const items = container.querySelectorAll(
      '[aria-label*="Star"], [data-automation-id="ratingItem"], [role="radio"], .office-form-rating-item, button[aria-label]'
    );
    if (items[ratingIndex]) {
      await this.simulateMouseClick(items[ratingIndex] as HTMLElement);
    }
  }

  // ─── Net Promoter Score® (NPS) ────────────────────────────────────────

  /**
   * Simulate selecting a Net Promoter Score (0-10).
   */
  static async simulateNPS(container: Element, score: number | string) {
    const scoreStr = String(score).trim();
    
    // Try finding by ID / value / aria-label
    const input = (
      container.querySelector(`[data-automation-id="npsCell"] input[value="${scoreStr}"]`) ||
      container.querySelector(`input[id$="-${scoreStr}"]`) ||
      container.querySelector(`input[aria-label="${scoreStr}"]`)
    ) as HTMLElement | null;

    if (input) {
      const label = container.querySelector(`label[for="${input.id}"]`) as HTMLElement | null;
      if (label) {
        await this.simulateMouseClick(label);
      } else {
        await this.simulateMouseClick(input);
      }
      return;
    }

    // Fallback: nth cell in NPS container
    const cells = container.querySelectorAll('[data-automation-id="npsCell"]');
    const idx = parseInt(scoreStr) || 0;
    if (cells[idx]) {
      await this.simulateMouseClick(cells[idx] as HTMLElement);
    }
  }

  // ─── Date Picker ─────────────────────────────────────────────────────

  /**
   * Simulate entering a date into a date field.
   */
  static async simulateDateInput(container: Element, dateString: string) {
    const input = (
      container.querySelector('[data-automation-id="dateContainer"] input') ||
      container.querySelector('input[aria-label="Date picker"]') ||
      container.querySelector('.ms-DatePicker input') ||
      container.querySelector('input[type="date"], input[type="text"], input')
    ) as HTMLInputElement | null;
    if (input) {
      await this.simulateTyping(input, dateString);
    }
  }

  // ─── Ranking (Drag & Drop) ──────────────────────────────────────────

  /**
   * Simulate reordering ranking items using button clicks (up/down arrows).
   */
  static async simulateRanking(container: Element, desiredOrder: number[]) {
    const items = container.querySelectorAll('.rank-item, [data-automation-id="rankingItemContent"], [role="option"]');
    if (items.length === 0) return;

    for (const targetIndex of desiredOrder) {
      const upBtn = container.querySelector(`[data-from="${targetIndex}"][aria-label*="up"]`) as HTMLElement | null;
      if (upBtn && !upBtn.hasAttribute('disabled')) {
        await this.simulateMouseClick(upBtn);
        await this.sleep(150, 300);
      }
    }
  }

  // ─── Utility ─────────────────────────────────────────────────────────

  /**
   * Find and click the submit button with human-like behavior.
   */
  static async findAndClickSubmit(): Promise<boolean> {
    const submitBtn = (
      document.querySelector('button[data-automation-id="submitButton"]') ||
      document.querySelector('.office-form-bottom-button') ||
      document.querySelector('button.office-form-theme-button') ||
      Array.from(document.querySelectorAll('button')).find(
        b => b.textContent?.includes('Submit') || b.textContent?.includes('Next')
      )
    ) as HTMLElement | null;

    if (submitBtn) {
      await this.sleep(300, 800); // Faster pause before submitting
      await this.simulateMouseClick(submitBtn);
      return true;
    }
    return false;
  }

  /**
   * Find and click the "Submit another response" link.
   */
  static async findAndClickSubmitAnother(): Promise<boolean> {
    await this.sleep(1000, 2000); // Faster wait for confirmation page to load

    const link = (
      document.querySelector('[data-automation-id="submitAnother"]') ||
      document.querySelector('a[data-automation-id="submitAnotherResponse"]') ||
      document.querySelector('.office-form-submit-another-response') ||
      Array.from(document.querySelectorAll('a, button, [role="link"]')).find(
        el => el.textContent?.includes('Submit another response') || el.textContent?.includes('another response')
      )
    ) as HTMLElement | null;

    if (link) {
      await this.simulateMouseClick(link);
      await this.sleep(1000, 3000); // Faster wait for form to reload
      return true;
    }
    return false;
  }
}
