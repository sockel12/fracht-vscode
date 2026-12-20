#!/bin/sh
# Runs in the container of docker.sh: the integration tests with the fake fracht, then with the real
# one and the real debuggers.
set -eu

# A copy, not the mount: node_modules must be Linux's, and Docker Desktop's file sharing reports
# every file as executable, so C/C++ never makes its programs executable.
mkdir -p "$HOME/work" "$HOME/fracht" "$HOME/bin"
tar -C /src --exclude=./.git --exclude=./node_modules --exclude=./out --exclude=./dist --exclude=./.vscode-test -cf - . |
  tar -C "$HOME/work" -xf -
tar -xzf /fracht.tar.gz -C "$HOME/fracht" --strip-components=1
# LLVM's extension looks for lldb-dap in PATH; Ubuntu installs it as lldb-dap-<version> only.
ln -sf "$(ls /usr/bin/lldb-dap-* | sort -V | tail -n 1)" "$HOME/bin/lldb-dap"
export PATH="$HOME/bin:$PATH"

cd "$HOME/work"
npm ci --no-audit --no-fund
node test/real-debugger/install-debuggers.mjs "$FRACHT_TEST_REAL_DEBUGGERS"
"$HOME/fracht/fracht" --version
gdb --version | head -n 1
lldb --version | head -n 1

export FRACHT_TEST_RESULTS="$HOME/results.md"
printf '| Debugger | Scenario | Result | Seen |\n|---|---|---|---|\n' >"$FRACHT_TEST_RESULTS"

status=0
xvfb-run --auto-servernum npm run test:integration || status=1
FRACHT_TEST_FRACHT="$HOME/fracht/fracht" xvfb-run --auto-servernum npm run test:integration || status=1

. /etc/os-release
echo "## Real-debugger results (Ubuntu $VERSION_ID, $(uname -m))"
cat "$FRACHT_TEST_RESULTS"
exit "$status"
