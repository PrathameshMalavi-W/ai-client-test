# Fix Sample Scripts and Build Angular Mock AI Client

This plan covers fixing the startup issues with the existing UCP samples, adding convenient stop scripts, and creating a new Angular-based mock AI client application that meets your requirements for POC demonstration.

## Open Questions

> [!WARNING]
> **Angular Version**
> I will use the latest Angular version (v19) via `@angular/cli`. Is there a specific older version of Angular you'd prefer me to use for this POC?

> [!WARNING]
> **A2A Support in Angular**
> The current React app sends A2A (JSON-RPC) messages. For the new Angular app, I will replicate this A2A JSON-RPC communication logic to interact with the `business_agent` (A2A backend). Does this align with how you want the Angular app to communicate with the merchant?

> [!IMPORTANT]
> **Merchant Registry**
> I will build a simple "Merchant Registry" dropdown in the Angular app where you can select between different merchants (e.g., the A2A Cymbal Retail agent on port 10999, and the REST Flower Shop on port 8182). When you switch, the app will perform UCP discovery (`/.well-known/ucp`) on the selected merchant and update the capabilities dynamically. Is this the behavior you are looking for?

## Proposed Changes

### 1. Script Fixes & Stop Scripts
The existing start scripts have a few pathing and dependency issues which I will fix, and I will add stop scripts to easily clean up background processes.

#### [MODIFY] [rest/python/start.sh](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-sample-implementation/rest/python/start.sh)
Fix the `REPO_ROOT` calculation so it correctly points to the `poc` folder. Move the misplaced `python-sdk` directory.

#### [NEW] [rest/python/stop.sh](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-sample-implementation/rest/python/stop.sh)
Create a script to kill the REST server using its PID file `/tmp/ucp_server.pid`.

#### [MODIFY] [a2a/business_agent/pyproject.toml](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-sample-implementation/a2a/business_agent/pyproject.toml)
Add `starlette` and `sse-starlette` to the dependencies list to fix the `JSONRPCApplication` import error.

#### [NEW] [a2a/stop.sh](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-sample-implementation/a2a/stop.sh)
Create a script to kill the A2A server and Chat client using their PID files `/tmp/ucp_a2a_agent.pid` and `/tmp/ucp_chat_client.pid`.

---

### 2. Angular Mock AI Client
I will create a completely new Angular application that acts as a flexible AI client.

#### [NEW] [ucp-angular-client/](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-angular-client/)
A new Angular workspace generated via `npx @angular/cli new`.

#### [NEW] [ucp-angular-client/.env](file:///wsl.localhost/Ubuntu-22.04/home/pratham/poc/ucp-angular-client/.env)
Environment file for storing the Gemini API key and other configurations.

#### [NEW] Angular Components and Services
- **RegistryService**: Maintains a list of known merchants (REST Flower Shop, A2A Cymbal Retail).
- **UcpDiscoveryService**: Fetches and parses the `/.well-known/ucp` profile to understand the merchant's capabilities.
- **AgentCommunicationService**: Handles the A2A (JSON-RPC) or standard REST HTTP calls depending on the selected merchant's profile.
- **MockCredentialProvider**: Simulates payment methods (Visa, AMEX) and returns mock tokens for checkout completion.
- **Main UI Components**: A modern, dynamic UI to display products, a shopping cart, checkout session details, and payment selection, mimicking an AI agent interface.

## Explanation: Why REST didn't have an AI client UI?
To answer your question: The REST implementation didn't have a UI client because it was designed to show that **UCP is just a standardized API specification** (like OpenAPI for commerce). It proves that UCP does *not* require complex AI or agent frameworks (like ADK) on the merchant side. The client side in the real world is the AI (like Google Assistant). In the REST sample, this AI client is simulated by a simple Python script (`simple_happy_path_client.py`) to show the raw HTTP calls a real AI would make.

## Verification Plan
### Manual Verification
1. I will run the fixed `start.sh` scripts for both REST and A2A to ensure they start successfully without errors.
2. I will run the `stop.sh` scripts to ensure they properly terminate the background processes.
3. I will start the new Angular app (`npm start`) and verify that it can successfully discover both local merchant profiles (port 8182 and 10999), create checkout sessions, and complete a mock payment.
