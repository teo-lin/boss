#!/usr/bin/env zsh
# Spawn one agent pane per role in roles.yml, tiled in a "fleet" window.
# Each role names a provider from providers.yml, which owns the CLI invocation.
# Usage: fleet [session-id] [repo-path]
#        fleet --release [session-id]   release every held pane in that fleet
#        fleet --cost [session-id]      print tokens and spend per pane
# FLEET_DRY_RUN=1 prints the composed per-pane command and spawns nothing —
# the only way to check a provider's flags without paying for N agent sessions.
# FLEET_HOLD=user|all|off picks which panes start held (default user).
# FLEET_ROLES=<file> picks a roles profile (default config/roles.yml).
# FLEET_BUDGET_USD caps spend per pane: warn at 80%, stop the pane's agent at 100%.

set -e

# The repo root: this script lives in bin/.
DIR="${0:A:h:h}"
WIN=fleet
HOLD_SH="$DIR/src/fleet/hold.sh"
COST_MJS="$DIR/src/cost/cost.mjs"
# The manifest, the monitor's pidfile and its log live in a directory only this
# user owns. Under fixed names in a shared /tmp, another user could create them
# first, or as symlinks, and steer what gets overwritten or which pid is killed.
# chmod is best effort: MSYS2 mounts can refuse it, and are per-user anyway.
STATE_DIR="${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}/afox-$(id -u)"
mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR" 2>/dev/null || true
[[ -O $STATE_DIR && ! -L $STATE_DIR ]] || { echo "$STATE_DIR is not a directory you own; refusing to use it" >&2; exit 1 }
manifest_for() { print -r -- "$STATE_DIR/fleet-${1//[^A-Za-z0-9]/_}.json" }
# Marker, not name ("session:fleet" prefix-matches "fleet-notes"); clause 2 adopts pre-marker fleets with any labelled pane.
OWNED_AWK='($2=="1" || ($3!="" && $4=="fleet" && NF==4)) && !seen[$1]++ {print $1}'
owned_windows() { tmux list-panes -s -t "$1" -F '#{window_id}|#{@afox_fleet}|#{@role}|#{window_name}' 2>/dev/null | awk -F'|' "$OWNED_AWK" }
# A name, an id ($43) or nothing (the current session) all map to one id; "=" refuses a prefix ("oth" for "other"), and tmux prints nothing, exit 0, for an unknown one.
session_id() {
  local id
  if [ -n "$1" ]; then id="$(tmux display-message -p -t "=$1:" '#{session_id}' 2>/dev/null)" || true
  else id="$(tmux display-message -p '#{session_id}' 2>/dev/null)" || true; fi
  print -r -- "$id"
}
no_session() { echo "no tmux session '${1:-(current)}'; nothing done" >&2; exit 1 }
need_node() {
  command -v node >/dev/null 2>&1 || { echo "node required to read roles.yml" >&2; exit 1 }
  [ -f "$DIR/node_modules/yaml/package.json" ] && [ -f "$DIR/node_modules/zod/package.json" ] || {
    echo "afox's config loader needs its npm packages: run 'npm ci --ignore-scripts' in $DIR (or re-run setup.sh)" >&2; exit 1
  }
}

if [ "$1" = "--cost" ]; then
  shift
  need_node
  CSESS="$(session_id "$1")"
  [ -n "$CSESS" ] || no_session "$1"
  CMAN="$(manifest_for "$CSESS")"
  [ -f "$CMAN" ] || { echo "no fleet manifest for $CSESS — spawn a fleet first" >&2; exit 1 }
  exec node "$COST_MJS" report "$CMAN"
fi

if [ "$1" = "--release" ]; then
  shift
  RSESS="$(session_id "$1")"
  [ -n "$RSESS" ] || no_session "$1"
  HELD_PANES=""
  for w in $(owned_windows "$RSESS"); do
    HELD_PANES+="$( { tmux list-panes -t "$w" -F '#{pane_id}|#{@held}' 2>/dev/null || true } | awk -F'|' '$2=="1"{print $1}')"$'\n'
  done
  if [ -z "${HELD_PANES//$'\n'/}" ]; then
    echo "no held panes in the fleet of session $RSESS"
    exit 0
  fi
  for p in ${(f)HELD_PANES}; do
    if tmux send-keys -t "$p" Enter 2>/dev/null; then echo "released $p"; else echo "skipped $p: it closed"; fi
  done
  exit 0
fi

# Resolved to an id ($43) before use: VSCode names sessions numerically, and a bare "36" can parse as window 36.
SESS="$1"

# Machine-specific paths (CLAUDE_CONFIG_DIR) live here, not in the tracked
# files. `set -a` so roles.mjs sees them.
# `source` overwrites, so a FLEET_* the caller set on the command line would
# lose to the one in .env — the wrong way round. Keep the caller's and put it
# back after. Plain `[ -n x ] && y` is not used: under `set -e` a false test
# is a failing command and would abort the script.
PRE_ROLES="${FLEET_ROLES:-}"
PRE_HOLD="${FLEET_HOLD:-}"
PRE_BUDGET="${FLEET_BUDGET_USD:-}"
if [ -f "$DIR/.env" ]; then
  set -a; source "$DIR/.env"; set +a
fi
if [ -n "$PRE_ROLES" ];  then FLEET_ROLES="$PRE_ROLES"; fi
if [ -n "$PRE_HOLD" ];   then FLEET_HOLD="$PRE_HOLD"; fi
if [ -n "$PRE_BUDGET" ]; then FLEET_BUDGET_USD="$PRE_BUDGET"; fi

# A held pane has no provider process yet, so it cannot take a first turn.
# Read after .env, which .env.example has always advertised as a place to set it.
HOLD_MODE="${FLEET_HOLD:-user}"
case "$HOLD_MODE" in
  user|all|off) ;;
  *) echo "FLEET_HOLD must be user, all or off (got '$HOLD_MODE')" >&2; exit 1 ;;
esac

need_node
# A profile is just a different roles file. FLEET_ROLES takes a bare name
# in config/ (roles.local.yml) or any path. Resolved after .env is sourced,
# so a machine can pick its default there instead of exporting it every time.
ROLES_FILE="${FLEET_ROLES:-roles.yml}"
[[ "$ROLES_FILE" == */* ]] || ROLES_FILE="$DIR/config/$ROLES_FILE"
[ -f "$ROLES_FILE" ] || { echo "missing $ROLES_FILE" >&2; exit 1 }

# ~/.tmux.conf must symlink to this repo's tmux.conf (mouse on, prefix C-\).
# A move/rename of this repo leaves a dangling link and tmux silently falls
# back to stock defaults (mouse off, C-b) — re-point it on every run instead
# of trusting a one-time manual symlink. Only touch it if it is absent, dangling
# or already ours: a real file, or a link to another file (a dotfiles repo, say),
# is the user's own config. A dry run changes nothing.
TMUX_CONF="$HOME/.tmux.conf"
OWN_CONF="$DIR/config/tmux.conf"
if [ ! -e "$TMUX_CONF" ] || [ -L "$TMUX_CONF" ]; then
  LINK="$(readlink "$TMUX_CONF" 2>/dev/null)" || LINK=""
  if [ "$LINK" = "$OWN_CONF" ]; then
    :
  # Links made before tmux.conf moved to config/ still name the root copy: this re-points them too.
  elif [ ! -e "$TMUX_CONF" ] || [ "$LINK" = "$DIR/tmux.conf" ]; then
    if [ -n "$FLEET_DRY_RUN" ]; then
      echo "dry run: would link $TMUX_CONF to $OWN_CONF" >&2
    else
      ln -sfn "$OWN_CONF" "$TMUX_CONF"
      tmux source-file "$TMUX_CONF" 2>/dev/null || true
    fi
  else
    print -r -- "note: $TMUX_CONF links to $LINK, not afox's; to use afox's tmux.conf (mouse on, prefix C-\\): ln -sfn ${(q-)OWN_CONF} ${(q-)TMUX_CONF}" >&2
  fi
else
  echo "warning: $TMUX_CONF exists and is not a symlink — not touching it (see README)" >&2
fi

typeset -A CFG
typeset -a NAMES PROMPTS TOOLS CMDS TOOLFLAGS BINS MODELS STYLES STANDDOWNS HELD SIDS PANES
ROLES_RC=0
ROLES_OUT="$(node "$DIR/src/config/roles.mjs" "$ROLES_FILE")" || ROLES_RC=$?
# Killed by a signal (an INT before the traps below exist): there is no error above to point at.
(( ROLES_RC <= 128 )) || exit $ROLES_RC
# 2: roles.mjs has already named the bad field.
(( ROLES_RC == 0 )) || { (( ROLES_RC == 2 )) || echo "roles.mjs produced no roles (see error above)" >&2; exit $ROLES_RC }
# US (0x1f), not tab: zsh collapses runs of IFS whitespace, so an empty field would shift the rest.
while IFS=$'\x1f' read -r kind key val tools cmd toolflag bin model style standdown; do
  case "$kind" in
    CFG)  CFG[$key]="$val" ;;
    ROLE) NAMES+=("$key"); PROMPTS+=("$val"); TOOLS+=("$tools")
          CMDS+=("$cmd"); TOOLFLAGS+=("$toolflag"); BINS+=("$bin")
          MODELS+=("$model"); STYLES+=("$style"); STANDDOWNS+=("$standdown") ;;
  esac
done <<< "$ROLES_OUT"

# roles.mjs die()s on a bad provider or model and has printed why.
[ ${#NAMES} -gt 0 ] || { echo "roles.mjs produced no roles (see error above)" >&2; exit 1 }

# Panes run in the target repo, so a relative bin/board.mjs only resolves when the fleet targets afox itself.
BOARD_REL='node bin/board.mjs'
BOARD_ABS="node ${(q-)DIR}/bin/board.mjs"
PROMPTS=("${(@)PROMPTS//$BOARD_REL/$BOARD_ABS}")

# New panes inherit the cwd of whatever invoked this script, so pin it: an
# unexpected cwd means a fresh trust prompt and agents editing the wrong tree.
REPO="${2:-${CFG[repo]}}"

# roles.mjs resolves this with node, so on Windows it arrives in Windows form
# (C:\...) and MSYS2's tmux cannot chdir to that — it falls back to $HOME with no
# error and every pane opens in the wrong tree. cygpath exists only where that is
# a risk, so this is a no-op on macOS and Linux. CLAUDE_CONFIG_DIR deliberately
# keeps its Windows form: claude is a native binary and cannot read the other one.
if command -v cygpath >/dev/null 2>&1; then
  REPO="$(cygpath -u "$REPO")"
fi

# A dying pane takes the whole window with it, silently — so check before any exist.
for bin in ${(u)BINS}; do
  command -v "$bin" >/dev/null 2>&1 || {
    echo "provider binary '$bin' not on PATH (see providers.yml)" >&2; exit 1
  }
done

NEW_WIN=""
if [ -z "$FLEET_DRY_RUN" ]; then
  # A signal is only noted: acting at once would race the tmux call in flight, which then builds into a dead window.
  GOT_SIGNAL=0
  BUILDING=0
  # Everything afox owns that was not there before is this launch's own: the lock rules out any other launch.
  drop_new() {
    (( BUILDING )) || return 0
    for w in $(owned_windows "$SESS"); do
      (( ${OLD_WINDOWS[(Ie)$w]} )) || tmux kill-window -t "$w" 2>/dev/null || true
    done
  }
  stop_if_signalled() { if (( GOT_SIGNAL )); then drop_new; exit $GOT_SIGNAL; fi }
  trap 'drop_new' EXIT
  trap 'GOT_SIGNAL=129' HUP
  trap 'GOT_SIGNAL=130' INT
  trap 'GOT_SIGNAL=143' TERM
  ASKED="$SESS"
  SESS="$(session_id "$ASKED")"
  stop_if_signalled
  [ -n "$SESS" ] || no_session "$ASKED"
  # Interleaved launches half-build both windows; flock, unlike a pid file, frees itself however we die.
  zmodload zsh/system
  zsystem supports flock || { echo "this zsh cannot lock files (zsystem flock), so fleet cannot refuse a second launch; not starting" >&2; exit 1 }
  LOCK="$(manifest_for "$SESS")"
  LOCK="${LOCK%.json}.lock"
  : >> "$LOCK"
  zsystem flock -t 0 -f LOCK_FD "$LOCK" 2>/dev/null || {
    echo "another fleet launch is still building session $SESS; not starting a second one" >&2; exit 1
  }
  OLD_WINDOWS=($(owned_windows "$SESS"))
  BUILDING=1
  stop_if_signalled
fi

# -d throughout so panes do not steal focus while the window is being built.
for i in {1..${#NAMES}}; do
  # Split-and-insert, not ${cmd//…}: substitution would reinterpret the
  # quoting ${(qq)…} just added.
  tpl="${CMDS[$i]}"
  # Quote every value inserted, in POSIX single quotes: (q) writes $'\200', which dash garbles.
  # Guard on presence: %%/# against an absent placeholder both return the whole
  # template, which would silently duplicate the command instead of failing.
  if [[ "$tpl" == *'{config_dir}'* ]]; then
    tpl="${tpl%%\{config_dir\}*}${(qq)CFG[config_dir]}${tpl#*\{config_dir\}}"
  fi
  # Only claude takes a session id; the others have no flag for one, so cost.mjs
  # matches their logs by repo and start time instead.
  if [[ "$tpl" == *'{role}'* ]]; then
    tpl="${tpl%%\{role\}*}${(qq)NAMES[$i]}${tpl#*\{role\}}"
  fi
  sid=""
  if [[ "$tpl" == *'{session_id}'* ]]; then
    # node, not uuidgen: uuidgen ships with neither Git Bash nor MSYS2, and a
    # dying pane command takes the whole window with it silently.
    sid="$(node -e 'process.stdout.write(require("crypto").randomUUID())')"
    tpl="${tpl%%\{session_id\}*}${(qq)sid}${tpl#*\{session_id\}}"
  fi
  SIDS+=("$sid")
  held=0
  if [[ "$HOLD_MODE" == all || ( "$HOLD_MODE" == user && "${STYLES[$i]}" == user ) ]]; then
    held=1
  fi
  if [[ "$tpl" == *'{prompt}'* ]]; then
    # A held pane's brief stays a positional argument: hold.sh completes it from the first line it reads.
    if (( held )); then
      brief='"$1"'
    else
      full="${PROMPTS[$i]}${STANDDOWNS[$i]:+ ${STANDDOWNS[$i]}}"
      brief="${(qq)full}"
    fi
    tpl="${tpl%%\{prompt\}*}${brief}${tpl#*\{prompt\}}"
  fi
  cmd="$tpl"
  # An empty list must drop the flag, not pass an empty argument.
  if [ -n "${TOOLS[$i]}" ] && [ -n "${TOOLFLAGS[$i]}" ]; then
    tf="${TOOLFLAGS[$i]}"
    cmd="$cmd ${tf%%\{tools\}*}${(qq)TOOLS[$i]}${tf#*\{tools\}}"
  fi
  # Held panes run hold.sh instead of the provider: the brief is composed but the
  # provider process is not started, so there is no first turn to stand down from.
  if (( held )); then
    HELD+=(1)
    cmd="${(qq)HOLD_SH} ${(qq)NAMES[$i]} ${(qq)cmd} ${(qq)PROMPTS[$i]} ${(qq)STANDDOWNS[$i]}"
  else
    HELD+=(0)
  fi
  if [ -n "$FLEET_DRY_RUN" ]; then
    print -r -- "${NAMES[$i]} [${MODELS[$i]}]$([ "${HELD[$i]}" = 1 ] && print -n ' HELD') in $REPO"
    print -r -- "  $cmd"
    continue
  fi
  # Capture each pane's id (%12) as it is created. Pane INDEXES cannot be used to
  # label panes later: `-d` keeps pane 0 active, so every split splits pane 0 and
  # is inserted directly after it — creation order comes out reversed, and the
  # roles ended up on the wrong panes. A pane id never changes or renumbers.
  if (( i == 1 )); then
    # Marked in the same tmux call, so no signal can leave an unmarked window; "=" takes only the exact name.
    building="$SESS:=$WIN-build-$$"
    # sh and -c as separate arguments: tmux runs one string with default-shell, and fish cannot parse the provider case or if.
    ids="$(tmux new-window -dP -F '#{window_id} #{pane_id}' -c "$REPO" -t "$SESS" -n "$WIN-build-$$" sh -c "$cmd" \; \
      set-option -w -t "$building" @afox_fleet 1 \; rename-window -t "$building" "$WIN")"
    NEW_WIN="${ids%% *}"
    PANES+=("${ids#* }")
  else
    # Split the pane just created, not the window: targeting the window splits
    # whichever pane is active (always pane 0 under -d), which inserted each new
    # pane ahead of the previous one and reversed the order roles.yml declares.
    PANES+=("$(tmux split-window -dP -F '#{pane_id}' -c "$REPO" -t "${PANES[$((i - 1))]}" sh -c "$cmd")")
    # Halving the newest pane each time ran out of rows at 80x24 by the fifth role.
    tmux select-layout -t "$NEW_WIN" tiled
  fi
  stop_if_signalled
done

if [ -n "$FLEET_DRY_RUN" ]; then
  exit 0
fi

tmux select-layout -t "$NEW_WIN" tiled

# Roles live in pane-scoped user options, not pane titles: claude overwrites the
# title via OSC escape, but it cannot touch a tmux option.
tmux set-option -w -t "$NEW_WIN" pane-border-status top
tmux set-option -w -t "$NEW_WIN" pane-border-format '#{pane_index}: #{@role} [#{@model}] #{@cost}#{?#{==:#{@held},1}, HELD,}#{?#{==:#{@budget_state},warn}, BUDGET-WARN,}#{?#{==:#{@budget_state},stop}, BUDGET-STOP,}'
for i in {1..${#NAMES}}; do
  tmux set-option -p -t "${PANES[$i]}" @role "${NAMES[$i]}"
  tmux set-option -p -t "${PANES[$i]}" @model "${MODELS[$i]}"
  tmux set-option -p -t "${PANES[$i]}" @held "${HELD[$i]}"
done

# Complete: a launch from inside the old fleet gets SIGHUP when it goes, and must not undo or stop now.
trap '' HUP
trap - EXIT INT TERM
stop_if_signalled

# The monitor reads each provider's own session log, so it needs the pane ids and
# the session ids handed out above — neither exists before the panes do.
MANIFEST="$(manifest_for "$SESS")"
typeset -a MANARGS
for i in {1..${#NAMES}}; do
  MANARGS+=("${PANES[$i]}" "${NAMES[$i]}" "${MODELS[$i]%%.*}" "${MODELS[$i]}" "${STYLES[$i]}" "${SIDS[$i]}")
done
node -e '
const [out, session, window, repo, config_dir, budget, ...rest] = process.argv.slice(1)
const panes = []
for (let i = 0; i < rest.length; i += 6) {
  const [pane, role, provider, model, style, sid] = rest.slice(i, i + 6)
  panes.push({ pane, role, provider, model, style, claude_session_id: sid || null })
}
require("fs").writeFileSync(out, JSON.stringify({
  session, window, repo, config_dir,
  started_at: Math.floor(Date.now() / 1000),
  budget_usd: budget ? Number(budget) : null,
  panes,
}, null, 2))
' "$MANIFEST" "$SESS" "$NEW_WIN" "$REPO" "${CFG[config_dir]}" "${FLEET_BUDGET_USD:-}" "${MANARGS[@]}"

# One monitor per session: the previous fleet's would keep enforcing budgets on panes about to go.
PIDFILE="${MANIFEST%.json}.pid"
# An `&& ` list, not an if: under set -e a false test is a failing command, so an
# absent pidfile — or a pid that has already exited — aborted the whole script
# here, silently, after the panes were built but before select-window and before
# the monitor started. It only survived when a previous monitor happened to be
# alive, which is why it looked intermittent.
if [ -f "$PIDFILE" ]; then
  OLD_PID="$(<"$PIDFILE")"
  if [[ $OLD_PID == <-> ]]; then
    kill "$OLD_PID" 2>/dev/null || true
  fi
fi
nohup node "$COST_MJS" watch "$MANIFEST" >"${MANIFEST%.json}.log" 2>&1 &
echo $! > "$PIDFILE"
echo "cost monitor: fleet --cost, or $DIR/bin/fleet.sh --cost without the shell function   (log: ${MANIFEST%.json}.log)"

# Built with -d to avoid flicker, but the caller asked for it — so show it.
tmux select-window -t "$NEW_WIN"

# Closing the terminal tab only detaches tmux's client (SIGHUP); the session
# and its agent processes survive headless without this — kill it all, not
# just the fleet window.
tmux set-option -t "$SESS" destroy-unattached on

# Fleets in OTHER sessions stay running and cost real CPU; this only manages
# the current session's window.
# Literal prefix compare, not regex: session ids start with "$", which awk would
# read as an end-of-string anchor and match nothing.
OTHERS="$(tmux list-panes -a -F '#{session_id}:#{window_index}|#{@afox_fleet}|#{@role}|#{window_name}' | awk -F'|' "$OWNED_AWK" | awk -v s="$SESS:" 'substr($1,1,length(s))!=s')"
if [ -n "$OTHERS" ]; then
  echo "note: other fleet windows still running (${#NAMES} agent sessions each):"
  echo "$OTHERS" | sed 's/^/  /'
  echo "kill with: tmux kill-window -t '<target>'"
fi

# Last, so a launch from inside the old fleet has nothing left to do when its window goes.
for w in $OLD_WINDOWS; do
  tmux kill-window -t "$w" 2>/dev/null || true
done
