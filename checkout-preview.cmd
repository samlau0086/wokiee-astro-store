@echo off
setlocal
set "CHECKOUT_BROWSER=%~dp0.astro\browser-fix\chrome-win\chrome.exe"
if not exist "%CHECKOUT_BROWSER%" (
  echo Chromium checkout preview is missing. See README.md.
  pause
  exit /b 1
)
start "" "%CHECKOUT_BROWSER%" "--user-data-dir=%~dp0.astro\browser-fix\profile" --no-first-run --no-default-browser-check --new-window "http://127.0.0.1:4322/checkout?step=delivery"
