#!/usr/bin/env bash
# =============================================================================
# Stop Script for UCP REST Sample
# =============================================================================

SERVER_PID_FILE="/tmp/ucp_server.pid"

if [ -f "$SERVER_PID_FILE" ]; then
    PID=$(cat "$SERVER_PID_FILE")
    if kill -0 "$PID" 2>/dev/null; then
        echo "Killing UCP REST Server (PID: $PID)..."
        kill "$PID"
        echo "Server stopped."
    else
        echo "Server process (PID: $PID) is no longer running."
    fi
    rm "$SERVER_PID_FILE"
else
    echo "No running server PID file found at $SERVER_PID_FILE."
fi

# Fallback: kill any process on port 8182
if lsof -ti:8182 &>/dev/null; then
    echo "Killing any remaining process on port 8182..."
    kill $(lsof -ti:8182)
fi
