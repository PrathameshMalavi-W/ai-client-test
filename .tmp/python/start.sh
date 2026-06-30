#!/usr/bin/env bash
# =============================================================================
# UCP REST Python Sample — Full Setup & Start Script
# =============================================================================
# This script will:
#   1. Check and install uv (Python package manager)
#   2. Clone the python-sdk (required dependency)
#   3. Install all server dependencies
#   4. Initialize the SQLite database with flower shop test data
#   5. Start the UCP merchant server on port 8182
#   6. Run the happy-path mock AI client script against it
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
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"  # /home/pratham/poc
SDK_DIR="$REPO_ROOT/python-sdk"
SERVER_DIR="$SCRIPT_DIR/server"
CLIENT_DIR="$SCRIPT_DIR/client/flower_shop"
DB_DIR="/tmp/ucp_test"

echo ""
echo -e "${BOLD}╔═══════════════════════════════════════════════╗${NC}"
echo -e "${BOLD}║    UCP REST Python Sample — Startup Script    ║${NC}"
echo -e "${BOLD}╚═══════════════════════════════════════════════╝${NC}"
echo ""
log_info "Repo root:  $REPO_ROOT"
log_info "SDK dir:    $SDK_DIR"
log_info "Server dir: $SERVER_DIR"

# ─── Step 1: Check Python ──────────────────────────────────────────────────
log_step "Step 1: Checking Python"
if ! command -v python3 &>/dev/null; then
  log_warn "Python3 not found. Installing..."
  sudo apt-get update -qq && sudo apt-get install -y python3 python3-pip
else
  PY_VERSION=$(python3 --version)
  log_ok "Found: $PY_VERSION"
fi

# ─── Step 2: Check/Install uv ─────────────────────────────────────────────
log_step "Step 2: Checking uv (Python package manager)"
if ! command -v uv &>/dev/null; then
  log_warn "uv not found. Installing..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  # Source the shell profile to get uv in PATH
  export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
  if ! command -v uv &>/dev/null; then
    log_error "uv install failed. Please run: curl -LsSf https://astral.sh/uv/install.sh | sh"
    log_error "Then re-run this script."
    exit 1
  fi
  log_ok "uv installed: $(uv --version)"
else
  log_ok "Found: $(uv --version)"
fi

# Make sure uv is on PATH for the rest of the script
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"

# ─── Step 3: Clone python-sdk ──────────────────────────────────────────────
log_step "Step 3: Checking UCP Python SDK"
# The server's pyproject.toml expects the SDK at ../../../../python-sdk/
# relative to rest/python/server/ → which means poc/python-sdk/
if [ -d "$SDK_DIR" ]; then
  log_ok "SDK already exists at: $SDK_DIR"
  log_info "Pulling latest changes..."
  git -C "$SDK_DIR" pull --ff-only 2>/dev/null || log_warn "Could not pull SDK updates (maybe no internet or already up to date)"
else
  log_warn "SDK not found. Cloning from GitHub..."
  git clone https://github.com/Universal-Commerce-Protocol/python-sdk.git "$SDK_DIR"
  log_ok "SDK cloned to: $SDK_DIR"
fi

# Install SDK dependencies
log_info "Installing SDK dependencies..."
(cd "$SDK_DIR" && uv sync --quiet)
log_ok "SDK dependencies installed"

# ─── Step 4: Install server dependencies ──────────────────────────────────
log_step "Step 4: Installing server dependencies"
(cd "$SERVER_DIR" && uv sync --quiet)
log_ok "Server dependencies installed"

# ─── Step 5: Install client dependencies ──────────────────────────────────
log_step "Step 5: Installing client dependencies"
(cd "$CLIENT_DIR" && uv sync --quiet)
log_ok "Client dependencies installed"

# ─── Step 6: Initialize the test database ─────────────────────────────────
log_step "Step 6: Initializing test database (flower shop data)"
mkdir -p "$DB_DIR"

if [ -f "$DB_DIR/products.db" ] && [ -f "$DB_DIR/transactions.db" ]; then
  log_warn "Database already exists. Re-creating for a fresh start..."
  rm -f "$DB_DIR/products.db" "$DB_DIR/transactions.db"
fi

TEST_DATA_DIR="$SCRIPT_DIR/test_data/flower_shop"
(cd "$SERVER_DIR" && uv run import_csv.py \
  --products_db_path="$DB_DIR/products.db" \
  --transactions_db_path="$DB_DIR/transactions.db" \
  --data_dir="$TEST_DATA_DIR")
log_ok "Database initialized at: $DB_DIR"

# ─── Step 7: Start the server ─────────────────────────────────────────────
log_step "Step 7: Starting UCP Merchant Server on port 8182"
log_info "The server will run in the background. Logs will be in /tmp/ucp_server.log"

# Kill any existing server on port 8182
if lsof -ti:8182 &>/dev/null 2>&1; then
  log_warn "Port 8182 already in use. Killing existing process..."
  kill "$(lsof -ti:8182)" 2>/dev/null || true
  sleep 1
fi

(cd "$SERVER_DIR" && uv run server.py \
  --products_db_path="$DB_DIR/products.db" \
  --transactions_db_path="$DB_DIR/transactions.db" \
  --port=8182) > /tmp/ucp_server.log 2>&1 &

SERVER_PID=$!
echo $SERVER_PID > /tmp/ucp_server.pid

log_info "Server started with PID: $SERVER_PID"
log_info "Waiting for server to be ready..."

# Wait up to 15 seconds for the server to be ready
for i in $(seq 1 15); do
  if curl -sf http://localhost:8182/.well-known/ucp > /dev/null 2>&1; then
    log_ok "Server is ready!"
    break
  fi
  if [ $i -eq 15 ]; then
    log_error "Server did not start in time. Check logs at /tmp/ucp_server.log"
    cat /tmp/ucp_server.log
    exit 1
  fi
  sleep 1
  echo -n "."
done

echo ""
echo -e "\n${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}${BOLD}  ✅ UCP Merchant Server is RUNNING              ${NC}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "  ${CYAN}UCP Profile (Capabilities):${NC}"
echo -e "  ${BOLD}→ http://localhost:8182/.well-known/ucp${NC}"
echo ""
echo -e "  ${CYAN}API Docs (Swagger UI):${NC}"
echo -e "  ${BOLD}→ http://localhost:8182/docs${NC}"
echo ""
echo -e "  ${CYAN}Server Logs:${NC}"
echo -e "  ${BOLD}→ tail -f /tmp/ucp_server.log${NC}"
echo ""
echo -e "  ${CYAN}Stop the server:${NC}"
echo -e "  ${BOLD}→ kill \$(cat /tmp/ucp_server.pid)${NC}"
echo ""

# ─── Step 8: Run mock AI client ───────────────────────────────────────────
log_step "Step 8: Running mock AI client (happy path demo)"
echo ""
echo -e "  ${YELLOW}This simulates an AI agent doing a full shopping flow:${NC}"
echo -e "  ${YELLOW}Discovery → Checkout → Add items → Discount → Shipping → Pay${NC}"
echo ""

(cd "$CLIENT_DIR" && uv run simple_happy_path_client.py \
  --server_url=http://localhost:8182)

echo ""
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}${BOLD}  ✅ Happy path demo completed!                  ${NC}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "  ${CYAN}The server is still running at http://localhost:8182${NC}"
echo -e "  ${CYAN}You can explore the API using the Swagger UI at:${NC}"
echo -e "  ${BOLD}  http://localhost:8182/docs${NC}"
echo ""
echo -e "  ${CYAN}Try querying the UCP profile:${NC}"
echo -e "  ${BOLD}  curl http://localhost:8182/.well-known/ucp | python3 -m json.tool${NC}"
echo ""
