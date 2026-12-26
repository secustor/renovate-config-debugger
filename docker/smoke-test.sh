#!/usr/bin/env bash
# Starts both images the way a restricted Kubernetes cluster would and checks
# what they serve. Usage: docker/smoke-test.sh <app-image> <oauth-proxy-image>
set -euo pipefail

app=$1
proxy=$2
restricted=(--cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp
    --sysctl net.ipv4.ip_unprivileged_port_start=1024)
container=""

cleanup() {
    if [ -n "$container" ]; then docker rm -f "$container" >/dev/null; fi
    container=""
}
trap cleanup EXIT

fail() {
    echo "FAIL: $1" >&2
    if [ -n "$container" ]; then docker logs "$container" >&2; fi
    exit 1
}

# start <container-port> <docker run args…>: sets `container` and `url`.
start() {
    local port=$1
    shift
    cleanup
    container=$(docker run -d -p "127.0.0.1::$port" "${restricted[@]}" "$@")
    url="http://$(docker port "$container" "$port/tcp" | head -n 1)" || fail "container exited"
    for _ in $(seq 20); do
        # Any HTTP status counts: the proxy refuses a request without an Origin.
        if curl -s -m 2 -o /dev/null "$url/"; then return; fi
        sleep 0.5
    done
    fail "nothing answers on port $port"
}

for image in "$app" "$proxy"; do
    user=$(docker image inspect "$image" --format '{{.Config.User}}')
    [[ $user =~ ^[1-9][0-9]*$ ]] || fail "$image: USER '$user' is not a numeric non-root id"
done

start 8080 "$app"
grep -q '<script' <<<"$(curl -fsS "$url/")" || fail "index.html is not served"
grep -q 'Deployment-time config' <<<"$(curl -fsS "$url/rcd-config.js")" || fail "stub is not served"
echo "ok: app, unconfigured"

for user in 101 1000680000:0; do
    start 8080 --user "$user" -e RCD_GITHUB_CLIENT_ID=smoke-id \
        -e RCD_OAUTH_WORKER_URL=http://localhost:8788 "$app"
    response=$(curl -fsSi "$url/rcd-config.js")
    grep -q 'clientId: "smoke-id"' <<<"$response" || fail "sign-in config is not served"
    grep -qi '^cache-control: no-cache' <<<"$response" || fail "rcd-config.js is cacheable"
    echo "ok: app with sign-in, user $user"
done

start 8788 "$proxy"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/")
[ "$status" = 403 ] || fail "proxy answered $status without an Origin, expected 403"
echo "ok: oauth-proxy"
