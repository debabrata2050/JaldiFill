import { faker } from '@faker-js/faker';
import type { FormField } from '../common/store';

/**
 * Persona-based random data generator.
 * Supports all question types with realistic, varied responses.
 */

interface Persona {
  name: string;
  email: string;
  phone: string;
  company: string;
  jobTitle: string;
  city: string;
  locale: string;
  tone: 'formal' | 'casual' | 'technical' | 'friendly';
}

export class DataGenerator {

  private static currentPersona: Persona | null = null;

  /**
   * Generate a fresh persona for each submission to ensure diversity.
   */
  static generatePersona(seed: number): Persona {
    faker.seed(Math.floor(seed * 1000000));

    const tones: Persona['tone'][] = ['formal', 'casual', 'technical', 'friendly'];
    const persona: Persona = {
      name: faker.person.fullName(),
      email: faker.internet.email(),
      phone: faker.phone.number(),
      company: faker.company.name(),
      jobTitle: faker.person.jobTitle(),
      city: faker.location.city(),
      locale: faker.helpers.arrayElement(['en', 'en_US', 'en_GB', 'en_AU', 'en_IN']),
      tone: faker.helpers.arrayElement(tones),
    };

    this.currentPersona = persona;
    return persona;
  }

  /**
   * Generate an answer for a given field.
   */
  static async generateAnswer(field: FormField, seed: number): Promise<string> {
    // If manual override is set, use it
    if (field.manualOverride && field.manualOverride.trim()) {
      return field.manualOverride;
    }

    faker.seed(Math.floor(seed * 1000000 + field.title.length));

    switch (field.type) {
      case 'text':
      case 'textarea':
        return this.generateTextForTitle(field, seed);
      case 'radio':
      case 'checkbox':
      case 'dropdown':
        return this.generateChoiceIndex(field);
      case 'date':
        return this.generateDate();
      case 'rating':
        return this.generateRating(field);
      case 'ranking':
        return this.generateRankingOrder(field);
      case 'file':
        return 'SKIP'; // File uploads are not automated
      default:
        return faker.lorem.sentence();
    }
  }

  /**
   * Generate text based on the question title context.
   */
  private static async generateTextForTitle(field: FormField, seed: number): Promise<string> {
    const lowerTitle = field.title.toLowerCase();
    const persona = this.currentPersona;

    // Pattern matching for common field types
    if (lowerTitle.includes('name') && !lowerTitle.includes('company')) return persona?.name || faker.person.fullName();
    if (lowerTitle.includes('email') || lowerTitle.includes('e-mail')) return persona?.email || faker.internet.email();
    if (lowerTitle.includes('phone') || lowerTitle.includes('mobile') || lowerTitle.includes('contact number')) return persona?.phone || faker.phone.number();
    if (lowerTitle.includes('company') || lowerTitle.includes('organization') || lowerTitle.includes('organisation')) return persona?.company || faker.company.name();
    if (lowerTitle.includes('job') || lowerTitle.includes('role') || lowerTitle.includes('designation') || lowerTitle.includes('position')) return persona?.jobTitle || faker.person.jobTitle();
    if (lowerTitle.includes('city') || lowerTitle.includes('location')) return persona?.city || faker.location.city();
    if (lowerTitle.includes('country')) return faker.location.country();
    if (lowerTitle.includes('address')) return faker.location.streetAddress();
    if (lowerTitle.includes('zip') || lowerTitle.includes('postal') || lowerTitle.includes('pin')) return faker.location.zipCode();
    if (lowerTitle.includes('website') || lowerTitle.includes('url')) return faker.internet.url();
    if (lowerTitle.includes('age')) return String(faker.number.int({ min: 18, max: 65 }));
    if (lowerTitle.includes('gender')) return faker.helpers.arrayElement(['Male', 'Female', 'Non-binary', 'Prefer not to say']);
    if (lowerTitle.includes('department') || lowerTitle.includes('dept')) return faker.commerce.department();

    // For longer text fields or when AI is enabled, try Gemini
    if (field.useAI && (field.type === 'textarea' || lowerTitle.includes('describe') || lowerTitle.includes('explain') || lowerTitle.includes('feedback') || lowerTitle.includes('comment') || lowerTitle.includes('suggestion') || lowerTitle.includes('opinion'))) {
      try {
        const toneInstruction = persona?.tone === 'formal' ? 'Use a formal, professional tone.' :
          persona?.tone === 'casual' ? 'Use a casual, conversational tone.' :
          persona?.tone === 'technical' ? 'Use a technical, precise tone.' :
          'Use a friendly, warm tone.';

        const wordLimit = field.wordLimit ? `Keep it under ${field.wordLimit} words.` : '';
        const charLimit = field.charLimit ? `Keep it under ${field.charLimit} characters.` : (wordLimit ? '' : 'Keep it between 20-50 words.');

        const prompt = `Generate a realistic, unique answer for a survey/form field titled: "${field.title}". ${toneInstruction} ${wordLimit} ${charLimit} Respond ONLY with the answer text, no quotes or explanations. Make it sound like a real person wrote it. Seed: ${seed}`;

        const response = await new Promise<any>((resolve) => {
          chrome.runtime.sendMessage(
            { type: 'GENERATE_TEXT', prompt },
            resolve
          );
        });

        if (response && response.text && !response.error) {
          // Clean up the response
          let text = response.text.trim().replace(/^["']|["']$/g, '');
          if (field.charLimit && text.length > field.charLimit) {
            text = text.substring(0, field.charLimit - 3) + '...';
          }
          return text;
        }
      } catch (e) {
        console.warn('[Generator] Gemini failed, using faker fallback');
      }
    }

    // Faker fallback for open-ended text
    if (field.type === 'textarea') {
      const maxWords = field.wordLimit || 30;
      return faker.lorem.words({ min: 10, max: maxWords });
    }

    return faker.lorem.sentence({ min: 3, max: field.wordLimit || 10 });
  }

  /**
   * For radio/checkbox/dropdown: return the index of a randomly selected option.
   */
  private static generateChoiceIndex(field: FormField): string {
    if (!field.options || field.options.length === 0) return '0';

    if (field.type === 'checkbox') {
      // For checkboxes, select 1 to N options randomly
      const numSelections = faker.number.int({ min: 1, max: Math.min(field.options.length, 3) });
      const indices = faker.helpers.arrayElements(
        field.options.map((_, i) => i),
        numSelections
      );
      return indices.join(',');
    }

    // For radio/dropdown: pick one random option
    const index = faker.number.int({ min: 0, max: field.options.length - 1 });
    return String(index);
  }

  /**
   * Generate a logical random date.
   */
  private static generateDate(): string {
    const date = faker.date.between({ from: '2024-01-01', to: '2026-12-31' });
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const year = date.getFullYear();
    return `${month}/${day}/${year}`;
  }

  /**
   * Generate a natural-looking rating value.
   * Tends toward the positive end (3-5 on a 5-point scale) to look realistic.
   */
  private static generateRating(field: FormField): string {
    const max = field.options?.length || 5;
    // Weighted toward higher ratings (more realistic)
    const weights = Array.from({ length: max }, (_, i) => Math.pow(i + 1, 1.5));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    let random = Math.random() * totalWeight;
    for (let i = 0; i < max; i++) {
      random -= weights[i];
      if (random <= 0) return String(i);
    }
    return String(max - 1);
  }

  /**
   * Generate a random permutation for ranking questions.
   */
  private static generateRankingOrder(field: FormField): string {
    const count = field.options?.length || 0;
    const indices = Array.from({ length: count }, (_, i) => i);
    // Fisher-Yates shuffle
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    return indices.join(',');
  }
}
