#!/usr/bin/env bash
# =============================================================================
# UCP A2A Sample — Full Setup & Start Script
# =============================================================================
# This script will:
#   1. Check and install uv (Python package manager)
#   2. Check and install Node.js + npm
#   3. Check for GOOGLE_API_KEY and set up .env
#   4. Install all business_agent Python dependencies
#   5. Install all chat-client Node.js dependencies
#   6. Start the Cymbal Retail Agent (Python) on port 10999
#   7. Start the Chat Client (React UI) on port 3000
#   8. Print access instructions
# =============================================================================

set -e  # Exit immediately on any error

# ─── Colors ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m' # No Color

log_step()  { echo -e "\n${BLUE}${BOLD}▶ $1${NC}"; }
log_ok()    { echo -e "  ${GREEN}✓ $1${NC}"; }
log_warn()  { echo -e "  ${YELLOW}⚠ $1${NC}"; }
log_error() { echo -e "  ${RED}✗ $1${NC}"; }
log_info()  { echo -e "  ${CYAN}→ $1${NC}"; }

# ─── Paths ────────────────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENT_DIR="$SCRIPT_DIR/business_agent"
CLIENT_DIR="$SCRIPT_DIR/chat-client"

echo ""
echo -e "${BOLD}╔═══════════════════════════════════════════════╗${NC}"
echo -e "${BOLD}║      UCP A2A Sample — Startup Script          ║${NC}"
echo -e "${BOLD}╚═══════════════════════════════════════════════╝${NC}"
echo ""
log_info "A2A root:       $SCRIPT_DIR"
log_info "Business agent: $AGENT_DIR"
log_info "Chat client:    $CLIENT_DIR"

# ─── Step 1: Check GOOGLE_API_KEY ─────────────────────────────────────────
log_step "Step 1: Checking GOOGLE_API_KEY"

ENV_FILE="$AGENT_DIR/.env"
EXAMPLE_FILE="$AGENT_DIR/env.example"

# If key is passed as env var or already in .env, use it
if [ -f "$ENV_FILE" ] && grep -q "GOOGLE_API_KEY=" "$ENV_FILE" && \
   [ -n "$(grep GOOGLE_API_KEY "$ENV_FILE" | cut -d= -f2)" ]; then
  API_KEY=$(grep GOOGLE_API_KEY "$ENV_FILE" | cut -d= -f2)
  if [[ "$API_KEY" != "<your gemini api key>" && -n "$API_KEY" ]]; then
    log_ok ".env already configured with API key"
  else
    NEED_KEY=true
  fi
elif [ -n "$GOOGLE_API_KEY" ]; then
  log_ok "GOOGLE_API_KEY found in environment"
  echo "GOOGLE_API_KEY=$GOOGLE_API_KEY" > "$ENV_FILE"
  log_ok ".env created from environment variable"
else
  NEED_KEY=true
fi

if [ "${NEED_KEY:-false}" = "true" ]; then
  echo ""
  echo -e "  ${RED}${BOLD}GOOGLE_API_KEY is required!${NC}"
  echo ""
  echo -e "  Get a free key from: ${CYAN}https://aistudio.google.com/apikey${NC}"
  echo ""
  echo -n -e "  ${YELLOW}Enter your Gemini API key (or press Enter to skip and set it manually later): ${NC}"
  read -r USER_KEY
  if [ -n "$USER_KEY" ]; then
    echo "GOOGLE_API_KEY=$USER_KEY" > "$ENV_FILE"
    log_ok "API key saved to $ENV_FILE"
  else
    cp "$EXAMPLE_FILE" "$ENV_FILE"
    log_warn "Skipped. Edit '$ENV_FILE' and add your key, then re-run this script."
    log_warn "The agent will NOT start without a valid GOOGLE_API_KEY."
    echo ""
    echo -e "  ${YELLOW}You can still run the mock client (chat UI) independently.${NC}"
    echo -e "  ${YELLOW}But it needs the agent to be running to work properly.${NC}"
    echo ""
    SKIP_AGENT=true
  fi
fi

# ─── Step 2: Check Python ─────────────────────────────────────────────────
log_step "Step 2: Checking Python"
if ! command -v python3 &>/dev/null; then
  log_warn "Python3 not found. Installing..."
  sudo apt-get update -qq && sudo apt-get install -y python3 python3-pip
else
  PY_VERSION=$(python3 --version)
  log_ok "Found: $PY_VERSION"
fi

# ─── Step 3: Check/Install uv ─────────────────────────────────────────────
log_step "Step 3: Checking uv (Python package manager)"
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"

if ! command -v uv &>/dev/null; then
  log_warn "uv not found. Installing..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
  if ! command -v uv &>/dev/null; then
    log_error "uv install failed. Please run: curl -LsSf https://astral.sh/uv/install.sh | sh"
    exit 1
  fi
  log_ok "uv installed: $(uv --version)"
else
  log_ok "Found: $(uv --version)"
fi

# ─── Step 4: Check/Install Node.js ────────────────────────────────────────
log_step "Step 4: Checking Node.js"

if ! command -v node &>/dev/null; then
  log_warn "Node.js not found. Installing via NodeSource (LTS)..."
  curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash - 2>/dev/null
  sudo apt-get install -y nodejs 2>/dev/null
  if ! command -v node &>/dev/null; then
    log_error "Node.js installation failed."
    log_error "Please install manually: https://nodejs.org/en/download"
    exit 1
  fi
  log_ok "Node.js installed: $(node --version)"
else
  NODE_VERSION=$(node --version)
  log_ok "Found: Node.js $NODE_VERSION"
  # Warn if old version
  MAJOR=$(echo "$NODE_VERSION" | sed 's/v//' | cut -d. -f1)
  if [ "$MAJOR" -lt 18 ]; then
    log_warn "Node.js $NODE_VERSION is too old. Need v18+."
    log_warn "Please upgrade: https://nodejs.org/en/download"
    exit 1
  fi
fi

if ! command -v npm &>/dev/null; then
  log_error "npm not found even after Node.js install. Something went wrong."
  exit 1
else
  log_ok "npm: $(npm --version)"
fi

# ─── Step 5: Install business_agent Python dependencies ───────────────────
log_step "Step 5: Installing business_agent Python dependencies"
(cd "$AGENT_DIR" && uv sync --quiet)
log_ok "Python dependencies installed"

# ─── Step 6: Install chat-client Node.js dependencies ─────────────────────
log_step "Step 6: Installing chat-client Node.js dependencies"
(cd "$CLIENT_DIR" && npm install --silent)
log_ok "Node.js dependencies installed"

# ─── Step 7: Start business_agent ─────────────────────────────────────────
if [ "${SKIP_AGENT:-false}" = "false" ]; then
  log_step "Step 7: Starting Cymbal Retail Agent (A2A backend) on port 10999"

  # Kill any existing process on 10999
  if lsof -ti:10999 &>/dev/null 2>&1; then
    log_warn "Port 10999 already in use. Killing existing process..."
    kill "$(lsof -ti:10999)" 2>/dev/null || true
    sleep 1
  fi

  (cd "$AGENT_DIR" && uv run business_agent) > /tmp/ucp_a2a_agent.log 2>&1 &
  AGENT_PID=$!
  echo $AGENT_PID > /tmp/ucp_a2a_agent.pid
  log_info "Agent started with PID: $AGENT_PID"
  log_info "Waiting for agent to be ready..."

  # Wait up to 20 seconds for agent to be ready
  for i in $(seq 1 20); do
    if curl -sf http://localhost:10999/.well-known/agent-card.json > /dev/null 2>&1; then
      log_ok "Agent is ready!"
      break
    fi
    if [ $i -eq 20 ]; then
      log_error "Agent did not start in time. Check logs at /tmp/ucp_a2a_agent.log"
      tail -20 /tmp/ucp_a2a_agent.log
      exit 1
    fi
    sleep 1
    echo -n "."
  done
  echo ""
else
  log_warn "Skipping agent start (no API key). You can start it later manually:"
  log_info "  cd $AGENT_DIR && uv run business_agent"
fi

# ─── Step 8: Start chat-client ─────────────────────────────────────────────
log_step "Step 8: Starting Chat Client (React UI) on port 3000"

# Kill any existing process on port 3000
if lsof -ti:3000 &>/dev/null 2>&1; then
  log_warn "Port 3000 already in use. Killing existing process..."
  kill "$(lsof -ti:3000)" 2>/dev/null || true
  sleep 1
fi

(cd "$CLIENT_DIR" && npm run dev -- --host 0.0.0.0 --port 3000) > /tmp/ucp_chat_client.log 2>&1 &
CLIENT_PID=$!
echo $CLIENT_PID > /tmp/ucp_chat_client.pid
log_info "Chat client started with PID: $CLIENT_PID"
log_info "Waiting for chat client to be ready..."

for i in $(seq 1 20); do
  if curl -sf http://localhost:3000 > /dev/null 2>&1; then
    log_ok "Chat client is ready!"
    break
  fi
  if [ $i -eq 20 ]; then
    log_warn "Chat client may still be starting. Check logs at /tmp/ucp_chat_client.log"
    break
  fi
  sleep 1
  echo -n "."
done
echo ""

# ─── Summary ──────────────────────────────────────────────────────────────
echo ""
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}${BOLD}  ✅ UCP A2A Sample is RUNNING                          ${NC}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
if [ "${SKIP_AGENT:-false}" = "false" ]; then
  echo -e "  ${CYAN}Cymbal Retail Agent (Merchant / A2A backend):${NC}"
  echo -e "  ${BOLD}  http://localhost:10999${NC}"
  echo -e "  ${CYAN}  UCP Profile:${NC}   http://localhost:10999/.well-known/ucp"
  echo -e "  ${CYAN}  Agent Card:${NC}    http://localhost:10999/.well-known/agent-card.json"
  echo -e "  ${CYAN}  Logs:${NC}          tail -f /tmp/ucp_a2a_agent.log"
  echo ""
fi
echo -e "  ${CYAN}Chat Client (Your Mock AI Client UI):${NC}"
echo -e "  ${BOLD}  http://localhost:3000${NC}  ← Open this in your browser!"
echo -e "  ${CYAN}  Client UCP Profile:${NC}  http://localhost:3000/profile/agent-profile.json"
echo -e "  ${CYAN}  Logs:${NC}                tail -f /tmp/ucp_chat_client.log"
echo ""
echo -e "  ${YELLOW}${BOLD}Try these chat messages:${NC}"
echo -e "  ${YELLOW}  • \"show me cookies available in stock\"${NC}"
echo -e "  ${YELLOW}  • \"add 2 chocolate chip cookies to my cart\"${NC}"
echo -e "  ${YELLOW}  • \"what are my shipping options?\"${NC}"
echo ""
echo -e "  ${CYAN}Stop everything:${NC}"
echo -e "  ${BOLD}  kill \$(cat /tmp/ucp_a2a_agent.pid) \$(cat /tmp/ucp_chat_client.pid)${NC}"
echo ""
