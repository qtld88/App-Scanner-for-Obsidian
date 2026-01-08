#!/bin/bash

# App Inventory Synchronization Script

APPS_DIR="/Users/qtld/Documents/ObsidianNotes/GEEK/APPS"
ICONS_DIR="/Users/qtld/Documents/ObsidianNotes/RESSOURCES/Divers/attachments/APPS ICONS"
TEMPLATE_FILE="/Users/qtld/Documents/ObsidianNotes/RESSOURCES/Divers/Templates/Template App.md"

CHANGES_MADE=0
ADDED_APPS=()
DELETED_FILES=()

echo "APP INVENTORY SYNCHRONIZATION"
echo "============================"
echo ""

# ---------- FUNCTIONS ----------

query_llm_for_app() {
    local app_name="$1"
    
    local app_lower=$(echo "$app_name" | tr '[:upper:]' '[:lower:]' | tr -d ' ')
    
    if [ -z "$app_lower" ]; then
        return 1
    fi
    
    local common_domains=(
        "https://${app_lower}.com"
        "https://${app_lower}.org"
        "https://${app_lower}.net"
        "https://www.${app_lower}.com"
        "https://www.${app_lower}.org"
    )
    
    local found_url=""
    for domain in "${common_domains[@]}"; do
        local http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 3 "$domain" 2>/dev/null)
        if [[ "$http_code" =~ ^[23] ]]; then
            found_url="$domain"
            break
        fi
    done
    
    local context
    if [ -z "$found_url" ]; then
        context="Application name: $app_name (no website found)"
    else
        context="Application name: $app_name
Website: $found_url"
    fi
    
    if ! pgrep -x "ollama" > /dev/null; then
        ollama serve > /dev/null 2>&1 &
        sleep 2
    fi
    
    local prompt="$context

Determine for this application:
1. Official website URL (use found URL or guess from name)
2. Is it FOSS/Open Source? (true/false)
3. Category tags (3-5 tags: productivity, design, development, etc.)
4. Brief description (one sentence explaining what the app does)

Reply ONLY with JSON:
{\"url\":\"https://example.com\",\"foss\":false,\"tags\":\"tag1,tag2,tag3\",\"description\":\"Brief description here\"}"
    
    local api_response=$(curl -s http://localhost:11434/api/generate -d "{
      \"model\": \"llama3.2:3b\",
      \"prompt\": $(echo "$prompt" | jq -Rs .),
      \"stream\": false
    }")
    
    if [ $? -ne 0 ]; then
        return 1
    fi
    
    local response=$(echo "$api_response" | jq -r '.response')
    local json=$(echo "$response" | grep -o '{.*}' | head -1)
    
    if [ -z "$json" ]; then
        return 1
    fi
    
    echo "$json"
    return 0
}

get_app_details() {
    local app_name="$1"
    
    APP_TAGS=""
    APP_LINK=""
    APP_FOSS=""
    APP_DESCRIPTION=""
    APP_TYPE=""

    echo ""
    echo "Getting details for: $app_name"
    
    read -p "Use LLM to auto-fill? (Y/n): " use_llm </dev/tty
    
    if [[ "$use_llm" =~ ^[Nn] ]]; then
        APP_TAGS=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Tags (comma-separated):" default answer "")' 2>/dev/null)
        APP_LINK=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Official URL:" default answer "https://")' 2>/dev/null)
        APP_FOSS=$(osascript -e 'tell application "System Events" to button returned of (display dialog "Is it FOSS?" buttons {"false", "true"} default button 1)' 2>/dev/null)
        APP_DESCRIPTION=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Description:" default answer "")' 2>/dev/null)
    else
        while true; do
            echo "Querying LLM..."
            LLM_JSON=$(query_llm_for_app "$app_name")
            LLM_EXIT=$?
            
            if [ $LLM_EXIT -eq 0 ] && echo "$LLM_JSON" | jq . >/dev/null 2>&1; then
                APP_TAGS=$(echo "$LLM_JSON" | jq -r '.tags | if type == "array" then join(", ") else . end')
                APP_LINK=$(echo "$LLM_JSON" | jq -r '.url')
                APP_FOSS=$(echo "$LLM_JSON" | jq -r '.foss')
                APP_DESCRIPTION=$(echo "$LLM_JSON" | jq -r '.description // empty')
                
                echo "Suggested values:"
                echo "  Tags: $APP_TAGS"
                echo "  URL: $APP_LINK"
                echo "  FOSS: $APP_FOSS"
                if [ -n "$APP_DESCRIPTION" ]; then
                    echo "  Description: $APP_DESCRIPTION"
                fi
                echo ""
                
                APP_TAGS=$(osascript -e "tell application \"System Events\" to text returned of (display dialog \"Tags (comma-separated):\" default answer \"$APP_TAGS\")" 2>/dev/null)
                APP_LINK=$(osascript -e "tell application \"System Events\" to text returned of (display dialog \"Official URL:\" default answer \"$APP_LINK\")" 2>/dev/null)
                APP_FOSS=$(osascript -e "tell application \"System Events\" to button returned of (display dialog \"Is it FOSS?\" buttons {\"false\", \"true\"} default button $([ \"$APP_FOSS\" = \"true\" ] && echo 2 || echo 1))" 2>/dev/null)
                APP_DESCRIPTION=$(osascript -e "tell application \"System Events\" to text returned of (display dialog \"Description:\" default answer \"$APP_DESCRIPTION\")" 2>/dev/null)
                
                break
            fi
            
            choice=$(osascript -e 'tell application "System Events" to display dialog "LLM query failed. What would you like to do?" buttons {"Retry", "Manual", "Skip"} default button 1' -e 'button returned of result' 2>/dev/null)
            
            if [ "$choice" = "Skip" ]; then
                return 1
            elif [ "$choice" = "Manual" ]; then
                APP_TAGS=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Tags (comma-separated):" default answer "")' 2>/dev/null)
                APP_LINK=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Official URL:" default answer "https://")' 2>/dev/null)
                APP_FOSS=$(osascript -e 'tell application "System Events" to button returned of (display dialog "Is it FOSS?" buttons {"false", "true"} default button 1)' 2>/dev/null)
                APP_DESCRIPTION=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Description:" default answer "")' 2>/dev/null)
                break
            fi
        done
        
        if [ -z "$APP_DESCRIPTION" ]; then
            APP_DESCRIPTION=$(osascript -e 'tell application "System Events" to text returned of (display dialog "Description:" default answer "")' 2>/dev/null)
        fi
    fi

    if [ -z "$APP_TAGS" ] || [ -z "$APP_LINK" ] || [ -z "$APP_FOSS" ] || [ -z "$APP_DESCRIPTION" ]; then
        echo "Error: all fields are required"
        return 1
    fi
    
    APP_TYPE="application"

    return 0
}

process_icon() {
    local app_name="$1"
    local app_path="/Applications/${app_name}.app"
    local icon_file="${app_name}_icon.png"

    if [ -d "$app_path/Contents/Resources" ]; then
        found_icns=$(find "$app_path/Contents/Resources" -name "*.icns" 2>/dev/null | head -1)
        if [ -n "$found_icns" ]; then
            sips -s format png "$found_icns" --out "$ICONS_DIR/$icon_file" >/dev/null 2>&1
            return 0
        fi

        found_png=$(find "$app_path/Contents/Resources" -name "*.png" 2>/dev/null | head -1)
        if [ -n "$found_png" ]; then
            cp "$found_png" "$ICONS_DIR/$icon_file"
            return 0
        fi
    fi

    sips -s format png -z 256 256 /System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericApplicationIcon.icns \
        --out "$ICONS_DIR/$icon_file" >/dev/null 2>&1 || touch "$ICONS_DIR/$icon_file"
}

create_md_file() {
    local app_name="$1"
    local md_file="${app_name}.md"
    
    IFS=',' read -ra TAG_ARRAY <<< "$APP_TAGS"
    local yaml_tags=""
    for tag in "${TAG_ARRAY[@]}"; do
        tag=$(echo "$tag" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        yaml_tags="${yaml_tags}  - ${tag}\n"
    done
    
    {
        echo "---"
        echo "tags:"
        echo -e "${yaml_tags}type: ${APP_TYPE}"
        echo "link: \"[🔗](${APP_LINK})\""
        echo "FOSS: ${APP_FOSS}"
        echo "icon: \"[[${app_name}_icon.png]]\""
        echo "---"
        echo "${APP_DESCRIPTION}"
    } > "$APPS_DIR/$md_file"
}

normalize_name() {
    echo "$1" \
        | tr '[:upper:]' '[:lower:]' \
        | sed 's/[ _.-]/_/g' \
        | sed 's/_$//' \
        | sed 's/^_//'
}

check_orphaned_md() {
    for md in "$APPS_DIR"/*.md; do
        [ -f "$md" ] || continue

        md_base=$(basename "$md" .md)
        md_norm=$(normalize_name "$md_base")

        found=false

        while IFS= read -r app; do
            app_name=$(basename "$app" .app)
            app_norm=$(normalize_name "$app_name")

            if [ "$md_norm" = "$app_norm" ]; then
                found=true
                break
            fi
        done < <(
            find /Applications -maxdepth 2 \( -type d -o -type l \) -name "*.app" ! -path "/Applications/Utilities/*" ! -iname "*uninstall*" 2>/dev/null
        )

        if [ "$found" = false ]; then
            read -p "Delete orphaned file $md ? (y/N): " choice
            case "$choice" in
                [Yy]*) 
                    rm -f "$md"
                    DELETED_FILES+=("$md_base")
                    CHANGES_MADE=1
                    ;;
            esac
        fi
    done
}

check_missing_apps() {
    while IFS= read -r app_path; do
        [ -d "$app_path" ] || continue

        app_name=$(basename "$app_path" .app)
        app_norm=$(normalize_name "$app_name")

        documented=false

        for md in "$APPS_DIR"/*.md; do
            [ -f "$md" ] || continue

            md_base=$(basename "$md" .md)
            md_norm=$(normalize_name "$md_base")

            if [ "$md_norm" = "$app_norm" ]; then
                documented=true
                break
            fi
        done

        if [ "$documented" = true ]; then
            continue
        fi

        echo ""
        echo "Missing documentation for: $app_name"

        if get_app_details "$app_name"; then
            clean_name=$(echo "$app_name" | tr ' ' '_' | tr -d ':')
            process_icon "$clean_name"
            create_md_file "$clean_name"
            ADDED_APPS+=("$app_name")
            CHANGES_MADE=1
        fi
    done < <(
        find /Applications -maxdepth 2 \( -type d -o -type l \) -name "*.app" ! -path "/Applications/Utilities/*" ! -iname "*uninstall*" 2>/dev/null
    )
}


compare_folders() {
    echo "Apps in /Applications: $(find /Applications -maxdepth 1 \( -type d -o -type l \) -name '*.app' ! -iname '*uninstall*' | wc -l)"
    echo "Markdown files: $(ls "$APPS_DIR"/*.md 2>/dev/null | wc -l)"
    echo "Icons: $(ls "$ICONS_DIR"/*.png 2>/dev/null | wc -l)"
}

# ---------- MAIN ----------

mkdir -p "$APPS_DIR" "$ICONS_DIR"

compare_folders
check_missing_apps
check_orphaned_md

echo ""
echo "SUMMARY"
echo "======="

if [ $CHANGES_MADE -eq 0 ]; then
    echo "No changes made."
else
    if [ ${#ADDED_APPS[@]} -gt 0 ]; then
        echo "Added apps (${#ADDED_APPS[@]}):"
        for app in "${ADDED_APPS[@]}"; do
            echo "  + $app"
        done
    fi
    
    if [ ${#DELETED_FILES[@]} -gt 0 ]; then
        echo "Deleted files (${#DELETED_FILES[@]}):"
        for file in "${DELETED_FILES[@]}"; do
            echo "  - $file"
        done
    fi
fi

echo ""
echo "Done."
