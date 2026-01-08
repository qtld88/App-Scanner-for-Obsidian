#!/bin/bash

APP_NAME="$1"

if [ -z "$APP_NAME" ]; then
    echo "Usage: $0 <app_name>"
    exit 1
fi

echo "Searching for: $APP_NAME"

APP_LOWER=$(echo "$APP_NAME" | tr '[:upper:]' '[:lower:]' | tr -d ' ')

if [ -z "$APP_LOWER" ]; then
    echo "Error: Invalid app name"
    exit 1
fi

COMMON_DOMAINS=(
    "https://${APP_LOWER}.com"
    "https://${APP_LOWER}.org"
    "https://${APP_LOWER}.net"
    "https://www.${APP_LOWER}.com"
    "https://www.${APP_LOWER}.org"
)

FOUND_URL=""
for domain in "${COMMON_DOMAINS[@]}"; do
    HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "$domain" 2>/dev/null)
    if [[ "$HTTP_CODE" =~ ^[23] ]]; then
        FOUND_URL="$domain"
        echo "Found: $FOUND_URL"
        break
    fi
done

if [ -z "$FOUND_URL" ]; then
    echo "Could not find website automatically"
    CONTEXT="Application name: $APP_NAME (no website found)"
else
    CONTEXT="Application name: $APP_NAME
Website: $FOUND_URL"
fi

echo "Querying LLM..."

if ! pgrep -x "ollama" > /dev/null; then
    echo "Starting Ollama..."
    ollama serve > /dev/null 2>&1 &
    sleep 2
fi

PROMPT="$CONTEXT

Determine for this application:
1. Official website URL (use found URL or guess from name)
2. Is it FOSS/Open Source? (true/false)
3. Category tags (3-5 tags: productivity, design, development, etc.)

Reply ONLY with JSON:
{\"url\":\"https://example.com\",\"foss\":false,\"tags\":\"tag1,tag2,tag3\"}"

API_RESPONSE=$(curl -s http://localhost:11434/api/generate -d "{
  \"model\": \"llama3.2:3b\",
  \"prompt\": $(echo "$PROMPT" | jq -Rs .),
  \"stream\": false
}")

if [ $? -ne 0 ]; then
    echo "Error: Ollama API failed"
    exit 1
fi

RESPONSE=$(echo "$API_RESPONSE" | jq -r '.response')

JSON=$(echo "$RESPONSE" | grep -o '{.*}' | head -1)

if [ -z "$JSON" ]; then
    echo "Error: No JSON in response"
    echo "Raw response: $RESPONSE"
    exit 1
fi

echo "$JSON" | jq .
