#!/bin/bash
SHA=$(gh api "repos/$GITHUB_REPOSITORY/contents/url.json?ref=state" --jq .sha 2>/dev/null)
gh api -X PUT "repos/$GITHUB_REPOSITORY/contents/url.json" -f message=state -f branch=state \
  -f content="$(printf '%s' "$1" | base64 -w0)" ${SHA:+-f sha=$SHA} >/dev/null
