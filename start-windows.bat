@echo off
title Media Vid Server
echo Starting Media Vid on http://localhost:3000 ...
start "" "http://localhost:3000"
node "%~dp0server.mjs" %*
pause
