import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import {
  ChatMessage,
  Checkout,
  FulfillmentGroup,
  FulfillmentMethod,
  Merchant,
  PaymentHandler,
  PaymentMethod,
  Product,
  UcpCapability,
  UcpProfile
} from '../models/types';
import { DEMO_PAYMENT_METHODS } from '../data/mock-payment-methods';
import { GeminiService } from './gemini.service';
import {
  getPlatformProfileUrl,
  intersectCapabilities,
  intersectPaymentHandlers,
  normalizeUcpProfile
} from '../utils/ucp-profile';

type A2APart =
  | { type: 'text'; text: string }
  | { type: 'data'; data: Record<string, unknown> };

type PendingCheckoutStep =
  | 'fulfillment_destination'
  | 'fulfillment_option'
  | 'payment'
  | null;

type ParsedDestination = {
  id: string;
  street_address: string;
  city?: string;
  region?: string;
  postal_code?: string;
  address_country?: string;
};

@Injectable({
  providedIn: 'root'
})
export class AgentCommunicationService {
  private http = inject(HttpClient);
  private gemini = inject(GeminiService);

  public messages = signal<ChatMessage[]>([]);
  public currentProfile = signal<UcpProfile | null>(null);
  public platformProfile = signal<UcpProfile | null>(null);
  public negotiatedCapabilities = signal<UcpCapability[]>([]);
  public negotiatedPaymentHandlers = signal<PaymentHandler[]>([]);

  private currentMerchant: Merchant | null = null;
  private a2aContextId: string | null = null;
  private a2aTaskId: string | null = null;
  private latestCheckout: Checkout | null = null;
  private latestCatalogProducts: Product[] = [];
  private pendingCheckoutStep: PendingCheckoutStep = null;
  private platformProfileLoad: Promise<UcpProfile | null> | null = null;

  private readonly a2aExtensionUrl =
    'https://ucp.dev/2026-01-23/specification/overview?v=2026-01-23';

  private readonly defaultBuyer = {
    full_name: 'John Doe',
    email: 'john.doe@example.com'
  };

  async discover(merchant: Merchant): Promise<UcpProfile | null> {
    this.currentMerchant = merchant;
    this.a2aContextId = null;
    this.a2aTaskId = null;
    this.latestCheckout = null;
    this.latestCatalogProducts = [];
    this.pendingCheckoutStep = null;

    try {
      const [platformProfile, response] = await Promise.all([
        this.ensurePlatformProfileLoaded(),
        firstValueFrom(this.http.get<unknown>(`${merchant.url}/.well-known/ucp`))
      ]);
      const normalized = normalizeUcpProfile(response);
      this.currentProfile.set(normalized);
      this.syncNegotiation(platformProfile, normalized);
      return normalized;
    } catch (error) {
      console.error('Discovery failed', error);
      this.currentProfile.set(null);
      this.syncNegotiation(this.platformProfile(), null);
      return null;
    }
  }

  async sendMessage(merchant: Merchant, text: string) {
    this.currentMerchant = merchant;
    this.addMessage({
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: new Date()
    });

    if (merchant.type === 'a2a') {
      await this.sendA2AMessage(merchant, [{ type: 'text', text }]);
      return;
    }

    await this.handleRestRequest(merchant, text);
  }

  async addProductToCheckout(merchant: Merchant, product: Product) {
    this.currentMerchant = merchant;

    if (merchant.type === 'a2a') {
      await this.sendA2AMessage(
        merchant,
        [
          {
            type: 'data',
            data: {
              action: 'add_to_checkout',
              product_id: product.id,
              quantity: 1
            }
          }
        ],
        true
      );
      return;
    }

    await this.upsertRestCheckout(merchant, [product.id]);
  }

  async beginPayment(merchant: Merchant, checkout: Checkout) {
    this.currentMerchant = merchant;
    this.latestCheckout = checkout;

    if (merchant.type === 'a2a' && checkout.status !== 'ready_for_complete') {
      await this.sendA2AMessage(
        merchant,
        [{ type: 'data', data: { action: 'start_payment' } }],
        true
      );
      return;
    }

    if (merchant.type === 'rest' && this.hasCapability('dev.ucp.shopping.fulfillment')) {
      const fulfillmentReady = this.isFulfillmentReady(checkout);
      if (!fulfillmentReady) {
        const preparedCheckout = await this.ensureFulfillmentInitialized(merchant, checkout);
        if (preparedCheckout && !this.isFulfillmentReady(preparedCheckout)) {
          this.presentCheckoutGuidance(
            preparedCheckout,
            'This checkout needs fulfillment before payment.'
          );
          return;
        }
        if (preparedCheckout) {
          checkout = preparedCheckout;
        }
      }
    }

    const methods = this.resolvePaymentMethods(checkout);
    if (!methods.length) {
      this.addMessage({
        id: crypto.randomUUID(),
        role: 'system',
        content:
          'No client-side payment handler is available for this checkout yet. The next step is to wire the discovered merchant payment handler to a client payment provider.',
        timestamp: new Date()
      });
      return;
    }

    this.pendingCheckoutStep = 'payment';
    this.addMessage({
      id: crypto.randomUUID(),
      role: 'assistant',
      content: 'Choose a payment method to complete this checkout.',
      timestamp: new Date(),
      paymentMethods: methods,
      paymentCheckoutId: checkout.id
    });
  }

  async payWithMethod(
    merchant: Merchant,
    checkout: Checkout,
    paymentMethod: PaymentMethod
  ) {
    this.currentMerchant = merchant;
    this.latestCheckout = checkout;

    this.addMessage({
      id: crypto.randomUUID(),
      role: 'user',
      content: `Pay with ${paymentMethod.display.brand} ending in ${paymentMethod.display.last_digits}`,
      timestamp: new Date()
    });

    if (merchant.type === 'a2a') {
      await this.sendA2AMessage(
        merchant,
        [
          { type: 'data', data: { action: 'complete_checkout' } },
          {
            type: 'data',
            data: {
              'a2a.ucp.checkout.payment_data':
                this.toPaymentInstrument(paymentMethod),
              'a2a.ucp.checkout.risk_signals': {
                client: 'ucp-angular-client',
                flow: 'mock-payment'
              }
            }
          }
        ],
        true
      );
      return;
    }

    await this.completeRestCheckout(merchant, checkout, paymentMethod);
  }

  async selectFulfillmentDestination(
    merchant: Merchant,
    checkout: Checkout,
    methodId: string,
    destinationId: string
  ) {
    this.currentMerchant = merchant;

    const method = checkout.fulfillment?.methods?.find(
      (entry) => entry.id === methodId
    );
    if (!method) {
      return;
    }

    const payload = this.buildCheckoutUpdatePayload(checkout, {
      fulfillment: {
        methods: [
          {
            id: method.id,
            type: method.type,
            line_item_ids: method.line_item_ids,
            selected_destination_id: destinationId
          }
        ]
      }
    });

    const updatedCheckout = await this.updateRestCheckout(merchant, checkout.id, payload);

    if (updatedCheckout) {
      const checkoutWithOptionSelection =
        (await this.autoSelectSingleFulfillmentOption(merchant, updatedCheckout)) ??
        updatedCheckout;
      this.presentCheckoutGuidance(
        checkoutWithOptionSelection,
        'I updated the checkout with the selected fulfillment destination.'
      );
    }
  }

  async selectFulfillmentOption(
    merchant: Merchant,
    checkout: Checkout,
    methodId: string,
    groupId: string,
    optionId: string
  ) {
    this.currentMerchant = merchant;

    const method = checkout.fulfillment?.methods?.find(
      (entry) => entry.id === methodId
    );
    const group = method?.groups?.find((entry) => entry.id === groupId);
    if (!method || !group) {
      return;
    }

    const payload = this.buildCheckoutUpdatePayload(checkout, {
      fulfillment: {
        methods: [
          {
            id: method.id,
            type: method.type,
            line_item_ids: method.line_item_ids,
            selected_destination_id: method.selected_destination_id,
            groups: [
              {
                id: group.id,
                line_item_ids: group.line_item_ids,
                selected_option_id: optionId
              }
            ]
          }
        ]
      }
    });

    const updatedCheckout = await this.updateRestCheckout(merchant, checkout.id, payload);

    if (updatedCheckout) {
      this.presentCheckoutGuidance(
        updatedCheckout,
        'I updated the checkout with the selected fulfillment option.'
      );
    }
  }

  getActiveCheckout(): Checkout | null {
    return this.latestCheckout;
  }

  private async handleRestRequest(merchant: Merchant, text: string) {
    if (await this.handlePendingCheckoutConversation(merchant, text)) {
      return;
    }

    const plan = await this.planRestAction(text);
    if (!plan) {
      this.addAssistantText(
        'I could not decide the next UCP action from that request.'
      );
      return;
    }

    if (plan.reply) {
      this.addAssistantText(plan.reply);
    }

    for (const action of plan.actions ?? []) {
      const type = action?.type;

      if (type === 'SEARCH_CATALOG') {
        if (!this.hasCapability('dev.ucp.shopping.catalog.search')) {
          this.addAssistantText(
            'This merchant does not advertise UCP catalog search, so I cannot browse products through the REST capability surface.'
          );
          continue;
        }

        const products = await this.searchCatalog(
          merchant,
          action.query ?? text,
          action.mode !== 'create_checkout'
        );

        if (action.mode === 'create_checkout') {
          if (products.length === 1) {
            await this.upsertRestCheckout(merchant, [
              { id: products[0].id, quantity: action.quantity ?? 1 }
            ]);
            continue;
          }

          this.addMessage({
            id: crypto.randomUUID(),
            role: 'assistant',
            content: products.length
              ? 'I found multiple merchant products. Pick the exact product card to continue checkout.'
              : 'The merchant catalog search did not return a product I can checkout.',
            timestamp: new Date(),
            products
          });
        }
        continue;
      }

      if (type === 'CREATE_CHECKOUT') {
        await this.upsertRestCheckout(merchant, action.items ?? []);
        continue;
      }

      if (type === 'ADD_TO_CHECKOUT') {
        await this.upsertRestCheckout(merchant, action.items ?? []);
        continue;
      }

      if (type === 'SHOW_CHECKOUT') {
        if (this.latestCheckout) {
          this.presentCheckoutGuidance(
            this.latestCheckout,
            'Here is the current checkout state from the merchant.'
          );
        }
        continue;
      }

      if (type === 'START_PAYMENT') {
        if (this.latestCheckout) {
          await this.beginPayment(merchant, this.latestCheckout);
        } else {
          this.addAssistantText(
            'There is no active checkout yet. I need a checkout before I can drive payment.'
          );
        }
      }
    }
  }

  private async planRestAction(userText: string) {
    const profile = this.currentProfile();
    const capabilityNames = profile?.capabilities.map((capability) => capability.name) ?? [];
    const visibleProducts = this.latestCatalogProducts.map((product) => ({
      id: product.id,
      title: product.title,
      brand: product.brand
    }));
    const checkoutSummary = this.latestCheckout
      ? {
          id: this.latestCheckout.id,
          status: this.latestCheckout.status,
          line_items: this.latestCheckout.line_items.map((lineItem) => ({
            id: lineItem.id,
            item_id: lineItem.item.id,
            title: lineItem.item.title,
            quantity: lineItem.quantity
          }))
        }
      : null;

    const prompt = `
You are the orchestration layer for a UCP REST shopping platform client.
Decide the next UCP action from the shopper message.

Merchant capabilities:
${JSON.stringify(capabilityNames, null, 2)}

Visible catalog products from prior merchant responses:
${JSON.stringify(visibleProducts, null, 2)}

Current checkout:
${JSON.stringify(checkoutSummary, null, 2)}

Rules:
- Do not invent merchant product ids.
- If the user asks to browse, search, show, or buy products and catalog search is available, use SEARCH_CATALOG.
- If the user wants to buy something found via natural language, prefer SEARCH_CATALOG with mode=create_checkout.
- Use CREATE_CHECKOUT or ADD_TO_CHECKOUT only when exact merchant product ids are already known from visible products or current checkout.
- If the user wants to pay or complete, use START_PAYMENT.
- If no action is possible from merchant capabilities, return NOOP with a brief explanation.
- Output only JSON.

Allowed action shapes:
{
  "reply": "optional short assistant message",
  "actions": [
    { "type": "SEARCH_CATALOG", "query": "roses", "mode": "show" | "create_checkout", "quantity": 1 },
    { "type": "CREATE_CHECKOUT", "items": [{ "id": "bouquet_roses", "quantity": 1 }] },
    { "type": "ADD_TO_CHECKOUT", "items": [{ "id": "bouquet_roses", "quantity": 1 }] },
    { "type": "SHOW_CHECKOUT" },
    { "type": "START_PAYMENT" },
    { "type": "NOOP" }
  ]
}

Shopper message:
${userText}
`;

    const rawResponse = await this.gemini.generateResponse(prompt, userText);
    try {
      const cleanJson = rawResponse
        .replace(/```json/g, '')
        .replace(/```/g, '')
        .trim();
      return JSON.parse(cleanJson);
    } catch {
      return {
        reply: rawResponse,
        actions: [{ type: 'NOOP' }]
      };
    }
  }

  private async searchCatalog(
    merchant: Merchant,
    query: string,
    emitMessage = true
  ) {
    try {
      const response = await firstValueFrom(
        this.http.post<any>(
          `${merchant.url}/catalog/search`,
          { query },
          { headers: this.buildUcpHeaders() }
        )
      );

      const products = Array.isArray(response?.products)
        ? response.products.map((product: unknown) => this.normalizeProduct(product))
        : [];
      this.latestCatalogProducts = products;

      if (emitMessage) {
        this.addMessage({
          id: crypto.randomUUID(),
          role: 'assistant',
          content: products.length
            ? 'Here are the products returned by the merchant catalog.'
            : 'The merchant catalog search completed, but it returned no products.',
          timestamp: new Date(),
          products
        });
      }
      return products;
    } catch (error: any) {
      const detail = error?.error?.detail ?? error?.message ?? 'Unknown error';
      if (emitMessage) {
        this.addMessage({
          id: crypto.randomUUID(),
          role: 'system',
          content: `Catalog search failed: ${detail}`,
          timestamp: new Date()
        });
      }
      return [];
    }
  }

  private async upsertRestCheckout(
    merchant: Merchant,
    items: Array<{ id: string; quantity?: number }> | string[]
  ) {
    const normalizedItems = items.map((item) =>
      typeof item === 'string' ? { id: item, quantity: 1 } : { id: item.id, quantity: item.quantity ?? 1 }
    );

    if (this.latestCheckout) {
      const mergedLineItems = this.mergeLineItems(this.latestCheckout, normalizedItems);
      const payload = this.buildCheckoutUpdatePayload(this.latestCheckout, {
        line_items: mergedLineItems
      });

      const updatedCheckout = await this.updateRestCheckout(
        merchant,
        this.latestCheckout.id,
        payload
      );

      if (updatedCheckout) {
        await this.presentCheckoutAfterMutation(
          merchant,
          updatedCheckout,
          'I updated the checkout using the merchant item selection.'
        );
      }
      return;
    }

    const payload = {
      currency: 'USD',
      buyer: this.defaultBuyer,
      payment: {
        instruments: [],
        selected_instrument_id: null,
        handlers: this.currentProfile()?.paymentHandlers ?? []
      },
      line_items: normalizedItems.map((item) => ({
        item: { id: item.id },
        quantity: item.quantity ?? 1
      }))
    };

    try {
      const response = await firstValueFrom(
        this.http.post<unknown>(`${merchant.url}/checkout-sessions`, payload, {
          headers: this.buildUcpHeaders()
        })
      );

      const checkout = this.normalizeCheckout(response);
      await this.presentCheckoutAfterMutation(
        merchant,
        checkout,
        'I created a checkout from merchant item identifiers.'
      );
    } catch (error: any) {
      const detail = error?.error?.detail ?? error?.message ?? 'Unknown error';
      this.addMessage({
        id: crypto.randomUUID(),
        role: 'system',
        content: `Failed to create checkout: ${detail}`,
        timestamp: new Date()
      });
    }
  }

  private async completeRestCheckout(
    merchant: Merchant,
    checkout: Checkout,
    paymentMethod: PaymentMethod
  ) {
    const payload = {
      payment: {
        instruments: [this.toPaymentInstrument(paymentMethod)]
      },
      risk_signals: {
        ip: '127.0.0.1',
        browser: 'ucp-angular-client'
      }
    };

    try {
      const response = await firstValueFrom(
        this.http.post<unknown>(
          `${merchant.url}/checkout-sessions/${checkout.id}/complete`,
          payload,
          {
            headers: this.buildUcpHeaders()
          }
        )
      );

      const updatedCheckout = this.normalizeCheckout(response);
      this.latestCheckout = updatedCheckout;
      this.pendingCheckoutStep = null;

      this.addOrReplaceCheckoutMessage(
        `Payment completed. Order ${updatedCheckout.order?.id ?? updatedCheckout.id} is now available below.`,
        updatedCheckout
      );
    } catch (error: any) {
      const detail = error?.error?.detail ?? error?.message ?? 'Unknown error';

      if (
        typeof detail === 'string' &&
        detail.includes('Fulfillment address and option must be selected')
      ) {
        const preparedCheckout = await this.ensureFulfillmentInitialized(
          merchant,
          checkout
        );

        if (preparedCheckout) {
          this.presentCheckoutGuidance(
            preparedCheckout,
            'The merchant requires fulfillment before completion.'
          );
          return;
        }
      }

      this.addMessage({
        id: crypto.randomUUID(),
        role: 'system',
        content: `Payment failed: ${detail}`,
        timestamp: new Date()
      });
    }
  }

  private async ensureFulfillmentInitialized(
    merchant: Merchant,
    checkout: Checkout
  ) {
    if (checkout.fulfillment?.methods?.length) {
      return checkout;
    }

    const method: Partial<FulfillmentMethod> = {
      id: 'method_1',
      type: 'shipping',
      line_item_ids: checkout.line_items.map((lineItem) => lineItem.id)
    };

    const payload = this.buildCheckoutUpdatePayload(checkout, {
      fulfillment: {
        methods: [method]
      }
    });

    const updatedCheckout = await this.updateRestCheckout(
      merchant,
      checkout.id,
      payload
    );

    if (updatedCheckout) {
      this.latestCheckout = updatedCheckout;
    }

    return updatedCheckout;
  }

  private async updateRestCheckout(
    merchant: Merchant,
    checkoutId: string,
    payload: unknown
  ) {
    try {
      const response = await firstValueFrom(
        this.http.put<unknown>(
          `${merchant.url}/checkout-sessions/${checkoutId}`,
          payload,
          {
            headers: this.buildUcpHeaders()
          }
        )
      );

      return this.normalizeCheckout(response);
    } catch (error: any) {
      const detail = error?.error?.detail ?? error?.message ?? 'Unknown error';
      this.addMessage({
        id: crypto.randomUUID(),
        role: 'system',
        content: `Checkout update failed: ${detail}`,
        timestamp: new Date()
      });
      return null;
    }
  }

  private buildCheckoutUpdatePayload(
    checkout: Checkout,
    overrides: Record<string, unknown> = {}
  ) {
    return {
      id: checkout.id,
      currency: checkout.currency,
      buyer: checkout.buyer ?? this.defaultBuyer,
      payment: {
        instruments: [],
        selected_instrument_id: null,
        handlers: this.currentProfile()?.paymentHandlers ?? []
      },
      line_items:
        overrides['line_items'] ??
        checkout.line_items.map((lineItem) => ({
          id: lineItem.id,
          quantity: lineItem.quantity,
          item: { id: lineItem.item.id }
        })),
      ...overrides
    };
  }

  private mergeLineItems(
    checkout: Checkout,
    itemsToAdd: Array<{ id: string; quantity?: number }>
  ) {
    const merged = checkout.line_items.map((lineItem) => ({
      id: lineItem.id,
      quantity: lineItem.quantity,
      item: { id: lineItem.item.id }
    }));

    for (const item of itemsToAdd) {
      const existing = merged.find((lineItem) => lineItem.item.id === item.id);
      if (existing) {
        existing.quantity += item.quantity ?? 1;
        continue;
      }

      merged.push({
        id: crypto.randomUUID(),
        quantity: item.quantity ?? 1,
        item: { id: item.id }
      });
    }

    return merged;
  }

  private isFulfillmentReady(checkout: Checkout) {
    const methods = checkout.fulfillment?.methods ?? [];
    if (!methods.length) {
      return false;
    }

    return methods.every((method) => {
      if (!method.selected_destination_id) {
        return false;
      }

      const groups = method.groups ?? [];
      if (!groups.length) {
        return false;
      }

      return groups.every((group) => !!group.selected_option_id);
    });
  }

  private async presentCheckoutAfterMutation(
    merchant: Merchant,
    checkout: Checkout,
    intro: string
  ) {
    let checkoutForUi = checkout;
    this.latestCheckout = checkout;

    if (
      merchant.type === 'rest' &&
      this.hasCapability('dev.ucp.shopping.fulfillment') &&
      !checkout.fulfillment?.methods?.length
    ) {
      const initializedCheckout = await this.ensureFulfillmentInitialized(
        merchant,
        checkout
      );
      if (initializedCheckout) {
        checkoutForUi = initializedCheckout;
      }
    }

    this.presentCheckoutGuidance(checkoutForUi, intro);
  }

  private presentCheckoutGuidance(checkout: Checkout, intro: string) {
    this.latestCheckout = checkout;
    const content = this.buildCheckoutGuidance(checkout, intro);
    this.addOrReplaceCheckoutMessage(content, checkout);
  }

  private buildCheckoutGuidance(checkout: Checkout, intro: string) {
    if (checkout.status === 'completed') {
      this.pendingCheckoutStep = null;
      return `${intro} The merchant marked this checkout as completed.`;
    }

    if (this.needsFulfillmentDestination(checkout)) {
      this.pendingCheckoutStep = 'fulfillment_destination';
      return `${intro} ${
        this.hasKnownFulfillmentDestinations(checkout)
          ? 'Pick a saved destination below or send a new delivery address in chat.'
          : 'Send a delivery address in chat so I can update fulfillment.'
      }`;
    }

    if (this.needsFulfillmentOption(checkout)) {
      this.pendingCheckoutStep = 'fulfillment_option';
      return `${intro} Choose a shipping option below or reply with the option name.`;
    }

    this.pendingCheckoutStep = 'payment';
    return `${intro} The checkout is ready for payment when you are ready.`;
  }

  private needsFulfillmentDestination(checkout: Checkout) {
    const methods = checkout.fulfillment?.methods ?? [];
    if (!methods.length) {
      return false;
    }

    return methods.some(
      (method) => method.type === 'shipping' && !method.selected_destination_id
    );
  }

  private needsFulfillmentOption(checkout: Checkout) {
    const methods = checkout.fulfillment?.methods ?? [];
    if (!methods.length) {
      return false;
    }

    return methods.some((method) => {
      if (method.type === 'shipping' && !method.selected_destination_id) {
        return false;
      }

      const groups = method.groups ?? [];
      if (!groups.length) {
        return true;
      }

      return groups.some((group) => !group.selected_option_id);
    });
  }

  private hasKnownFulfillmentDestinations(checkout: Checkout) {
    return (
      checkout.fulfillment?.methods?.some(
        (method) => (method.destinations?.length ?? 0) > 0
      ) ?? false
    );
  }

  private async handlePendingCheckoutConversation(
    merchant: Merchant,
    text: string
  ) {
    if (merchant.type !== 'rest' || !this.latestCheckout) {
      return false;
    }

    const checkout = this.latestCheckout;
    const comparableText = this.normalizeComparableText(text);

    if (this.needsFulfillmentDestination(checkout)) {
      const destinationMatch = this.findDestinationMatch(checkout, comparableText);
      if (destinationMatch) {
        await this.selectFulfillmentDestination(
          merchant,
          checkout,
          destinationMatch.methodId,
          destinationMatch.destinationId
        );
        return true;
      }

      if (this.shouldInterpretAsAddressInput(text)) {
        const parsedDestination = await this.parseDestinationFromText(text);
        if (parsedDestination) {
          await this.applyParsedDestination(
            merchant,
            checkout,
            parsedDestination
          );
          return true;
        }

        this.presentCheckoutGuidance(
          checkout,
          'I still need a delivery destination I can send to the merchant.'
        );
        return true;
      }
    }

    if (this.needsFulfillmentOption(checkout)) {
      const optionMatch = this.findFulfillmentOptionMatch(checkout, comparableText);
      if (optionMatch) {
        await this.selectFulfillmentOption(
          merchant,
          checkout,
          optionMatch.methodId,
          optionMatch.groupId,
          optionMatch.optionId
        );
        return true;
      }
    }

    return false;
  }

  private shouldInterpretAsAddressInput(text: string) {
    if (this.looksLikeCheckoutCommand(text)) {
      return false;
    }

    if (this.pendingCheckoutStep === 'fulfillment_destination') {
      return text.trim().length >= 6;
    }

    return this.looksLikeAddressInput(text);
  }

  private looksLikeCheckoutCommand(text: string) {
    return /\b(show|search|find|browse|buy|add|pay|payment|complete|checkout|cart)\b/i.test(
      text
    );
  }

  private looksLikeAddressInput(text: string) {
    return /(?:deliver|ship|send|address|destination)\b/i.test(text) || (
      /\d/.test(text) &&
      /,|\b(road|rd|street|st|lane|ln|avenue|ave|blvd|drive|dr|india|usa|us|uk|canada|australia)\b/i.test(
        text
      )
    );
  }

  private findDestinationMatch(checkout: Checkout, comparableText: string) {
    const matches: Array<{ methodId: string; destinationId: string }> = [];

    for (const method of checkout.fulfillment?.methods ?? []) {
      for (const destination of method.destinations ?? []) {
        const destinationText = this.normalizeComparableText(
          this.destinationSearchText(destination)
        );
        const city = this.normalizeComparableText(
          destination.city ?? destination.address_locality ?? ''
        );
        const region = this.normalizeComparableText(
          destination.region ?? destination.address_region ?? ''
        );

        if (
          (destinationText && comparableText.includes(destinationText)) ||
          (city && comparableText.includes(city)) ||
          (region && comparableText.includes(region))
        ) {
          matches.push({ methodId: method.id, destinationId: destination.id });
        }
      }
    }

    return matches.length === 1 ? matches[0] : null;
  }

  private findFulfillmentOptionMatch(checkout: Checkout, comparableText: string) {
    const matches: Array<{ methodId: string; groupId: string; optionId: string }> = [];

    for (const method of checkout.fulfillment?.methods ?? []) {
      for (const group of method.groups ?? []) {
        for (const option of group.options ?? []) {
          const optionText = this.normalizeComparableText(option.title);
          if (optionText && comparableText.includes(optionText)) {
            matches.push({
              methodId: method.id,
              groupId: group.id,
              optionId: option.id
            });
          }
        }
      }
    }

    return matches.length === 1 ? matches[0] : null;
  }

  private async parseDestinationFromText(
    text: string
  ): Promise<ParsedDestination | null> {
    const cleaned = text
      .replace(/^(deliver|ship|send)(?:\s+it)?\s+to[:\s-]*/i, '')
      .trim();
    if (!cleaned) {
      return null;
    }

    const parsedWithModel = await this.parseAddressWithGemini(cleaned);
    if (parsedWithModel) {
      return {
        id: `dest_${crypto.randomUUID()}`,
        ...parsedWithModel
      };
    }

    return this.parseAddressHeuristically(cleaned);
  }

  private async parseAddressWithGemini(
    text: string
  ): Promise<Omit<ParsedDestination, 'id'> | null> {
    const instruction = `
Extract a shopper's delivery address for a UCP checkout.
Return only JSON with this shape:
{
  "is_address": true,
  "street_address": "string",
  "city": "string | null",
  "region": "string | null",
  "postal_code": "string | null",
  "address_country": "2-letter uppercase code or null"
}

If the text is not a delivery address, return:
{"is_address": false}
`;

    const rawResponse = await this.gemini.generateResponse(instruction, text);

    try {
      const parsed = JSON.parse(
        rawResponse.replace(/```json/g, '').replace(/```/g, '').trim()
      );

      if (!parsed?.is_address || !parsed?.street_address) {
        return null;
      }

      return {
        street_address: parsed.street_address,
        city: parsed.city ?? undefined,
        region: parsed.region ?? undefined,
        postal_code: parsed.postal_code ?? undefined,
        address_country: parsed.address_country ?? undefined
      };
    } catch {
      return null;
    }
  }

  private parseAddressHeuristically(text: string): ParsedDestination | null {
    const parts = text
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const postalCode = text.match(/\b\d{4,6}\b/)?.[0];
    const countryCode = this.normalizeCountryCode(parts[parts.length - 1] ?? text);
    const addressParts =
      countryCode && parts.length > 1 ? parts.slice(0, -1) : parts;
    const streetAddress = addressParts[0] ?? text;

    if (!streetAddress) {
      return null;
    }

    return {
      id: `dest_${crypto.randomUUID()}`,
      street_address: streetAddress,
      city: addressParts[1],
      region: addressParts[2],
      postal_code: postalCode,
      address_country: countryCode
    };
  }

  private normalizeCountryCode(value: string) {
    const normalized = value.toLowerCase();
    const countryMap: Record<string, string> = {
      india: 'IN',
      in: 'IN',
      usa: 'US',
      us: 'US',
      'united states': 'US',
      uk: 'GB',
      'united kingdom': 'GB',
      canada: 'CA',
      ca: 'CA',
      australia: 'AU',
      au: 'AU'
    };

    return Object.entries(countryMap).find(([key]) => normalized.includes(key))?.[1];
  }

  private async applyParsedDestination(
    merchant: Merchant,
    checkout: Checkout,
    destination: ParsedDestination
  ) {
    const method =
      checkout.fulfillment?.methods?.find((entry) => entry.type === 'shipping') ??
      checkout.fulfillment?.methods?.[0];
    if (!method) {
      return;
    }

    const registrationPayload = this.buildCheckoutUpdatePayload(checkout, {
      fulfillment: {
        methods: [
          {
            id: method.id,
            type: method.type,
            line_item_ids: method.line_item_ids,
            destinations: [destination]
          }
        ]
      }
    });

    const checkoutWithRegisteredDestination = await this.updateRestCheckout(
      merchant,
      checkout.id,
      registrationPayload
    );

    if (!checkoutWithRegisteredDestination) {
      return;
    }

    const resolvedMethod = checkoutWithRegisteredDestination.fulfillment?.methods?.find(
      (entry) => entry.id === method.id
    );
    const resolvedDestination =
      (resolvedMethod?.destinations ?? []).find(
        (entry) =>
          this.normalizeComparableText(this.destinationSearchText(entry)) ===
          this.normalizeComparableText(this.destinationSearchText(destination))
      ) ??
      resolvedMethod?.destinations?.[0];

    if (!resolvedMethod || !resolvedDestination) {
      this.presentCheckoutGuidance(
        checkoutWithRegisteredDestination,
        'I captured the delivery destination from your message.'
      );
      return;
    }

    const selectionPayload = this.buildCheckoutUpdatePayload(
      checkoutWithRegisteredDestination,
      {
        fulfillment: {
          methods: [
            {
              id: resolvedMethod.id,
              type: resolvedMethod.type,
              line_item_ids: resolvedMethod.line_item_ids,
              selected_destination_id: resolvedDestination.id
            }
          ]
        }
      }
    );

    const updatedCheckout = await this.updateRestCheckout(
      merchant,
      checkout.id,
      selectionPayload
    );

    if (!updatedCheckout) {
      this.presentCheckoutGuidance(
        checkoutWithRegisteredDestination,
        'I captured the delivery destination from your message.'
      );
      return;
    }

    const checkoutWithOptionSelection =
      (await this.autoSelectSingleFulfillmentOption(merchant, updatedCheckout)) ??
      updatedCheckout;

    this.presentCheckoutGuidance(
      checkoutWithOptionSelection,
      'I captured the delivery destination from your message.'
    );
  }

  private async autoSelectSingleFulfillmentOption(
    merchant: Merchant,
    checkout: Checkout
  ) {
    const methods = checkout.fulfillment?.methods ?? [];
    const methodsNeedingSelection = methods.filter((method) =>
      (method.groups ?? []).some((group) => !group.selected_option_id)
    );

    if (!methodsNeedingSelection.length) {
      return null;
    }

    if (
      methodsNeedingSelection.some((method) =>
        (method.groups ?? []).some(
          (group) => !group.selected_option_id && (group.options?.length ?? 0) !== 1
        )
      )
    ) {
      return null;
    }

    const payload = this.buildCheckoutUpdatePayload(checkout, {
      fulfillment: {
        methods: methods.map((method) => ({
          id: method.id,
          type: method.type,
          line_item_ids: method.line_item_ids,
          selected_destination_id: method.selected_destination_id,
          groups: (method.groups ?? []).map((group) => ({
            id: group.id,
            line_item_ids: group.line_item_ids,
            selected_option_id:
              group.selected_option_id ?? group.options?.[0]?.id ?? null
          }))
        }))
      }
    });

    const updatedCheckout = await this.updateRestCheckout(
      merchant,
      checkout.id,
      payload
    );

    if (updatedCheckout) {
      this.latestCheckout = updatedCheckout;
    }

    return updatedCheckout;
  }

  private destinationSearchText(destination: {
    street_address?: string | null;
    city?: string | null;
    address_locality?: string | null;
    region?: string | null;
    address_region?: string | null;
    postal_code?: string | null;
    address_country?: string | null;
  }) {
    return [
      destination.street_address,
      destination.city ?? destination.address_locality,
      destination.region ?? destination.address_region,
      destination.postal_code,
      destination.address_country
    ]
      .filter(Boolean)
      .join(' ');
  }

  private normalizeComparableText(value: string) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  private async sendA2AMessage(
    merchant: Merchant,
    parts: A2APart[],
    isUserAction = false
  ) {
    const requestMessage: Record<string, unknown> = {
      role: 'user',
      parts,
      messageId: crypto.randomUUID(),
      kind: 'message'
    };

    if (this.a2aContextId) {
      requestMessage['contextId'] = this.a2aContextId;
    }

    if (this.a2aTaskId) {
      requestMessage['taskId'] = this.a2aTaskId;
    }

    try {
      const response = await fetch(merchant.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-A2A-Extensions': this.a2aExtensionUrl,
          'UCP-Agent': `profile="${this.getPlatformProfileUrl()}"; version="${this.getPlatformProtocolVersion()}"`
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: crypto.randomUUID(),
          method: 'message/send',
          params: {
            message: requestMessage,
            configuration: { historyLength: 0 }
          }
        })
      });

      if (!response.ok) {
        throw new Error(`A2A request failed with status ${response.status}`);
      }

      const data = await response.json();
      this.a2aContextId = data.result?.contextId ?? this.a2aContextId;

      if (
        data.result?.id &&
        ['working', 'submitted', 'input-required'].includes(data.result?.status?.state)
      ) {
        this.a2aTaskId = data.result.id;
      } else {
        this.a2aTaskId = null;
      }

      const message = this.parseA2AResponse(data.result);
      if (message) {
        if (message.checkout) {
          this.latestCheckout = message.checkout;
        }
        this.addMessage(message);
        return;
      }

      if (isUserAction) {
        this.addAssistantText(
          'Action sent to the merchant agent, but the response did not contain renderable UCP data.'
        );
        return;
      }

      this.addAssistantText(
        "I received a response from the merchant agent, but I couldn't render it."
      );
    } catch (error: any) {
      this.addMessage({
        id: crypto.randomUUID(),
        role: 'system',
        content: `Error connecting to A2A agent: ${error.message}`,
        timestamp: new Date()
      });
    }
  }

  private parseA2AResponse(result: any): ChatMessage | null {
    const parts = result?.parts ?? result?.status?.message?.parts ?? [];
    if (!Array.isArray(parts) || !parts.length) {
      return null;
    }

    let content = '';
    let products: Product[] | undefined;
    let checkout: Checkout | undefined;

    for (const part of parts) {
      if (part?.text) {
        content += `${content ? '\n' : ''}${part.text}`;
      }

      const productResults = part?.data?.['a2a.product_results'];
      if (productResults?.results) {
        products = productResults.results.map((product: unknown) =>
          this.normalizeProduct(product)
        );
        if (productResults?.content) {
          content += `${content ? '\n' : ''}${productResults.content}`;
        }
      }

      const checkoutData = part?.data?.['a2a.ucp.checkout'];
      if (checkoutData) {
        checkout = this.normalizeCheckout(checkoutData);
      }
    }

    if (!content && !products?.length && !checkout) {
      return null;
    }

    return {
      id: crypto.randomUUID(),
      role: 'assistant',
      content,
      timestamp: new Date(),
      products,
      checkout
    };
  }

  private resolvePaymentMethods(checkout: Checkout): PaymentMethod[] {
    const availableHandlers = checkout.payment?.handlers?.length
      ? checkout.payment.handlers
      : this.currentProfile()?.paymentHandlers ?? [];
    const negotiatedHandlers = this.negotiatedPaymentHandlers();
    const supportedHandlers = negotiatedHandlers.length
      ? availableHandlers.filter((handler) =>
          negotiatedHandlers.some((supportedHandler) =>
            this.paymentHandlerKey(supportedHandler) === this.paymentHandlerKey(handler)
          )
        )
      : [];

    if (!supportedHandlers.length) {
      return [];
    }

    const preferredHandler =
      supportedHandlers.find((handler) => handler.id === 'mock_payment_handler') ??
      supportedHandlers[0];

    return DEMO_PAYMENT_METHODS.map((method) => ({
      ...method,
      handler_id: preferredHandler.id
    }));
  }

  private toPaymentInstrument(paymentMethod: PaymentMethod) {
    return {
      id: paymentMethod.id,
      handler_id: paymentMethod.handler_id,
      type: paymentMethod.type,
      display: {
        brand: paymentMethod.display.brand,
        last_digits: paymentMethod.display.last_digits,
        expiry_month: paymentMethod.display.expiry_month,
        expiry_year: paymentMethod.display.expiry_year
      },
      credential: {
        type: 'token',
        token: paymentMethod.token
      },
      billing_address: {
        street_address: '123 Main St',
        address_locality: 'Mountain View',
        address_region: 'CA',
        address_country: 'US',
        postal_code: '94043'
      }
    };
  }

  public getPlatformProfileUrl() {
    return getPlatformProfileUrl();
  }

  public getPlatformProtocolVersion() {
    return this.platformProfile()?.version ?? '2026-01-23';
  }

  private async ensurePlatformProfileLoaded() {
    if (this.platformProfile()) {
      return this.platformProfile();
    }

    if (this.platformProfileLoad) {
      return this.platformProfileLoad;
    }

    this.platformProfileLoad = (async () => {
      try {
        const response = await firstValueFrom(
          this.http.get<unknown>(this.getPlatformProfileUrl())
        );
        const normalizedProfile = normalizeUcpProfile(response);
        this.platformProfile.set(normalizedProfile);
        this.syncNegotiation(normalizedProfile, this.currentProfile());
        return normalizedProfile;
      } catch (error) {
        console.error('Platform profile load failed', error);
        this.platformProfile.set(null);
        this.syncNegotiation(null, this.currentProfile());
        return null;
      } finally {
        this.platformProfileLoad = null;
      }
    })();

    return this.platformProfileLoad;
  }

  private syncNegotiation(
    platformProfile: UcpProfile | null,
    businessProfile: UcpProfile | null
  ) {
    this.negotiatedCapabilities.set(
      intersectCapabilities(platformProfile, businessProfile)
    );
    this.negotiatedPaymentHandlers.set(
      intersectPaymentHandlers(platformProfile, businessProfile)
    );
  }

  private paymentHandlerKey(handler: PaymentHandler) {
    return handler.namespace ?? handler.name ?? handler.id;
  }

  private normalizeProduct(rawProduct: any): Product {
    const rawPrice =
      rawProduct?.offers?.price ??
      rawProduct?.price?.amount ??
      rawProduct?.price_range?.min?.amount ??
      0;

    const normalizedPrice =
      typeof rawPrice === 'number' && rawPrice > 999 ? rawPrice : Number(rawPrice) * 100;

    return {
      id:
        rawProduct?.productID ??
        rawProduct?.id ??
        rawProduct?.variants?.[0]?.id ??
        'unknown-product',
      title: rawProduct?.name ?? rawProduct?.title ?? 'Unknown product',
      brand:
        rawProduct?.brand?.name ??
        rawProduct?.brand ??
        rawProduct?.vendor ??
        'Unknown brand',
      description:
        rawProduct?.description?.plain ??
        rawProduct?.description ??
        '',
      price: Number.isFinite(normalizedPrice) ? normalizedPrice : 0,
      currency:
        rawProduct?.offers?.priceCurrency ??
        rawProduct?.price?.currency_code ??
        'USD',
      availability:
        rawProduct?.offers?.availability ??
        rawProduct?.availability ??
        'InStock',
      imageUrl:
        rawProduct?.image?.[0] ??
        rawProduct?.media?.[0]?.url ??
        rawProduct?.featured_media?.url ??
        null,
      raw: rawProduct
    };
  }

  private normalizeCheckout(rawCheckout: any): Checkout {
    const lineItems = Array.isArray(rawCheckout?.line_items)
      ? rawCheckout.line_items.map((lineItem: any) => ({
          id: lineItem.id,
          quantity: lineItem.quantity,
          item: {
            id: lineItem?.item?.id,
            title: lineItem?.item?.title || lineItem?.item?.id,
            price: Number(lineItem?.item?.price ?? 0),
            image_url: lineItem?.item?.image_url ?? null
          },
          totals: Array.isArray(lineItem?.totals) ? lineItem.totals : []
        }))
      : [];

    return {
      id: rawCheckout?.id,
      status: rawCheckout?.status ?? 'unknown',
      currency: rawCheckout?.currency ?? 'USD',
      line_items: lineItems,
      totals: Array.isArray(rawCheckout?.totals) ? rawCheckout.totals : [],
      continue_url: rawCheckout?.continue_url ?? null,
      payment: rawCheckout?.payment
        ? {
            handlers:
              rawCheckout.payment.handlers ??
              this.currentProfile()?.paymentHandlers ??
              []
          }
        : this.currentProfile()?.paymentHandlers?.length
          ? { handlers: this.currentProfile()?.paymentHandlers ?? [] }
          : null,
      order: rawCheckout?.order ?? null,
      buyer: rawCheckout?.buyer ?? null,
      fulfillment: rawCheckout?.fulfillment ?? null,
      messages: rawCheckout?.messages ?? null,
      raw: rawCheckout
    };
  }

  private buildUcpHeaders() {
    return {
      'UCP-Agent': `profile="${this.getPlatformProfileUrl()}"; version="${this.getPlatformProtocolVersion()}"`,
      'Request-Signature': 'test',
      'Idempotency-Key': crypto.randomUUID(),
      'Request-Id': crypto.randomUUID()
    };
  }

  private hasCapability(name: string) {
    return this.negotiatedCapabilities().some(
      (capability) => capability.name === name
    );
  }

  private addAssistantText(content: string) {
    this.addMessage({
      id: crypto.randomUUID(),
      role: 'assistant',
      content,
      timestamp: new Date()
    });
  }

  private addOrReplaceCheckoutMessage(content: string, checkout: Checkout) {
    const message: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content,
      timestamp: new Date(),
      checkout
    };

    this.messages.update((messages) => {
      const nextMessages = [...messages];

      for (let index = nextMessages.length - 1; index >= 0; index -= 1) {
        const existingMessage = nextMessages[index];
        if (
          existingMessage.role === 'assistant' &&
          existingMessage.checkout?.id === checkout.id
        ) {
          nextMessages[index] = {
            ...existingMessage,
            content,
            checkout,
            timestamp: new Date()
          };
          return nextMessages;
        }
      }

      nextMessages.push(message);
      return nextMessages;
    });
  }

  private addMessage(message: ChatMessage) {
    this.messages.update((messages) => [...messages, message]);
  }
}
