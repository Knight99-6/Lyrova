@echo off
REM Build the Go sidecar (Windows). Requires Go 1.25+ (https://go.dev/dl/).
REM Besides sidecar\sidecar.exe, this also copies the binary to
REM src-tauri\binaries\ with a target-triple suffix, so that
REM tauri build can bundle it via externalBin. Without this step
REM the installed app cannot find the sidecar and fails to start.
REM NOTE: keep this file pure ASCII. Non-ASCII text breaks cmd.exe
REM when the file is read with a non-UTF-8 code page.
cd /d "%~dp0..\sidecar"
set CGO_ENABLED=0
go build -trimpath -ldflags "-s -w" -o sidecar.exe .
if errorlevel 1 (
  echo sidecar build FAILED
  exit /b 1
)
echo sidecar built: sidecar\sidecar.exe
if not exist "%~dp0..\src-tauri\binaries" mkdir "%~dp0..\src-tauri\binaries"
copy /y sidecar.exe "%~dp0..\src-tauri\binaries\sidecar-x86_64-pc-windows-msvc.exe" >nul
if errorlevel 1 (
  echo FAILED to sync to src-tauri\binaries
  exit /b 1
)
echo synced to src-tauri\binaries\sidecar-x86_64-pc-windows-msvc.exe (for tauri packaging)
REM Also sync to src-tauri\target\release\ : Tauri looks for the
REM sidecar next to lyrova.exe first, and the bat only synced to
REM binaries before -- 2026-12-11 the 00:40 rebuild silently
REM regressed the CORS fix because the third copy was stale.
REM Best-effort: the folder only exists after a tauri build.
if exist "%~dp0..\src-tauri\target\release" copy /y sidecar.exe "%~dp0..\src-tauri\target\release\sidecar.exe" >nul
if exist "%~dp0..\src-tauri\target\release\sidecar.exe" echo synced to src-tauri\target\release\sidecar.exe (for direct run)
REM Spotify native playback helper (librespot). Optional: without
REM it Spotify tracks fall back to cross-platform same-song race.
REM Build failure must not break the sidecar build.
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found, skip spotify helper
  goto :done
)
cd /d "%~dp0..\tools\spotify-helper"
cargo build --release
if errorlevel 1 (
  echo spotify helper build FAILED, continue without it
  goto :done
)
copy /y "target\release\lyrova-spotify-helper.exe" "%~dp0..\src-tauri\binaries\lyrova-spotify-helper-x86_64-pc-windows-msvc.exe" >nul
copy /y "target\release\lyrova-spotify-helper.exe" "%~dp0..\sidecar\lyrova-spotify-helper.exe" >nul
if exist "%~dp0..\src-tauri\target\release" copy /y "target\release\lyrova-spotify-helper.exe" "%~dp0..\src-tauri\target\release\lyrova-spotify-helper.exe" >nul
echo spotify helper built and synced
:done
