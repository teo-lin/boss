#!/usr/bin/env sh
# Shared by setup/macos.sh and setup/windows.sh. Sourced, not run.

FLEET_OPEN="# >>> tmux fleet >>>"
FLEET_CLOSE="# <<< tmux fleet <<<"

say()  { printf '  %s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*" >&2; }

# install_fleet_function <fleet.sh> <rc-file>
# Idempotent: strips any previous managed block before appending a new one.
install_fleet_function() {
  _fleet="$1"
  _rc="$2"

  [ -x "$_fleet" ] || chmod +x "$_fleet"
  mkdir -p "$(dirname "$_rc")"
  touch "$_rc"

  # An rc with no trailing newline would get the block glued onto its last line.
  if [ -s "$_rc" ] && [ "$(tail -c1 "$_rc" | wc -l)" -eq 0 ]; then
    printf '\n' >> "$_rc"
  fi

  if grep -qF "$FLEET_OPEN" "$_rc" 2>/dev/null; then
    _o=$(printf '%s' "$FLEET_OPEN"  | sed 's/[][\/.*^$]/\\&/g')
    _c=$(printf '%s' "$FLEET_CLOSE" | sed 's/[][\/.*^$]/\\&/g')
    sed "/$_o/,/$_c/d" "$_rc" > "$_rc.fleet-tmp"
    mv "$_rc.fleet-tmp" "$_rc"
  fi

  case "$_rc" in
    *config.fish)
      cat >> "$_rc" <<EOF
$FLEET_OPEN
function fleet
    "$_fleet" \$argv
end
$FLEET_CLOSE
EOF
      ;;
    *)
      cat >> "$_rc" <<EOF
$FLEET_OPEN
fleet() { "$_fleet" "\$@"; }
$FLEET_CLOSE
EOF
      ;;
  esac

  say "fleet() -> $_fleet   (in $_rc)"
}

# Which rc file the caller's login shell actually reads.
rc_for_shell() {
  case "$(basename "${SHELL:-sh}")" in
    zsh)  printf '%s\n' "$HOME/.zshrc" ;;
    bash) [ "$(uname -s)" = Darwin ] && printf '%s\n' "$HOME/.bash_profile" || printf '%s\n' "$HOME/.bashrc" ;;
    fish) printf '%s\n' "$HOME/.config/fish/config.fish" ;;
    *)    return 1 ;;
  esac
}

# warn_old_node — config.mjs and `node --test` need node 18 or newer.
warn_old_node() {
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 18 ? 1 : 0)' 2>/dev/null ||
    warn "node $(node --version) is older than 18; fleet.sh's config loader needs 18 or newer    ->  upgrade node"
}

# install_node_deps <afox-dir> — npm ci from package-lock.json, which pins each package's version and sha512.
install_node_deps() {
  _dir="$1"
  _ndir="$_dir"
  # node on Windows is a native binary and cannot open a /c/... path.
  if command -v cygpath >/dev/null 2>&1; then _ndir="$(cygpath -w "$_dir")"; fi
  # Skip only if npm's own record of the last install holds every locked package with the locked hash and version.
  if node -e 'const d = process.argv[1], fs = require("fs"), rd = (p) => JSON.parse(fs.readFileSync(d + "/" + p)); const want = rd("package-lock.json").packages, have = rd("node_modules/.package-lock.json").packages; for (const [k, v] of Object.entries(want)) if (k && (have[k]?.integrity !== v.integrity || have[k]?.version !== v.version || rd(k + "/package.json").version !== v.version)) process.exit(1)' "$_ndir" >/dev/null 2>&1; then
    say "already installed at the locked versions and hashes"
    return 0
  fi
  say "npm ci (versions and sha512 hashes from package-lock.json)"
  if (cd "$_dir" && npm ci --ignore-scripts --no-audit --no-fund --no-update-notifier >/dev/null); then
    say "installed"
  else
    warn "npm ci failed — fleet.sh cannot read roles.yml without these packages"
    return 1
  fi
}

# set_env_key <.env> <KEY> <value> — add or replace one key, leaving the rest alone.
set_env_key() {
  _env="$1"; _key="$2"; _val="$3"
  touch "$_env"
  if grep -q "^$_key=" "$_env" 2>/dev/null; then
    grep -v "^$_key=" "$_env" > "$_env.tmp" && mv "$_env.tmp" "$_env"
  fi
  printf '%s="%s"\n' "$_key" "$_val" >> "$_env"
  say "$_key=\"$_val\"   (in $_env)"
}
