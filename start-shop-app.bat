@echo off
cd /d "%~dp0"
echo Starting Food Shop Profit Tracker on http://localhost:8080 ...
start "" "http://localhost:8080"
python -m http.server 8080
