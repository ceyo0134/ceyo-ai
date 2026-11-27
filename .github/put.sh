#!/bin/bash
# state dalındaki url.json'u günceller. Hata olursa Actions annotation olarak gösterir.
API="repos/$GITHUB_REPOSITORY/contents/url.json"
OUT=$(gh api "$API?ref=state" --jq .sha 2>&1); RC=$?
if [ $RC -eq 0 ]; then SHA="$OUT"; else SHA=""; echo "::notice::sha okunamadi (rc=$RC): $(echo "$OUT" | tr '\n' ' ' | head -c 300)"; fi
ARGS=(-X PUT "$API" -f message=state -f branch=state -f content="$(printf '%s' "$1" | base64 -w0)")
[ -n "$SHA" ] && ARGS+=(-f sha="$SHA")
OUT=$(gh api "${ARGS[@]}" 2>&1); RC=$?
if [ $RC -ne 0 ]; then
  echo "::error::put.sh PUT basarisiz (rc=$RC): $(echo "$OUT" | tr '\n' ' ' | head -c 500)"
  exit $RC
fi
echo "url.json guncellendi"
