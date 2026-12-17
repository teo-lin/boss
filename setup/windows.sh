#!/usr/bin/env sh
# Windows setup, no WSL and no admin rights.
#
# Run it from Git Bash (or from an MSYS2 shell). It is idempotent: anything
# already present is reported and skipped.
#
#   ./setup.sh                 install everything
#   ./setup.sh --minimal       skip beads and goose (fleet mechanics only)
#
# What it does, and why each step exists, is in the README's Windows section.

set -e

DIR="$(cd "$(dirname "$0")/.." && pwd)"
. "$DIR/setup/common.sh"

MINIMAL=""
[ "$1" = "--minimal" ] && MINIMAL=1

# Pinned releases. Both archives are extracted and then run, so each download is
# checked against the SHA-256 GitHub publishes for the asset before it is used.
# To move to a newer release, update the URL and its hash together.
MSYS2_URL="https://github.com/msys2/msys2-installer/releases/download/2026-11-20/msys2-base-x86_64-20261120.tar.xz"
MSYS2_SHA256="bd267f65e3656706d5e3b27d4f7d6c498e8ee3a54fcc3be200b7079bfc01f74a"
GOOSE_URL="https://github.com/aaif-goose/goose/releases/download/v1.63.0/goose-x86_64-pc-windows-msvc.zip"
GOOSE_SHA256="240be9523efb0ff7464435117fe97d96858ef52731aa6b96e81c50bb61809a3f"
BIN="$HOME/.local/bin"

# Download $1 to $2 and refuse it unless its SHA-256 is $3.
fetch_verified() {
  curl -fsSL -o "$2" "$1" || return 1
  got="$(sha256sum "$2" | cut -d' ' -f1)"
  if [ "$got" != "$3" ]; then
    warn "checksum mismatch for $1"
    warn "  expected $3"
    warn "  got      $got"
    rm -f "$2"
    return 1
  fi
}

# MSYS2's own bash cannot be started from inside Git Bash: both carry a
# msys-2.0.dll and the two collide, which presents as a hang with no output and
# no error. powershell.exe is a native process, so it is a clean parent. This is
# the only reliable way to drive MSYS2 synchronously from here.
# Both values go inside PowerShell single-quoted strings, where ' is written ''.
msys2_run() {
  bash_exe="$(cygpath -w "$MSYS2_ROOT/usr/bin/bash.exe" | sed "s/'/''/g")"
  script="$(printf '%s' "$1" | sed "s/'/''/g")"
  powershell.exe -NoProfile -Command "& '$bash_exe' -lc '$script'"
}

step "Where MSYS2 lives"
for candidate in "${MSYS2_ROOT:-}" "$HOME/msys64" "/c/msys64" "/c/tools/msys64"; do
  [ -n "$candidate" ] && [ -x "$candidate/usr/bin/bash.exe" ] && { MSYS2_ROOT="$candidate"; break; }
done

if [ -n "${MSYS2_ROOT:-}" ]; then
  say "found: $MSYS2_ROOT"
else
  MSYS2_ROOT="$HOME/msys64"
  say "not found — installing to $MSYS2_ROOT"
  say "the base archive is ~53 MB; the .exe installer is not used because it wants admin"
  command -v curl >/dev/null 2>&1 || { warn "curl is required"; exit 1; }
  command -v tar  >/dev/null 2>&1 || { warn "tar is required"; exit 1; }
  command -v sha256sum >/dev/null 2>&1 || { warn "sha256sum is required"; exit 1; }
  tmpdir="$(mktemp -d)"
  fetch_verified "$MSYS2_URL" "$tmpdir/msys2-base.tar.xz" "$MSYS2_SHA256" || { rm -rf "$tmpdir"; exit 1; }
  tar -xJf "$tmpdir/msys2-base.tar.xz" -C "$HOME"
  rm -rf "$tmpdir"
  [ -x "$MSYS2_ROOT/usr/bin/bash.exe" ] || { warn "extract did not produce $MSYS2_ROOT"; exit 1; }
  say "installed"
fi

step "Bootstrapping MSYS2"
# First run generates the pacman keyring. It is slow and it only happens once.
msys2_run 'true' >/dev/null 2>&1 || true
say "ready"

step "tmux and zsh"
if msys2_run 'command -v tmux >/dev/null && command -v zsh >/dev/null' >/dev/null 2>&1; then
  say "already installed: $(msys2_run 'tmux -V' 2>/dev/null | tr -d '\r')"
else
  say "installing via pacman"
  msys2_run 'pacman -Sy --noconfirm --needed tmux zsh' >/dev/null
  say "installed: $(msys2_run 'tmux -V' 2>/dev/null | tr -d '\r')"
fi
# fleet.sh is a zsh script and refuses to launch without zsh/system's flock.
if msys2_run "zsh -fc 'zmodload zsh/system && zsystem supports flock'" >/dev/null 2>&1; then
  say "zsh: zsh/system flock supported"
else
  warn "MSYS2's zsh has no zsh/system module with flock support    ->  in MSYS2: pacman -S zsh"
  exit 1
fi

step "node"
if command -v node >/dev/null 2>&1; then
  say "found: $(node --version)"
else
  warn "node is not on PATH. fleet.sh needs it to read roles.yml."
  warn "install it from nodejs.org, then re-run this script."
  exit 1
fi

step "npm packages (yaml, zod)"
if ! command -v npm >/dev/null 2>&1; then
  warn "npm is not on PATH. It ships with node; fleet.sh needs it once, to install the yaml and zod packages."
  warn "reinstall node from nodejs.org with npm included, then re-run this script."
  exit 1
fi
warn_old_node
install_node_deps "$DIR" || exit 1

if [ -z "$MINIMAL" ]; then
  step "beads (issue tracking)"
  if command -v bd >/dev/null 2>&1; then
    say "found: $(bd --version 2>/dev/null | head -1)"
  else
    say "installing @beads/bd from npm"
    npm install -g @beads/bd >/dev/null 2>&1 && say "installed" || warn "npm install failed — board.mjs will not work until bd is present"
  fi

  step "goose (needed by the local, zero-spend profile)"
  if command -v goose >/dev/null 2>&1; then
    say "found: $(goose --version 2>/dev/null | tr -d ' \r')"
  else
    say "downloading the native Windows build (~80 MB)"
    mkdir -p "$BIN"
    tmpdir="$(mktemp -d)"
    # Git Bash ships no unzip; Windows' own tar.exe (bsdtar) reads zip files.
    unzip_to() {
      if command -v unzip >/dev/null 2>&1; then unzip -o -q "$1" -d "$2"
      else /c/Windows/System32/tar.exe -xf "$(cygpath -w "$1")" -C "$(cygpath -w "$2")"; fi
    }
    if command -v sha256sum >/dev/null 2>&1 \
       && fetch_verified "$GOOSE_URL" "$tmpdir/goose.zip" "$GOOSE_SHA256" \
       && unzip_to "$tmpdir/goose.zip" "$BIN"; then
      # The archive nests the binary one level down.
      [ -f "$BIN/goose-package/goose.exe" ] && mv "$BIN/goose-package/goose.exe" "$BIN/goose.exe" && rmdir "$BIN/goose-package" 2>/dev/null
      say "installed to $BIN"
    else
      warn "download, checksum or unzip failed — the local profile needs goose; install it by hand"
    fi
    rm -rf "$tmpdir"
  fi
fi

step "The fleet command"
mkdir -p "$BIN"
MSYS2_WIN="$(cygpath -w "$MSYS2_ROOT")"
AFOX_POSIX="$(cygpath -u "$DIR" 2>/dev/null || printf '%s' "$DIR")"

# Three files, because the three shells resolve commands differently: cmd and
# PowerShell find fleet.cmd through PATHEXT, and Git Bash only finds an
# extensionless file. Both hand off to the same launcher.
# The directory and the profile come from the command line, so the launcher never
# pastes them into shell source: they reach the commands as quoted variables, and
# reach the new tmux session as environment variables (-e). Only the repo path is
# written into the file, single-quoted with any ' escaped.
AFOX_QUOTED="'$(printf '%s' "$AFOX_POSIX" | sed "s/'/'\\\\''/g")'"
{
  printf '#!/usr/bin/env bash\n'
  printf '# Generated by setup/windows.sh. Regenerate by re-running it.\n'
  printf '#   $1  directory the fleet should work on, Windows or POSIX form\n'
  printf '#   $2  roles profile; empty means whatever .env says\n'
  printf 'AFOX=%s\n' "$AFOX_QUOTED"
  cat <<'EOF'
SESSION=afox
ROLES="${2:-}"

DIR="${1:-$PWD}"
# A Windows-form path is something tmux cannot chdir to: it falls back to $HOME
# with no error and every pane opens in the wrong tree.
case "$DIR" in [A-Za-z]:*) DIR="$(cygpath -u "$DIR")" ;; esac
[ -d "$DIR" ] || DIR="$HOME"

if tmux has-session -t "$SESSION" 2>/dev/null; then
  # Run it here rather than send-keys into window 0. If that window is busy, the
  # keystrokes sit in its input buffer and only run when something next reads a
  # line — which looks like nothing happened until you press a key.
  S="$(tmux display-message -p -t "$SESSION" '#{session_id}')"
  (
    cd "$DIR" || exit 1
    [ -n "$ROLES" ] && export FLEET_ROLES="$ROLES"
    "$AFOX/bin/fleet.sh" "$S"
  )
  tmux select-window -t "$SESSION:fleet" 2>/dev/null || true
  exec tmux attach -t "$SESSION"
fi

# Build the fleet from inside window 0, after the client has attached. Doing it
# while the client is still attaching loses a race: tmux puts the fresh client on
# window 0 and leaves the finished fleet window unwatched, which reads as "an
# empty window opened and nothing happened".
# CHERE_INVOKING keeps the trailing login shell in the repo; MSYS2's /etc/profile
# cd's to $HOME without it. RUN is a fixed string: the values it uses arrive as
# environment variables, so the shell inside tmux expands them, never parses them.
# FLEET_ROLES is set for this one fleet.sh run only, so a later `fleet` typed in
# window 0 still follows .env.
RUN='echo "starting the fleet — five panes, about half a minute..."'
RUN="$RUN"'; cd "$AFOX_RUN_DIR" && if [ -n "$AFOX_RUN_ROLES" ]; then FLEET_ROLES="$AFOX_RUN_ROLES" "$AFOX_HOME/bin/fleet.sh"; else "$AFOX_HOME/bin/fleet.sh"; fi'
RUN="$RUN"'; tmux select-window -t "$AFOX_SESSION:fleet" 2>/dev/null'
RUN="$RUN"'; CHERE_INVOKING=1 exec bash -l'
exec tmux new-session -s "$SESSION" -c "$DIR" \
  -e "AFOX_HOME=$AFOX" -e "AFOX_RUN_DIR=$DIR" -e "AFOX_RUN_ROLES=$ROLES" -e "AFOX_SESSION=$SESSION" \
  "$RUN"
EOF
} > "$BIN/fleet-launch.sh"

cat > "$BIN/fleet.cmd" <<EOF
@echo off
rem Generated by setup/windows.sh. Start an afox fleet from cmd or PowerShell.
rem   fleet              the profile .env selects
rem   fleet roles.yml    a specific profile
setlocal
set "MSYS2_PATH_TYPE=inherit"
set "MSYSTEM=MSYS"
start "afox" "$MSYS2_WIN\\usr\\bin\\mintty.exe" -t "afox fleet" -s 200,50 /usr/bin/bash -l "$(cygpath -u "$BIN")/fleet-launch.sh" "%CD%" "%~1"
EOF

cat > "$BIN/fleet" <<'EOF'
#!/bin/sh
# Generated by setup/windows.sh. Git Bash shim.
# Goes through cmd.exe so MSYS2's bash never starts inside Git Bash's own
# process tree. /c not //c: the // form is for when path conversion is on.
MSYS_NO_PATHCONV=1 exec cmd.exe /c fleet.cmd "$@"
EOF

chmod +x "$BIN/fleet" "$BIN/fleet-launch.sh"
say "fleet, fleet.cmd, fleet-launch.sh -> $BIN"

case ":$PATH:" in
  *":$BIN:"*) : ;;
  *) warn "$BIN is not on PATH — add it, or the fleet command will not resolve" ;;
esac

step "Shell function inside MSYS2"
install_fleet_function "$DIR/bin/fleet.sh" "$MSYS2_ROOT/home/$(msys2_run 'printf %s "$USER"' 2>/dev/null | tr -d '\r')/.bashrc"

step "Default profile"
if [ -f "$DIR/.env" ] && grep -q '^FLEET_ROLES=' "$DIR/.env"; then
  say "already set: $(grep '^FLEET_ROLES=' "$DIR/.env")"
else
  set_env_key "$DIR/.env" FLEET_ROLES roles.local.yml
  say "the local profile costs nothing; \`fleet roles.yml\` runs the hosted one"
fi

step "Two things this script cannot do for you"
say "Developer Mode (Settings > System > For developers) plus MSYS=winsymlinks:nativestrict"
say "  — without both, ln -s silently makes a COPY and ~/.tmux.conf stops tracking the repo"
say "ollama must be running with a model pulled:  ollama pull qwen3:8b"

printf '\nDone. From any shell, in the repo you want the fleet to work on:\n\n  fleet\n\n'
