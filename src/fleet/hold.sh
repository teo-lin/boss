#!/bin/sh
# Hold a pane before its provider exists. user-style providers get their brief as
# a first user turn, so the pane starts working at spawn; the appended stand-down
# line only asks it not to. Nothing runs here until the pane is addressed.
# Usage: hold.sh <role> <composed provider command, brief as "$1"> <brief> [stand-down line]
role="${1:-pane}"
cmd="$2"
brief="$3"
stand_down="$4"

printf '\033[1m[afox] %s is HELD\033[0m\n' "$role"
printf 'The provider is not running yet: no turn, no tool call, no file write, no spend.\n'
printf 'Press Enter to release it, or from anywhere:\n'
printf "  tmux send-keys -t '%s' Enter\n" "$TMUX_PANE"
printf '  fleet --release        # releases every held pane in this session\n'
afox_q="$(printf '%s' "${0%/src/fleet/hold.sh}" | sed "s/'/'\\\\''/g")"
printf "  '%s/bin/fleet.sh' --release   # the same, without the fleet shell function\n\n" "$afox_q"

# A blank line releases into stand-by; text is the first assignment, so the stand-down must not precede it.
IFS= read -r first
case "$first" in
  *[![:space:]]*) brief="$brief

$first" ;;
  *) if [ -n "$stand_down" ]; then brief="$brief $stand_down"; fi ;;
esac

tmux set-option -p -t "$TMUX_PANE" @held 0 2>/dev/null || true
printf '[afox] %s released\n' "$role"
# Passed as an argument, never spliced into the command: the line is untrusted text.
exec sh -c "$cmd" sh "$brief"
