#!/bin/sh
# The integration tests and the real-debugger trial in an Ubuntu container, see CONTRIBUTING.md:
#   test/real-debugger/docker.sh <fracht-VERSION-ARCH-unknown-linux-musl.tar.gz> [codelldb,cpptools,lldb-dap]
set -eu

if [ $# -lt 1 ] || [ ! -f "$1" ]; then
  echo "usage: $0 <fracht release archive for Linux> [debuggers]" >&2
  exit 2
fi
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
debuggers=${2:-codelldb,cpptools,lldb-dap}
ubuntu=${FRACHT_TEST_UBUNTU:-24.04}
repository=$(cd "$(dirname "$0")/../.." && pwd)
image=fracht-vsc-real-debuggers:$ubuntu

# lldb-dap turns off address space randomization for the program, and Docker's default seccomp
# profile refuses that personality() call. gdb and CodeLLDB go on without it.
security=
case ",$debuggers," in *,lldb-dap,*) security="--security-opt seccomp=unconfined" ;; esac

docker build --build-arg "UBUNTU=$ubuntu" --tag "$image" "$repository/test/real-debugger"
# shellcheck disable=SC2086
# --init: a PID 1 that reaps the processes the tests stop.
docker run --rm --init --name "fracht-vsc-real-debuggers-$$" $security \
  --volume "$repository:/src:ro" \
  --volume "$archive:/fracht.tar.gz:ro" \
  --env FRACHT_TEST_REAL_DEBUGGERS="$debuggers" \
  "$image" sh /src/test/real-debugger/in-container.sh
