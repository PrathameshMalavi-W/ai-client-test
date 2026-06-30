import { Injectable, signal } from '@angular/core';
import { Merchant } from '../models/types';

@Injectable({
  providedIn: 'root'
})
export class MerchantRegistryService {
  
  // The global list of merchants available to the AI Client
  public readonly merchants = signal<Merchant[]>([
    {
      id: 'flower-shop-rest',
      name: 'Flower Shop (REST API)',
      url: 'http://localhost:8182',
      type: 'rest'
    },
    {
      id: 'cymbal-retail-a2a',
      name: 'Cymbal Retail (A2A Agent)',
      url: 'http://localhost:10999',
      type: 'a2a'
    }
  ]);

  public readonly activeMerchant = signal<Merchant>(this.merchants()[0]);

  setActive(id: string) {
    const found = this.merchants().find(m => m.id === id);
    if (found) {
      this.activeMerchant.set(found);
    }
  }
}
