#!/bin/bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  echo "Нужен Node.js: скачайте версию LTS с https://nodejs.org, установите и запустите этот файл снова."
  open https://nodejs.org/ 2>/dev/null
  read -r -p "Нажмите Enter" _; exit 1
fi
[ -d node_modules ] || npm install || exit 1
node server.js
