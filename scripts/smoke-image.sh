#!/usr/bin/env bash
set -euo pipefail
image="${1:-ghcr.io/kamiagent/kami-host:latest}"
docker run --rm --entrypoint /bin/sh "$image" -ec '
  python --version
  python -m pip --version
  node --version
  npm --version
  npx --version
  node -e "require(\"pdf-lib\")"
  # Speech models are downloaded later, but their runtime must load and answer.
  echo "{\"pieces\":[]}" | node /kami/speech/recognize.mjs | grep -q "{\"texts\":\[\]}"
  chromium --version
  soffice --version
  python -c "import pypdf,pdfplumber,reportlab,pymupdf,pypdfium2,pptx"
  # Official CLIs are installed by plugin lifecycle scripts, not preinstalled.
  ! command -v officecli
  ! command -v agent-browser
  ! command -v xurl
  ! command -v gws
  ! command -v gemini-api
  test ! -e /kami/skill-seed
  test ! -e /kami/plugins
  test -s /kami/cordis/package.json
  test -s /kami/sdk/index.mjs
  # Installed tools live on the data volume; see build/apt and build/host-launcher.
  test "$HOME" = /root/harness/home
  test ! -e "$HOME/.packages"
  tini --version
  # RTK condenses command output for agents; its telemetry stays off.
  rtk --version | grep -qx "rtk 1.4.0"
  test "$RTK_TELEMETRY_DISABLED" = 1
  test -s /usr/share/doc/rtk/LICENSE
  test -x /kami/launcher
  test -x /kami/host
  # The names from before lead to the same files.
  test "$(readlink -f /usr/local/bin/host)" = /kami/launcher
  test "$(readlink -f /usr/local/lib/kami/host)" = /kami/host
  test "$(readlink -f "$(command -v kami)")" = /kami/bin/kami
  test -s /usr/share/kami/cordis/package.json
  grep -qx chromium /kami/apt/image-packages.txt
  test "$(apt-config dump --format "%v" DPkg::Lock::Timeout)" = 300
  grep -q "^post-invoke=/kami/apt/record-packages " /etc/dpkg/dpkg.cfg.d/90kami
  chromium --headless --no-sandbox --disable-dev-shm-usage --no-zygote --screenshot=/tmp/browser.png "data:text/html,<h1>Kami</h1>" >/dev/null 2>&1
  test -s /tmp/browser.png
  # Kami opens every build of an app with these before it publishes it.
  test -x "$AGENT_BROWSER_EXECUTABLE_PATH"
  node -e "import(\"/kami/apps/sdk/document.ts\").then(sdk => sdk.mediaDocument.name)"
  echo "Base environment and packaged plugin smoke: OK"
'
