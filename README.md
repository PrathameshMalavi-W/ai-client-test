# UCP Angular AI Platform Client

This Angular app is a mock AI platform for testing Universal Commerce Protocol
(UCP) merchants over REST and A2A. It is meant to behave like a platform
consumer, not like a hardcoded storefront.

## What This Client Does

- Discovers a merchant profile from `/.well-known/ucp`
- Advertises its own platform profile from `/profile/agent_profile.json`
- Sends the platform profile URL in the `UCP-Agent` header
- Computes the expected local capability intersection
- Lets the merchant remain authoritative for checkout state
- Renders catalog, checkout, fulfillment, and payment UI from merchant UCP
  responses

## Protocol Model

UCP uses a `server-selects` negotiation model.

- The business is authoritative for the active capability set.
- The platform should still validate the business profile, fetch schemas, and
  compute the expected intersection locally.
- This client does both:
  - The merchant remains the source of truth.
  - The UI only drives capabilities that appear in the local intersection.

In practice:

- Merchant profile: what the business exposes
- Platform profile: what this AI client can consume/render
- Negotiated capabilities: the mutually compatible set both sides share

Cart and checkout state are server-owned. The Angular app keeps only a local
snapshot of the latest merchant checkout so it can render the current state and
send the next UCP mutation.

## Platform Profile

The platform profile lives at:

```text
http://localhost:4200/profile/agent_profile.json
```

It intentionally advertises platform capabilities the client can actually
consume, instead of pretending the browser app hosts merchant-facing UCP
endpoints.

## Runtime Gemini API Key

The REST orchestration flow uses Gemini for shopper-intent planning and
freeform address parsing.

You no longer need to hardcode the API key in `src/environments/environment.ts`.
Enter it in the password-style field in the app header. The value is stored in
browser local storage for local development.

## How To Start

```bash
cd /home/pratham/poc/ucp-angular-client
npm install
npm start
```

Open:

```text
http://localhost:4200
```

## Merchant Setup

This client expects a merchant server to already exist.

For the local sample repos:

- REST sample merchant: `../ucp-sample-implementation/rest/python/server`
- A2A sample merchant: `../ucp-sample-implementation/a2a`

The current Angular merchant registry points to:

- REST: `http://localhost:8183`
- A2A: `http://localhost:10999`

## Testing Your Own UCP Merchant

To test your own merchant implementation:

1. Keep your merchant profile and schemas aligned with the official UCP naming
   and version rules.
2. Point the Angular merchant registry at your merchant base URL.
3. Make sure your merchant advertises the capabilities you want the platform to
   use.
4. Use this client to verify discovery, negotiation, checkout, fulfillment, and
   payment rendering end to end.

## Reference Sources

This client should be developed and checked against these local sources:

- Official protocol docs: `/home/pratham/poc/ucp-official/`
- Schema composition and validation tool: `/home/pratham/poc/ucp-schema/`
- Conformance tests: `/home/pratham/poc/conformance/`

Recommended workflow:

```bash
cd /home/pratham/poc/ucp-schema
```

Use `ucp-schema` to inspect schema composition and validate payloads.

```bash
cd /home/pratham/poc/conformance
```

Use the conformance suite against your merchant to catch protocol violations
before demoing with this client.

## What This Client Is Not

- It is not the merchant.
- It is not the source of truth for cart or checkout state.
- It should not hardcode a product catalog for REST flows.
- It should not invent capabilities outside the business/platform intersection.

## Current Scope

- REST discovery and checkout orchestration
- REST catalog search for capability-driven product lookup
- Merchant-driven fulfillment selection
- Mock payment instrument submission for local testing
- A2A message/send integration for the sample agent flow

If you replace the sample merchant with a real brand-specific UCP layer, this
client should still work as a platform test harness as long as the merchant
follows the UCP profile, capability, schema, and transport contracts.
