import { Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';

const STORAGE_KEY = 'ucp-angular-client.geminiApiKey';
const PLACEHOLDER_KEY = 'REPLACE_WITH_YOUR_GEMINI_API_KEY';

@Injectable({
  providedIn: 'root'
})
export class RuntimeConfigService {
  readonly geminiApiKey = signal(this.loadInitialApiKey());

  setGeminiApiKey(value: string) {
    const normalizedValue = value.trim();
    this.geminiApiKey.set(normalizedValue);

    if (!this.storageAvailable()) {
      return;
    }

    if (normalizedValue) {
      globalThis.localStorage.setItem(STORAGE_KEY, normalizedValue);
      return;
    }

    globalThis.localStorage.removeItem(STORAGE_KEY);
  }

  private loadInitialApiKey() {
    const storedApiKey = this.storageAvailable()
      ? globalThis.localStorage.getItem(STORAGE_KEY)
      : null;
    if (storedApiKey) {
      return storedApiKey;
    }

    return environment.geminiApiKey === PLACEHOLDER_KEY
      ? ''
      : environment.geminiApiKey;
  }

  private storageAvailable() {
    return typeof globalThis.localStorage !== 'undefined';
  }
}
