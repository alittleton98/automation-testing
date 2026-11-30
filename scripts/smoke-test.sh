#!/usr/bin/env bash
# Walks a running copy through the web address alone: sign-in, a case, a letter, its delivery.
#   bash scripts/smoke-test.sh [web address] [password]
set -euo pipefail
WEB="${1:-http://localhost:3000}"
PASSWORD="${2:-${APP_PASSWORD:-keeper}}"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT

ask() { # method path [body]
  curl -sS -f -b "$JAR" -c "$JAR" -X "$1" "$WEB/api$2" -H 'content-type: application/json' ${3:+--data "$3"}
}
field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=process.argv[1].split(".").reduce((o,k)=>o?.[k],JSON.parse(s));if(v==null)process.exit(1);console.log(v)})' "$1"; }
if ! command -v node >/dev/null; then # a server that runs only Docker has no node
  field() { sed -n "s/.*\"${1##*.}\":\"\([^\"]*\)\".*/\1/p" | head -1 | grep .; }
fi
is() { [ "$2" = "$3" ] || { echo "FAIL $1: wanted $2, got $3" >&2; exit 1; }; echo "ok   $1"; }

is 'a wrong password is refused' 401 "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/api/auth/login" --data '{"email":"a@sim.test","password":"wrong-one"}')"
is 'signed out sees nothing' 401 "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/api/member/home")"
is 'jobs cannot be reached' 404 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$WEB/api/internal/reminders/tick")"
ask POST /auth/login "{\"email\":\"smoke-$(date +%s)-$$@sim.test\",\"password\":\"$PASSWORD\"}" >/dev/null
ask POST /member/terms/accept >/dev/null
is 'the home page' 200 "$(curl -s -o /dev/null -w '%{http_code}' "$WEB/")"
CASE="$(ask POST /member/case '{"matter":"grievance","jurisdiction":"IL"}' | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)"
[ -n "$CASE" ] && echo "ok   a case"
ask PUT /member/address '{"line1":"1 A St","city":"Chicago","state":"IL","postal_code":"60601"}' >/dev/null
L='"channel":"certified","text":"Dear Boss","to":"Boss","kind":"letter"'
APPROVAL="$(ask POST "/member/case/$CASE/mail/preview" "{$L}" | field approval)"
PIECE="$(ask POST "/member/case/$CASE/mail" "{$L,\"approval\":\"$APPROVAL\",\"request_id\":\"r1\"}" | grep -o '"provider_id":"[^"]*"' | cut -d'"' -f4)"
is 'a letter delivered' delivered "$(ask POST /sim/mail "{\"provider_id\":\"$PIECE\",\"status\":\"delivered\"}" | field status)"
ask POST /auth/logout >/dev/null
is 'signed out' 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$WEB/api/profile")"
echo 'Smoke test passed.'
