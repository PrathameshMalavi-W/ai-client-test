# 🛒 Universal Commerce Protocol (UCP) — Explained for Beginners

> **Written for:** Someone who is new to UCP but wants to understand it deeply.  
> **Based on:** The two repos cloned locally — `ucp-official` and `ucp-sample-implementation`.

---

## Table of Contents

1. [What is UCP? The Big Picture](#1-what-is-ucp-the-big-picture)
2. [Why does UCP exist? The Problem it Solves](#2-why-does-ucp-exist)
3. [The Key Players (Actors) in UCP](#3-the-key-players-in-ucp)
4. [How UCP Works — Step by Step](#4-how-ucp-works-step-by-step)
5. [What is the `ucp-official` Repo?](#5-what-is-the-ucp-official-repo)
6. [What is the `ucp-sample-implementation` Repo?](#6-what-is-ucp-sample-implementation-repo)
7. [Folder-by-Folder Breakdown of the Sample](#7-folder-by-folder-breakdown-of-the-sample)
8. [Why is there a "business_agent" — Shouldn't the AI Client be the Agent?](#8-why-business_agent)
9. [Can You Test Without a Real AI Client? (Mock Client)](#9-mock-client-and-testing-locally)
10. [The Two "Transport" Flavors: REST vs A2A](#10-rest-vs-a2a)
11. [The Full Flow Visualized](#11-the-full-flow-visualized)
12. [Key Terms Quick Reference](#12-key-terms-quick-reference)

---

## 1. What is UCP? The Big Picture

Imagine you want to buy shoes using a voice assistant (like Google Assistant or Siri). The assistant needs to:
- Search for products on a shoe store's website
- Add them to a cart
- Handle shipping address
- Process payment
- Get an order confirmation

Now imagine there are **thousands of different shoe stores**, each built differently (Shopify, Magento, WooCommerce, custom). Without UCP, your AI assistant would need to learn the custom API of *every single store*. That's impossible.

**UCP solves this by being a universal language** — like how USB is a universal connector so any device works with any charger, UCP is a universal protocol so any AI agent/app works with any business that supports UCP.

> **In one line:** UCP is a common language that lets AI agents talk to any online business without custom, one-off integrations.

---

## 2. Why Does UCP Exist?

### The world before UCP:
```
AI Assistant ──── custom code ──── Shopify Store
AI Assistant ──── custom code ──── Amazon Store
AI Assistant ──── custom code ──── Local Boutique
```
Every arrow = a developer spending weeks writing custom glue code. Painful, not scalable.

### The world with UCP:
```
AI Assistant ──── UCP ──── Shopify Store
AI Assistant ──── UCP ──── Amazon Store
AI Assistant ──── UCP ──── Local Boutique
```
One protocol. Any store that speaks UCP can talk to any agent that speaks UCP.

---

## 3. The Key Players in UCP

UCP defines 4 types of participants. Think of them like roles in a play:

| Player | What They Are | Real-World Example |
|--------|--------------|---------------------|
| **Platform / AI Client** | The thing the user talks to | Google Assistant, ChatGPT, a custom shopping app |
| **Business / Merchant** | The store selling stuff | A flower shop, shoe store, grocery app |
| **Payment Service Provider (PSP)** | Handles the actual money | Stripe, Google Pay, Shop Pay |
| **Credential Provider (CP)** | Holds your saved payment methods | Google Wallet, Apple Pay |

> **Note:** In the sample, "business_agent" is the **Merchant** side, not the AI client side. More on this below!

---

## 4. How UCP Works — Step by Step

Here's the full journey when an AI agent buys something using UCP:

### Step 1: Discovery
The AI agent visits a special URL on the merchant's server:
```
GET https://store.example.com/.well-known/ucp
```
This returns a **UCP Profile** — a JSON document that says:
> "Hey, I support Checkout, Fulfillment, and Discounts. I accept Google Pay and Shop Pay."

The AI agent reads this and knows exactly what the store can do — **without any pre-configuration**.

### Step 2: Capability Negotiation
The AI client says:
> "I support: Checkout, Fulfillment, Discounts, Buyer Consent"

The merchant says:
> "I support: Checkout, Fulfillment"

They **find the intersection**: `Checkout + Fulfillment`. These are the features both sides agree to use. This is called **Capability Negotiation**.

The client sends its own profile URL in every request via an HTTP header:
```
UCP-Agent: profile="https://my-ai-client.example.com/profile.json"
```

### Step 3: Create a Checkout Session
The AI agent creates a checkout session on the merchant server:
```
POST /checkout-sessions
{
  "line_items": [{ "item": { "id": "rose_bouquet" }, "quantity": 2 }],
  "buyer": { "email": "user@example.com", "full_name": "Jane Doe" },
  "currency": "USD"
}
```

The checkout starts in `incomplete` state (more info needed).

### Step 4: Fill in the Details
The AI collects address, shipping preference, etc. and updates the checkout. Once all required info is present, the state moves to `ready_for_complete`.

### Step 5: Payment
The Credential Provider (e.g., Google Pay) provides a **payment token** — a secure one-time code representing the user's card. This token is sent to the merchant for payment processing.

### Step 6: Complete the Order
The AI calls `complete_checkout`. The merchant charges the payment token, creates an order, and returns an **OrderConfirmation** object with an order ID and tracking URL.

### The Checkout State Machine
```
[nothing]
    │
    │ user adds first item
    ▼
[incomplete]   ← can add/remove items freely
    │
    │ all info collected (email + address)
    ▼
[ready_for_complete]   ← price is locked, awaiting payment
    │
    │ payment processed successfully
    ▼
[completed]   ← order placed, cannot be changed
```

---

## 5. What is the `ucp-official` Repo?

**Short answer: It's the specification — like a rulebook, not runnable code.**

```
ucp-official/
├── source/          ← JSON schema definitions (the actual data structure specs)
│   ├── handlers/    ← payment handler specs
│   ├── schemas/     ← data types: Checkout, LineItem, Payment, etc.
│   └── services/    ← service specs: shopping, order, etc.
├── docs/            ← documentation written in Markdown
├── main.py          ← script to build the documentation website (ucp.dev)
├── mkdocs.yml       ← config for the documentation site
└── README.md        ← overview
```

### What each part does:

- **`source/`** — These are the "grammar rules" of UCP. JSON Schema files define what a `Checkout` object looks like, what fields are required, what types they are, etc. Think of it as a dictionary of UCP's language.
  
- **`docs/`** — Human-readable documentation that explains each part of the spec. This is what renders at [ucp.dev](https://ucp.dev).

- **`main.py` / `mkdocs.yml`** — These are tooling to *build* the documentation website. Not relevant to understanding the protocol itself.

- **`AGENTS.md` / `CLAUDE.md`** — Instructions for AI coding assistants (like Claude or Gemini) explaining how to work with this codebase. Not part of the spec.

> **You don't run this repo.** You read it to understand the rules. The sample implementation *follows* these rules.

---

## 6. What is `ucp-sample-implementation` Repo?

**Short answer: It's a working code example showing how a business implements UCP.**

This repo has **two completely separate implementations** of UCP:

```
ucp-sample-implementation/
├── rest/    ← Implementation using plain HTTP/REST APIs
│   ├── python/    ← Python + FastAPI server (a flower shop)
│   └── nodejs/    ← Node.js + Hono server
└── a2a/     ← Implementation using the A2A (Agent-to-Agent) protocol
    ├── business_agent/    ← The AI-powered merchant (Cymbal Retail, sells cookies)
    └── chat-client/       ← A React web UI acting as the "AI client" for testing
```

Think of `rest/` and `a2a/` as two different ways a merchant can expose UCP — like two different doors to the same store.

---

## 7. Folder-by-Folder Breakdown of the Sample

### `rest/python/` — The Flower Shop (Simple REST)

This is the simplest form. A Python/FastAPI server that directly exposes UCP as REST endpoints.

```
rest/python/
├── server/                      ← The merchant backend (the flower shop)
│   ├── server.py                ← Entry point, starts FastAPI
│   ├── routes/                  ← HTTP route handlers (checkout, discovery, etc.)
│   ├── services/                ← Business logic (checkout, orders, products)
│   ├── db.py                    ← SQLite database (products, transactions)
│   └── integration_test.py      ← Automated tests for the full flow
└── client/
    └── flower_shop/
        └── simple_happy_path_client.py   ← A Python SCRIPT acting as the AI client
```

**Key insight:** The `simple_happy_path_client.py` IS your mock AI client. It's a simple Python script that calls the server's UCP endpoints programmatically — simulating what a real AI assistant would do.

There is **no separate AI server** here. The "client" is just a script. This is the simplest way to test UCP.

---

### `a2a/` — The Cymbal Retail Agent (AI-Powered)

This is the more advanced, AI-powered implementation. Uses Google ADK + A2A Protocol.

```
a2a/
├── business_agent/                      ← The merchant backend (Cymbal Retail, sells cookies)
│   └── src/business_agent/
│       ├── main.py                      ← Entry point (runs on port 10999)
│       ├── agent.py                     ← The AI agent (Gemini LLM + 8 shopping tools)
│       ├── agent_executor.py            ← Bridge: A2A protocol ↔ Google ADK
│       ├── store.py                     ← Mock in-memory store (products, checkouts, orders)
│       ├── ucp_profile_resolver.py      ← Handles capability negotiation
│       ├── payment_processor.py         ← Mock payment processing (no real money)
│       └── data/
│           ├── products.json            ← The product catalog
│           ├── ucp.json                 ← The merchant's UCP profile (capabilities)
│           └── agent_card.json          ← A2A agent discovery card
└── chat-client/                         ← The "AI client" UI (React web app)
    ├── App.tsx                          ← Main React app — sends A2A messages
    ├── mocks/
    │   └── credentialProviderProxy.ts   ← Mock payment provider (fake credit cards)
    └── profile/
        └── agent_profile.json           ← The client's UCP profile (what it supports)
```

---

## 8. Why `business_agent`?

**This is the most confusing part. Let's clear it up once and for all.**

### The confusion:
You might think: "If UCP is about AI clients talking to merchants, shouldn't the AI/agent be on the *client* side? Why is the *merchant* also an agent?"

### The answer: There are TWO kinds of "agents" in this world

| | "AI Client" (Platform side) | "Business Agent" (Merchant side) |
|---|---|---|
| **Who it is** | Google Assistant, ChatGPT, your shopping app | The merchant's backend that happens to use AI |
| **What it does** | Understands what the USER wants to buy | Understands your store's products and handles checkout |
| **Who controls it** | The AI platform company (Google, OpenAI, etc.) | The merchant (the store owner) |
| **In this sample** | `chat-client/` (React UI) | `business_agent/` |

### Why does the merchant need an AI?

In the A2A version, the merchant uses AI internally for two reasons:

1. **Natural Language Understanding** — The client sends conversational messages like "show me cookies under $5". The merchant's business_agent uses Gemini LLM to understand this and translate it to a product search. The LLM is a tool for the merchant to handle flexible queries.

2. **A2A Protocol** — A2A (Agent-to-Agent) is Google's protocol for AI agents to talk to each other via JSON-RPC. Using ADK + A2A, the merchant can also expose itself as a discoverable AI service.

### In the REST version, no AI needed on the merchant side!
Look at `rest/python/server/` — it's a plain FastAPI server. No LLM, no ADK. The merchant just implements standard REST endpoints that follow the UCP spec. This proves UCP itself doesn't require AI — it's just a commerce standard. AI is optional.

### Summary:
> The **`business_agent`** is the **merchant's backend that happens to be AI-powered**. It is NOT the user's AI assistant. The user's AI assistant is simulated by the `chat-client/` React UI (or the `simple_happy_path_client.py` script in the REST version).

---

## 9. Mock Client and Testing Locally

### Your Question: "Can we test without a real AI client?"
**Yes! And the sample already does this for you.**

### In the REST implementation:
The file `rest/python/client/flower_shop/simple_happy_path_client.py` IS the mock AI client. It's a Python script that:
1. Calls `GET /.well-known/ucp` (discovery)
2. Creates a checkout session via `POST /checkout-sessions`
3. Updates the checkout with buyer + address
4. Completes the order

No AI model needed. No Google API key needed. Just Python.

### In the A2A implementation:
The `chat-client/` React web app IS the mock AI client. It:
1. Runs in your browser at `http://localhost:3000`
2. Sends messages via A2A's JSON-RPC protocol to the business_agent backend
3. Renders the UCP Checkout, products, and payment UI
4. Has a built-in `CredentialProviderProxy` (in `mocks/credentialProviderProxy.ts`) that simulates fake credit cards — no real payment provider needed!

The `credentialProviderProxy.ts` returns hardcoded fake cards:
- AMEX ending in 1111
- VISA ending in 8888
- Mastercard ending in 5555

And generates a `mock_token_abc123...` token — the server accepts these without real payment processing.

### Do you need two servers (AI + business)?
For the **A2A implementation**, yes you need to run two things:
- `business_agent` on port 10999 (the merchant, requires Gemini API key)
- `chat-client` on port 3000 (the mock client, a React UI)

**But this is NOT splitting the AI client from the business server arbitrarily.** The chat-client IS the AI client simulation. In the real world, the AI client would be Google Assistant or ChatGPT — it's just that for local testing, this React app takes its place.

For the **REST implementation**, you only need:
- The server running on port 8182
- Run the Python client script once to test

> **Simplest path to learn:** Start with `rest/python/`. No AI needed, no Gemini API key needed. It's pure UCP over HTTP.

---

## 10. REST vs A2A

UCP is **transport-agnostic** — the same commerce data (Checkout, LineItem, Payment) can be delivered over different "pipes":

| | REST | A2A (Agent-to-Agent) |
|---|---|---|
| **What is it** | Standard HTTP APIs | Google's AI agent communication protocol |
| **How clients talk** | Direct HTTP calls (`POST /checkout-sessions`) | JSON-RPC 2.0 over HTTP |
| **Discovery** | `GET /.well-known/ucp` → UCP Profile | `GET /.well-known/agent-card.json` → Agent Card |
| **Merchant backend** | Any web framework (FastAPI, Express) | ADK + A2A server |
| **AI on merchant side** | Not required | Gemini LLM is used |
| **Best for** | Simple integrations, classic APIs | AI-native commerce, agent ecosystems |
| **Sample folder** | `rest/` | `a2a/` |
| **Requires Gemini API Key** | ❌ No | ✅ Yes |

Both use the **same UCP data types** (Checkout, LineItem, etc.) — only the transport layer differs.

---

## 11. The Full Flow Visualized

### A2A Flow (the more complex but realistic one):

```
User (types in browser)
        │
        ▼
┌─────────────────────────────┐
│   chat-client (React :3000) │  ← Mock AI Client
│   - Sends A2A JSON-RPC      │
│   - Has mock payment cards  │
│   - Has its own UCP Profile │
└──────────────┬──────────────┘
               │ HTTP POST / (JSON-RPC)
               │ Header: UCP-Agent: profile="http://localhost:3000/profile/agent-profile.json"
               ▼
┌─────────────────────────────────────────────────┐
│       business_agent (Python :10999)             │  ← Merchant Backend
│                                                 │
│  ┌──────────────┐    ┌──────────────────────┐   │
│  │  A2A Server  │───▶│   Agent Executor     │   │
│  │  (Starlette) │    │  (A2A ↔ ADK bridge)  │   │
│  └──────────────┘    └──────────┬───────────┘   │
│                                 │               │
│                      ┌──────────▼───────────┐   │
│                      │    ADK Agent (LLM)   │   │
│                      │  Gemini 3.0 Flash +  │   │
│                      │  8 shopping tools    │   │
│                      └──────────┬───────────┘   │
│                                 │               │
│                      ┌──────────▼───────────┐   │
│                      │    RetailStore       │   │
│                      │  (in-memory: prods   │   │
│                      │   checkouts, orders) │   │
│                      └──────────────────────┘   │
└─────────────────────────────────────────────────┘

Discovery Endpoints exposed by business_agent:
  GET /.well-known/ucp              → UCP Profile (capabilities)
  GET /.well-known/agent-card.json  → A2A Agent Card (AI capabilities)
```

---

## 12. Key Terms Quick Reference

| Term | What It Means | Where You See It |
|------|--------------|-----------------|
| **UCP Profile** | JSON doc a merchant publishes declaring what they support | `/.well-known/ucp` |
| **Capability** | A feature group (like Checkout, Fulfillment, Discounts) | `dev.ucp.shopping.checkout` |
| **Capability Negotiation** | Client + merchant agree on what they both support | Happens on every session start |
| **Checkout** | A shopping cart + buyer info + payment info combined | Main UCP data object |
| **LineItem** | One product in the cart (product + quantity + price) | Inside Checkout |
| **PaymentInstrument** | The payment method being used (tokenized card, etc.) | Part of Checkout payment |
| **OrderConfirmation** | The receipt — order ID + tracking URL | Returned after `completed` |
| **A2A** | Agent-to-Agent — Google's protocol for AI-to-AI communication | `a2a/` folder |
| **ADK** | Agent Development Kit — Google's framework to build AI agents | Used in `business_agent` |
| **Agent Card** | JSON doc declaring an AI agent's capabilities | `/.well-known/agent-card.json` |
| **UCP-Agent header** | HTTP header the client sends with its own profile URL | In every UCP request |
| **Transport** | The "pipe" used (REST, A2A, MCP) — UCP works over any of them | Architecture level |
| **mock_token** | Fake payment token used in testing (no real money moves) | `credentialProviderProxy.ts` |

---

## What to Explore Next

1. **Understand the spec schemas** → Browse `ucp-official/source/schemas/`
2. **Run the simple REST example** → Follow `rest/python/server/README.md`
3. **Run the A2A AI example** → Follow `a2a/README.md` (needs Gemini API key)
4. **Deep dive into A2A architecture** → Read `a2a/docs/01-architecture.md`
5. **Understand capability negotiation** → Read `a2a/docs/03-ucp-integration.md`
6. **Understand checkout flows** → Read `a2a/docs/04-commerce-flows.md`

---

*Document created based on exploration of `ucp-official` and `ucp-sample-implementation` repos — June 2026.*
