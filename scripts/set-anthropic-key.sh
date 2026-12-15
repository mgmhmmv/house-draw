#!/bin/zsh
# Paste a new Anthropic API key once; it goes to local dev (.dev.vars) and to production
# (the archstudio Worker secret), so localhost and live use the same key.
set -e
cd "$(dirname "$0")/.."
printf 'Paste the new Anthropic API key (hidden), then press Return: '
read -rs KEY
echo
[[ "$KEY" == sk-ant-* ]] || { echo 'That does not look like an Anthropic key (sk-ant-…). Nothing changed.'; exit 1; }

# Local: replace the line in .dev.vars, keeping the other keys.
touch .dev.vars
grep -v '^ANTHROPIC_API_KEY=' .dev.vars > .dev.vars.tmp || true
print -r -- "ANTHROPIC_API_KEY=$KEY" >> .dev.vars.tmp
mv .dev.vars.tmp .dev.vars
chmod 600 .dev.vars
echo 'Local: .dev.vars updated (restart the dev API to pick it up).'

# Production.
print -rn -- "$KEY" | npx wrangler secret put ANTHROPIC_API_KEY
unset KEY
echo 'Production: archstudio secret updated. Done.'
