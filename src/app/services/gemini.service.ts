import { Injectable, inject } from '@angular/core';
import { RuntimeConfigService } from './runtime-config.service';

@Injectable({
  providedIn: 'root'
})
export class GeminiService {
  private runtimeConfig = inject(RuntimeConfigService);

  async generateResponse(systemInstruction: string, prompt: string): Promise<string> {
    const apiKey = this.runtimeConfig.geminiApiKey();

    if (!apiKey) {
      return '⚠️ System: Gemini API key is missing. Add it in the AI platform header before using REST orchestration.';
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2
          }
        })
      });

      const data = await response.json();
      
      if (data.error) {
        console.error('Gemini API Error:', data.error);
        return `⚠️ API Error: ${data.error.message}`;
      }

      return data.candidates[0].content.parts[0].text;
    } catch (e: any) {
      console.error('Gemini Request Failed:', e);
      return `⚠️ Network Error: ${e.message}`;
    }
  }
}
