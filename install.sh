#!/usr/bin/env bash
# Open Figma Bridge installer.
#
#   curl -fsSL https://raw.githubusercontent.com/nexckycort/open-figma-bridge/main/install.sh | bash
#
# Downloads the open-figma-bridge binary for this machine from GitHub Releases,
# verifies it against the release's checksums.txt, installs it as ~/.local/bin/ofb
# and runs `ofb install`, which writes the Figma plugin files,
# creates the pairing token and registers the MCP server in Claude Code and
# Codex when they are installed. No root, no sudo, no runtime dependencies.
#
# Environment:
#   OFB_VERSION=v0.4.0     install this release instead of the latest
#   OFB_INSTALL_DIR=DIR    binary directory (default ~/.local/bin)
#   OFB_NO_SETUP=1         only install the binary; skip `ofb install`
#   OFB_NO_CLIENTS=1       do not register the MCP server in Claude Code / Codex
#
# Everything lives inside main(), called on the last line, so a partially
# downloaded script never runs.
set -Eeuo pipefail

REPO=nexckycort/open-figma-bridge
NAME=open-figma-bridge
CMD=ofb

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() {
  printf '\033[31merror:\033[0m %s\n' "$*" >&2
  exit 1
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

main() {
  for dependency in curl install mktemp uname; do
    command -v "$dependency" >/dev/null 2>&1 || die "required command not found: $dependency"
  done
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || die "required command not found: sha256sum or shasum"

  local os arch
  case $(uname -s) in
    Linux) os=linux ;;
    Darwin) os=macos ;;
    *) die "unsupported OS: $(uname -s) (download the Windows binary from https://github.com/$REPO/releases)" ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) die "unsupported architecture: $(uname -m) (releases exist for x86_64 and arm64)" ;;
  esac

  local tag=${OFB_VERSION:-}
  if [[ -z $tag ]]; then
    # The /releases/latest page redirects to /releases/tag/<tag>; this avoids
    # the rate-limited REST API.
    local url
    url=$(curl -fsSLI --retry 3 -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") ||
      die "cannot reach GitHub"
    tag=${url##*/}
  fi
  [[ $tag == v* ]] || tag=v$tag
  [[ $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "no release found (got '$tag')"
  local asset=$NAME-$os-$arch
  local base=https://github.com/$REPO/releases/download/$tag

  # Global on purpose: the EXIT trap runs after main's locals are gone.
  OFB_TMP=$(mktemp -d)
  trap 'rm -rf -- "$OFB_TMP"' EXIT
  local tmp=$OFB_TMP

  say "Downloading $NAME $tag ($os/$arch)..."
  curl -fsSL --retry 3 -o "$tmp/$asset" "$base/$asset" || die "download failed: $base/$asset"
  curl -fsSL --retry 3 -o "$tmp/checksums.txt" "$base/checksums.txt" || die "download failed: $base/checksums.txt"

  say "Verifying checksum..."
  local expected actual
  expected=$(awk -v f="$asset" '$2 == f { print $1 }' "$tmp/checksums.txt")
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || die "checksums.txt has no entry for $asset"
  actual=$(sha256 "$tmp/$asset")
  [[ $expected == "$actual" ]] || die "checksum mismatch for $asset"

  local dir=${OFB_INSTALL_DIR:-$HOME/.local/bin}
  mkdir -p "$dir"
  local bin=$dir/$CMD
  install -m 0755 "$tmp/$asset" "$bin"
  if [[ $os == macos ]]; then
    # Downloaded with curl, so no quarantine attribute; ad-hoc sign in case the
    # cross-compiled binary is rejected on Apple Silicon.
    codesign --force --sign - "$bin" >/dev/null 2>&1 || true
  fi
  # Releases up to v0.4.0 installed the binary under its long name: keep that
  # path working for MCP clients registered with it.
  if [[ -f $dir/$NAME && ! -L $dir/$NAME ]]; then
    ln -sf "$CMD" "$dir/$NAME"
  fi
  say "Installed $bin ($("$bin" version 2>/dev/null | head -n1))"

  if [[ -z ${OFB_NO_SETUP:-} ]]; then
    local args=(install)
    [[ -n ${OFB_NO_CLIENTS:-} ]] && args+=(--no-clients)
    say "Running $CMD ${args[*]}..."
    # stdin is the piped script under `curl | bash`: never let the binary read it.
    "$bin" "${args[@]}" </dev/null
  fi

  # shellcheck disable=SC2016 # $PATH must stay literal in the suggested line
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) printf '\n%s is not in your PATH. Add it, e.g.:\n  echo '\''export PATH="%s:$PATH"'\'' >> ~/.bashrc\n' "$dir" "$dir" ;;
  esac
}

main "$@"
