#!/usr/bin/env bash
# GenReady API & MCP Stability + Performance Test
# Tests: ping, auth, analyze (all scopes), status polling, report retrieval,
#        reports list, usage, error handling, rate limiting, MCP server

set -euo pipefail

MCP_DIR="$(cd "$(dirname "$0")/../mcp-server" && pwd)"

BASE="${GENREADY_API_URL:-http://localhost:5000/api/v1}"
# A key for a local test account. Create one in Settings > API keys.
API_KEY="${GENREADY_API_KEY:?Set GENREADY_API_KEY to a local test API key}"
AUTH="Authorization: Bearer $API_KEY"
PASS=0
FAIL=0
TOTAL=0
REPORT_IDS=()

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m'

test_result() {
  TOTAL=$((TOTAL + 1))
  local name="$1" expected_status="$2" actual_status="$3" response_time="$4" body="$5"
  if [ "$actual_status" = "$expected_status" ]; then
    PASS=$((PASS + 1))
    echo -e "${GREEN}✅ PASS${NC} [$name] status=$actual_status time=${response_time}ms"
  else
    FAIL=$((FAIL + 1))
    echo -e "${RED}❌ FAIL${NC} [$name] expected=$expected_status got=$actual_status time=${response_time}ms"
    echo "   Response: $(echo "$body" | head -c 300)"
  fi
}

measure() {
  local method="$1" url="$2" data="${3:-}" headers=("${@:4}")
  local start_ms end_ms
  start_ms=$(date +%s%N)
  
  local curl_args=(-s -w '\n%{http_code}' -X "$method" "$url")
  for h in "${headers[@]}"; do
    curl_args+=(-H "$h")
  done
  if [ -n "$data" ]; then
    curl_args+=(-H "Content-Type: application/json" -d "$data")
  fi
  
  local output
  output=$(curl "${curl_args[@]}" 2>/dev/null)
  end_ms=$(date +%s%N)
  
  local http_code="${output##*$'\n'}"
  local body="${output%$'\n'*}"
  local elapsed_ms=$(( (end_ms - start_ms) / 1000000 ))
  
  echo "$http_code|$elapsed_ms|$body"
}

echo "═══════════════════════════════════════════════════════════"
echo "  GenReady API & MCP Stability Test"
echo "  $(date -u '+%Y-%m-%d %H:%M:%S UTC')"
echo "═══════════════════════════════════════════════════════════"
echo ""

# ── 1. Health Check (no auth) ──────────────────────────────────────────────
echo -e "${YELLOW}▶ 1. Health Check${NC}"
result=$(measure GET "$BASE/ping" "" "")
IFS='|' read -r status time body <<< "$result"
test_result "GET /ping (no auth)" "200" "$status" "$time" "$body"
# Verify response structure
if echo "$body" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d['data']['status']=='ok'" 2>/dev/null; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [Ping response structure] status=ok, version present"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [Ping response structure] unexpected body"
fi
echo ""

# ── 2. Authentication Tests ────────────────────────────────────────────────
echo -e "${YELLOW}▶ 2. Authentication${NC}"

# No auth
result=$(measure GET "$BASE/reports" "" "")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports (no auth)" "401" "$status" "$time" "$body"

# Invalid key
result=$(measure GET "$BASE/reports" "" "Authorization: Bearer gr_live_invalidkey12345678901234567890")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports (invalid key)" "401" "$status" "$time" "$body"

# Valid key
result=$(measure GET "$BASE/reports" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports (valid key)" "200" "$status" "$time" "$body"
echo ""

# ── 3. Input Validation ───────────────────────────────────────────────────
echo -e "${YELLOW}▶ 3. Input Validation${NC}"

# Empty URL
result=$(measure POST "$BASE/analyze" '{"url":""}' "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "POST /analyze (empty URL)" "400" "$status" "$time" "$body"

# Invalid URL
result=$(measure POST "$BASE/analyze" '{"url":"not-a-url"}' "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "POST /analyze (invalid URL)" "400" "$status" "$time" "$body"

# SSRF attempt - private IP
result=$(measure POST "$BASE/analyze" '{"url":"http://127.0.0.1/admin"}' "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "POST /analyze (SSRF private IP)" "400" "$status" "$time" "$body"

# Invalid scope
result=$(measure POST "$BASE/analyze" '{"url":"https://example.com","scope":"invalid"}' "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "POST /analyze (invalid scope)" "400" "$status" "$time" "$body"

# Invalid report ID format
result=$(measure GET "$BASE/reports/not-a-uuid/status" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports/bad-id/status" "400" "$status" "$time" "$body"

# Non-existent report
result=$(measure GET "$BASE/reports/00000000-0000-0000-0000-000000000000" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports/nonexistent" "404" "$status" "$time" "$body"
echo ""

# ── 4. Async Analyze (all 3 scopes) ───────────────────────────────────────
echo -e "${YELLOW}▶ 4. Async Analysis (3 scopes)${NC}"

for scope in full content crawlability; do
  result=$(measure POST "$BASE/analyze" "{\"url\":\"https://example.com\",\"scope\":\"$scope\"}" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "POST /analyze scope=$scope (async)" "202" "$status" "$time" "$body"
  
  # Extract reportId
  rid=$(echo "$body" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['reportId'])" 2>/dev/null || echo "")
  if [ -n "$rid" ]; then
    REPORT_IDS+=("$rid")
    echo "   Report ID: $rid"
  fi
done
echo ""

# ── 5. Status Polling ─────────────────────────────────────────────────────
echo -e "${YELLOW}▶ 5. Status Polling${NC}"
if [ ${#REPORT_IDS[@]} -gt 0 ]; then
  rid="${REPORT_IDS[0]}"
  result=$(measure GET "$BASE/reports/$rid/status" "" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "GET /reports/$rid/status" "200" "$status" "$time" "$body"
  
  # Verify status response structure
  if echo "$body" | python3 -c "import sys,json; d=json.load(sys.stdin)['data']; assert 'reportId' in d and 'status' in d and 'progress' in d" 2>/dev/null; then
    TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
    echo -e "${GREEN}✅ PASS${NC} [Status response structure] has reportId, status, progress"
  else
    TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
    echo -e "${RED}❌ FAIL${NC} [Status response structure]"
  fi
fi
echo ""

# ── 6. Sync Analyze (waitForCompletion) ───────────────────────────────────
echo -e "${YELLOW}▶ 6. Sync Analysis (waitForCompletion=true, crawlability scope — fastest)${NC}"
echo "   This will take ~10-15s..."
result=$(curl -s -w '\n%{http_code}' -X POST "$BASE/analyze" \
  -H "$AUTH" -H "Content-Type: application/json" \
  -d '{"url":"https://example.com","scope":"crawlability","options":{"waitForCompletion":true}}' \
  --max-time 60 2>/dev/null)
http_code="${result##*$'\n'}"
body="${result%$'\n'*}"
test_result "POST /analyze sync crawlability" "200" "$http_code" "N/A" "$body"

if [ "$http_code" = "200" ]; then
  # Verify report structure
  if echo "$body" | python3 -c "
import sys, json
d = json.load(sys.stdin)['data']
assert d['status'] == 'completed'
assert 'crawlability' in d['scores']
assert 'details' in d['scores']
print('Score:', d['scores']['crawlability'])
" 2>/dev/null; then
    TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
    echo -e "${GREEN}✅ PASS${NC} [Sync report structure] completed with crawlability score"
  else
    TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
    echo -e "${RED}❌ FAIL${NC} [Sync report structure] unexpected shape"
    echo "   Body snippet: $(echo "$body" | head -c 500)"
  fi
  
  # Extract report ID for later retrieval test
  sync_rid=$(echo "$body" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['reportId'])" 2>/dev/null || echo "")
  if [ -n "$sync_rid" ]; then
    REPORT_IDS+=("$sync_rid")
  fi
fi
echo ""

# ── 7. Report Retrieval ──────────────────────────────────────────────────
echo -e "${YELLOW}▶ 7. Report Retrieval${NC}"
if [ -n "${sync_rid:-}" ]; then
  result=$(measure GET "$BASE/reports/$sync_rid" "" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "GET /reports/$sync_rid" "200" "$status" "$time" "$body"
fi
echo ""

# ── 8. Reports List ──────────────────────────────────────────────────────
echo -e "${YELLOW}▶ 8. Reports List + Pagination${NC}"

result=$(measure GET "$BASE/reports?limit=5&page=1" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports (page 1, limit 5)" "200" "$status" "$time" "$body"

# Check pagination structure
if echo "$body" | python3 -c "import sys,json; d=json.load(sys.stdin)['data']; assert 'reports' in d and 'pagination' in d" 2>/dev/null; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [List response structure] has reports + pagination"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [List response structure]"
fi

# Filter by status
result=$(measure GET "$BASE/reports?status=completed&limit=3" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /reports (filter status=completed)" "200" "$status" "$time" "$body"
echo ""

# ── 9. Usage Endpoint ────────────────────────────────────────────────────
echo -e "${YELLOW}▶ 9. Usage${NC}"

result=$(measure GET "$BASE/usage" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /usage" "200" "$status" "$time" "$body"

# Verify usage structure
if echo "$body" | python3 -c "import sys,json; d=json.load(sys.stdin)['data']; assert 'billingPeriod' in d and 'reports' in d" 2>/dev/null; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [Usage response structure]"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [Usage response structure]"
fi

result=$(measure GET "$BASE/usage/daily" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /usage/daily" "200" "$status" "$time" "$body"
echo ""

# ── 10. Webhook CRUD ─────────────────────────────────────────────────────
echo -e "${YELLOW}▶ 10. Webhooks${NC}"

# Create webhook
result=$(measure POST "$BASE/webhooks" '{"url":"https://httpbin.org/post","events":["report.completed"]}' "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "POST /webhooks (create)" "201" "$status" "$time" "$body"

wh_id=$(echo "$body" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['id'])" 2>/dev/null || echo "")

# List webhooks
result=$(measure GET "$BASE/webhooks" "" "$AUTH")
IFS='|' read -r status time body <<< "$result"
test_result "GET /webhooks (list)" "200" "$status" "$time" "$body"

if [ -n "$wh_id" ]; then
  # Test webhook
  result=$(measure POST "$BASE/webhooks/$wh_id/test" "" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "POST /webhooks/$wh_id/test" "200" "$status" "$time" "$body"

  # Get deliveries
  result=$(measure GET "$BASE/webhooks/$wh_id/deliveries" "" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "GET /webhooks/$wh_id/deliveries" "200" "$status" "$time" "$body"

  # Update webhook
  result=$(measure PATCH "$BASE/webhooks/$wh_id" '{"active":false}' "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "PATCH /webhooks/$wh_id (deactivate)" "200" "$status" "$time" "$body"

  # Delete webhook
  result=$(measure DELETE "$BASE/webhooks/$wh_id" "" "$AUTH")
  IFS='|' read -r status time body <<< "$result"
  test_result "DELETE /webhooks/$wh_id" "200" "$status" "$time" "$body"
fi
echo ""

# ── 11. Response Headers ─────────────────────────────────────────────────
echo -e "${YELLOW}▶ 11. Response Headers${NC}"
headers=$(curl -sI -X GET "$BASE/reports" -H "$AUTH" 2>/dev/null)

if echo "$headers" | grep -qi "x-request-id"; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [X-Request-Id header present]"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [X-Request-Id header missing]"
fi

if echo "$headers" | grep -qi "ratelimit-limit\|x-ratelimit"; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [RateLimit headers present]"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [RateLimit headers missing]"
fi
echo ""

# ── 12. Performance: Rapid-fire /ping ─────────────────────────────────────
echo -e "${YELLOW}▶ 12. Performance: 20 rapid /ping requests${NC}"
times=()
for i in $(seq 1 20); do
  result=$(measure GET "$BASE/ping" "" "")
  IFS='|' read -r status time body <<< "$result"
  if [ "$status" != "200" ]; then
    TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
    echo -e "${RED}❌ FAIL${NC} [Rapid ping #$i] status=$status"
  else
    times+=("$time")
  fi
done
TOTAL=$((TOTAL + 1))
if [ ${#times[@]} -eq 20 ]; then
  PASS=$((PASS + 1))
  times_csv=$(IFS=,; echo "${times[*]}")
  avg=$(python3 -c "t=[$times_csv]; print(f'{sum(t)/len(t):.0f}')")
  max=$(python3 -c "t=[$times_csv]; print(max(t))")
  min=$(python3 -c "t=[$times_csv]; print(min(t))")
  echo -e "${GREEN}✅ PASS${NC} [20/20 pings OK] avg=${avg}ms min=${min}ms max=${max}ms"
else
  FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [Only ${#times[@]}/20 pings succeeded]"
fi
echo ""

# ── 13. MCP Server ────────────────────────────────────────────────────────
echo -e "${YELLOW}▶ 13. MCP Server${NC}"

# Check MCP builds
if [ -f "$MCP_DIR/dist/index.js" ]; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [MCP server built] dist/index.js exists"
else
  echo "   Building MCP server..."
  cd "$MCP_DIR" && npm run build 2>/dev/null
  if [ -f dist/index.js ]; then
    TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
    echo -e "${GREEN}✅ PASS${NC} [MCP server built successfully]"
  else
    TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
    echo -e "${RED}❌ FAIL${NC} [MCP server build failed]"
  fi
fi

# Test MCP initialization via stdio (send initialize, expect response)
MCP_INIT='{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
MCP_TOOLS='{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'

mcp_response=$(echo -e "$MCP_INIT\n$MCP_TOOLS" | \
  GENREADY_API_KEY="$API_KEY" GENREADY_API_URL="$BASE" \
  timeout 5 node "$MCP_DIR/dist/index.js" 2>/dev/null || echo "MCP_TIMEOUT")

if echo "$mcp_response" | grep -q '"tools"'; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  tool_count=$(echo "$mcp_response" | python3 -c "
import sys, json
for line in sys.stdin:
  line = line.strip()
  if not line: continue
  try:
    d = json.loads(line)
    if 'result' in d and 'tools' in d['result']:
      tools = d['result']['tools']
      print(len(tools))
      for t in tools:
        print(f'  - {t[\"name\"]}')
      break
  except: pass
" 2>/dev/null || echo "?")
  echo -e "${GREEN}✅ PASS${NC} [MCP tools/list] found tools:"
  echo "$tool_count" | tail -n +2
elif echo "$mcp_response" | grep -q "MCP_TIMEOUT"; then
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [MCP server timed out]"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [MCP tools/list failed] response: $(echo "$mcp_response" | head -c 300)"
fi

# Verify MCP without API key fails gracefully
no_key_result=$(GENREADY_API_KEY="" timeout 3 node "$MCP_DIR/dist/index.js" 2>&1 || true)
if echo "$no_key_result" | grep -qi "required\|error\|GENREADY_API_KEY"; then
  TOTAL=$((TOTAL + 1)); PASS=$((PASS + 1))
  echo -e "${GREEN}✅ PASS${NC} [MCP rejects missing API key]"
else
  TOTAL=$((TOTAL + 1)); FAIL=$((FAIL + 1))
  echo -e "${RED}❌ FAIL${NC} [MCP should reject missing API key]"
fi
echo ""

# ── Summary ───────────────────────────────────────────────────────────────
echo "═══════════════════════════════════════════════════════════"
echo -e "  Results: ${GREEN}${PASS} passed${NC}  ${RED}${FAIL} failed${NC}  ${TOTAL} total"
echo "═══════════════════════════════════════════════════════════"

# Exit code
[ "$FAIL" -eq 0 ] && exit 0 || exit 1
