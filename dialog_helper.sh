#!/bin/bash

show_dialog() {
    local title="$1"
    local message="$2"
    local buttons="$3"
    local default_button="${4:-1}"
    
    osascript <<EOF
tell application "System Events"
    activate
    set userChoice to button returned of (display dialog "$message" with title "$title" buttons {$buttons} default button $default_button)
end tell
return userChoice
EOF
}

show_input() {
    local title="$1"
    local prompt="$2"
    local default="$3"
    
    osascript <<EOF
tell application "System Events"
    activate
    set userInput to text returned of (display dialog "$prompt" with title "$title" default answer "$default")
end tell
return userInput
EOF
}

choice=$(show_dialog "LLM Failed" "The LLM query failed. What would you like to do?" "\"Retry\", \"Manual\", \"Skip\"" 1)
echo "$choice"
