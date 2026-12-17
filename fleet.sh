#!/usr/bin/env zsh
# Old entry point, kept for shell rc functions written before the move to bin/.
exec "${0:A:h}/bin/fleet.sh" "$@"
