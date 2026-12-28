#!/bin/sh
# Stands in front of agent-browser in the owner's shells. It gives every named browser of a
# chat a lasting profile, so that a sign-in outlives a closed Chrome, and it holds commands
# back while the owner uses the browser. A running browser keeps the profile it has.
here=$(dirname "$0")
PATH=$(printf %s "$PATH" | tr ':' '\n' | grep -vxF "$here" | paste -sd: -)
name=${AGENT_BROWSER_SESSION:-default} before='' own=''
for word; do
  [ "$before" = --session ] && name=$word
  case $word in
    --session=*) name=${word#*=} ;;
    --profile*|--state*|--restore*|--session-name*|--cdp*|--auto-connect*|--engine*|--provider*|-p|--allowed-domains*) own=1 ;;
  esac
  before=$word
done
# Only the shells of Kami set both. The plugin's own calls go through as they are.
if [ -n "$AGENT_BROWSER_SOCKET_DIR" ] && [ -n "$AGENT_BROWSER_ARGS" ]; then
  # The plugin writes this file, and touches it as long as the owner is there.
  if [ -n "$(find "$AGENT_BROWSER_SOCKET_DIR/$name.held" -mmin -10 2>/dev/null)" ]; then
    echo "The owner is using this browser now. Don't try again. End your turn and say that you wait; you will hear when they are done." >&2
    exit 1
  fi
  # The mark remembers how a browser was started. Without it, a later command without
  # --allowed-domains would start that browser anew.
  mark=$AGENT_BROWSER_SOCKET_DIR/$name.lasting
  pid=$(cat "$AGENT_BROWSER_SOCKET_DIR/$name.pid" 2>/dev/null)
  if [ -z "$pid" ] || ! kill -0 "$pid" 2>/dev/null; then
    if [ -n "$own" ]; then rm -f "$mark"; else : > "$mark"; fi
  fi
  if [ -e "$mark" ] && [ -z "$own" ]; then
    export AGENT_BROWSER_PROFILE="$AGENT_BROWSER_SOCKET_DIR/profiles/$name"
    export AGENT_BROWSER_ARGS="$AGENT_BROWSER_ARGS,--restore-last-session"
  fi
fi
exec agent-browser "$@"
