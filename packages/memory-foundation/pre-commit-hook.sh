#!/usr/bin/env bash
set -euo pipefail

ERRORS=0
STAGED_FILES=$(git diff --cached --name-only --diff-filter=ACM | grep '^memory/.*\.md$' || true)
[ -z "$STAGED_FILES" ] && exit 0

for FILE in $STAGED_FILES; do
  [ ! -f "$FILE" ] && continue

  FIRST_LINE=$(head -n 1 "$FILE")
  if [ "$FIRST_LINE" != "---" ]; then
    echo "X $FILE: Missing YAML frontmatter (no opening ---)"
    ERRORS=$((ERRORS + 1))
    continue
  fi

  FRONTMATTER=$(awk 'NR==1 && /^---$/{f=1; next} f && /^---$/{exit} f{print}' "$FILE")
  if [ -z "$FRONTMATTER" ]; then
    echo "X $FILE: Empty or malformed YAML frontmatter"
    ERRORS=$((ERRORS + 1))
    continue
  fi

  for FIELD in tags entities related updated; do
    if ! echo "$FRONTMATTER" | grep -E -q "^[[:space:]]*${FIELD}:"; then
      echo "X $FILE: Missing required field: ${FIELD}"
      ERRORS=$((ERRORS + 1))
    fi
  done
done

if [ "$ERRORS" -gt 0 ]; then
  echo ""
  echo "Commit blocked: $ERRORS error(s). Required fields: tags, entities, related, updated"
  exit 1
fi

exit 0
