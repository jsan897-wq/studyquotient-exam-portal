@echo off
cd /d "%~dp0"
where python >nul 2>nul
if %ERRORLEVEL%==0 (
    echo Starting local server for StudyQuotients Website All...
    python start_website.py
) else (
    echo Python not found. Opening index.html directly in your browser...
    start "" "index.html"
)
