#!/bin/bash
# state dalındaki url.json'u günceller. İçerik CHAT_KEY ile AES-GCM şifreli yazılır, depoda düz adres görünmez.
API="repos/$GITHUB_REPOSITORY/contents/url.json"
ENC=$(node -e '
const c=require("crypto");
const k=c.createHash("sha256").update(process.env.CHAT_KEY+":state").digest();
const iv=c.randomBytes(12);
const ci=c.createCipheriv("aes-256-gcm",k,iv);
const e=Buffer.concat([ci.update(process.argv[1],"utf8"),ci.final()]);
process.stdout.write(Buffer.concat([iv,e,ci.getAuthTag()]).toString("base64"));
' "$1") || { echo "::error::sifreleme basarisiz (CHAT_KEY tanimli mi?)"; exit 1; }
OUT=$(gh api "$API?ref=state" --jq .sha 2>&1); RC=$?
if [ $RC -eq 0 ]; then SHA="$OUT"; else SHA=""; echo "::notice::sha okunamadi (rc=$RC): $(echo "$OUT" | tr '\n' ' ' | head -c 300)"; fi
ARGS=(-X PUT "$API" -f message=state -f branch=state -f content="$(printf '%s' "$ENC" | base64 -w0)")
[ -n "$SHA" ] && ARGS+=(-f sha="$SHA")
OUT=$(gh api "${ARGS[@]}" 2>&1); RC=$?
if [ $RC -ne 0 ]; then
  echo "::error::put.sh PUT basarisiz (rc=$RC): $(echo "$OUT" | tr '\n' ' ' | head -c 500)"
  exit $RC
fi
echo "url.json guncellendi"
