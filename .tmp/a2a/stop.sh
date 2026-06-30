#!/usr/bin/env bash
# =============================================================================
# Stop Script for UCP A2A Sample
# =============================================================================

AGENT_PID_FILE="/tmp/ucp_a2a_agent.pid"
CLIENT_PID_FILE="/tmp/ucp_chat_client.pid"

if [ -f "$AGENT_PID_FILE" ]; then
    PID=$(cat "$AGENT_PID_FILE")
    if kill -0 "$PID" 2>/dev/null; then
        echo "Killing A2A Agent (PID: $PID)..."
        kill "$PID"
        echo "Agent stopped."
    else
        echo "Agent process (PID: $PID) is no longer running."
    fi
    rm "$AGENT_PID_FILE"
else
    echo "No running agent PID file found at $AGENT_PID_FILE."
fi

if [ -f "$CLIENT_PID_FILE" ]; then
    PID=$(cat "$CLIENT_PID_FILE")
    if kill -0 "$PID" 2>/dev/null; then
        echo "Killing Chat Client (PID: $PID)..."
        kill "$PID"
        echo "Client stopped."
    else
        echo "Client process (PID: $PID) is no longer running."
    fi
    rm "$CLIENT_PID_FILE"
else
    echo "No running client PID file found at $CLIENT_PID_FILE."
fi

# Fallback: kill processes on ports 10999 and 3000
if lsof -ti:10999 &>/dev/null; then
    echo "Killing any remaining process on port 10999 (Agent)..."
    kill $(lsof -ti:10999)
fi

if lsof -ti:3000 &>/dev/null; then
    echo "Killing any remaining process on port 3000 (Client)..."
    kill $(lsof -ti:3000)
fi
