# Build Recall Windows installer + portable exe (UI + backend sidecar)
param([switch]$Embedded)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "==> Installing Python packaging tools..." -ForegroundColor Cyan
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if ($LASTEXITCODE) { exit $LASTEXITCODE }

Write-Host "==> Building backend sidecar (PyInstaller)..." -ForegroundColor Cyan
$BackendOut = Join-Path $Root "apps\windows\resources\backend"
New-Item -ItemType Directory -Force -Path $BackendOut | Out-Null

# Clean previous sidecar
Remove-Item -Recurse -Force (Join-Path $BackendOut "*") -ErrorAction SilentlyContinue

if ($Embedded) {
  New-Item -ItemType Directory -Force (Join-Path $Root "build") | Out-Null
  .\.venv\Scripts\python.exe scripts/stage_windows_backend.py (Join-Path $BackendOut "recall-server") (Join-Path $Root "build/python-3.12.10-embed-amd64.zip")
  if ($LASTEXITCODE) { exit $LASTEXITCODE }
} else {
.\.venv\Scripts\pyinstaller.exe `
  --noconfirm `
  --clean `
  --onedir `
  --name recall-server `
  --distpath $BackendOut `
  --workpath (Join-Path $Root "build\pyinstaller") `
  --specpath (Join-Path $Root "build\pyinstaller") `
  --hidden-import uvicorn.logging `
  --hidden-import uvicorn.loops `
  --hidden-import uvicorn.loops.auto `
  --hidden-import uvicorn.protocols `
  --hidden-import uvicorn.protocols.http `
  --hidden-import uvicorn.protocols.http.auto `
  --hidden-import uvicorn.protocols.websockets.auto `
  --hidden-import uvicorn.lifespan.on `
  --hidden-import sqlalchemy.dialects.sqlite `
  --hidden-import multipart `
  --hidden-import pydantic `
  --hidden-import docx `
  --hidden-import openpyxl `
  --hidden-import pptx `
  --hidden-import httpx `
  --hidden-import httpcore `
  --hidden-import certifi `
  --hidden-import dotenv `
  --collect-data pymupdf `
  --collect-data certifi `
  --collect-submodules backend `
  --collect-submodules core `
  backend_entry.py
if ($LASTEXITCODE) { exit $LASTEXITCODE }
}

Write-Host "==> Installing Electron builder deps..." -ForegroundColor Cyan
Set-Location (Join-Path $Root "apps\windows")
$OcrSource = Join-Path $Root "bin/tesseract"
if (!(Test-Path "$OcrSource/tesseract.exe")) { $OcrSource = "$env:ProgramFiles/Tesseract-OCR" }
$OcrDest = "resources/bin/tesseract"
New-Item -ItemType Directory -Force "$OcrDest/tessdata" | Out-Null
Copy-Item "$OcrSource/tesseract.exe","$OcrSource/*.dll" $OcrDest -Force
Copy-Item "$OcrSource/tessdata/*.traineddata" "$OcrDest/tessdata" -Force
npm ci
if ($LASTEXITCODE) { exit $LASTEXITCODE }

Write-Host "==> Building Electron renderer + main..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Write-Host "==> Packaging Windows .exe installer + portable..." -ForegroundColor Cyan
npx electron-builder --win nsis portable --x64 --publish never
if ($LASTEXITCODE) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "Done. Artifacts in apps\windows\release\" -ForegroundColor Green
Write-Host "  - Recall-Setup-*-x64.exe     (installer with Start Menu + Desktop shortcuts)"
Write-Host "  - Recall-Portable-*-x64.exe  (single portable executable)"
Write-Host "  - win-unpacked\Recall.exe    (unpacked app folder)"
Get-ChildItem (Join-Path $Root "apps\windows\release") -File | Format-Table Name, Length, LastWriteTime
