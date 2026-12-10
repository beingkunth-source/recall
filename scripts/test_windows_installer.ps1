# Intended for a disposable Windows runner with an empty Recall profile.
param([Parameter(Mandatory)][string]$Installer, [string]$PreviousInstaller)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'Recall'
if (Test-Path "$root/recall.db") { throw 'Use a clean Windows test account.' }
$sample = Join-Path ([Environment]::GetFolderPath('MyDocuments')) ("recall-check-" + [guid]::NewGuid() + ".txt")
Set-Content -LiteralPath $sample -Value "Coverage details for the laptop warranty." -Encoding ascii
$hash = (Get-FileHash -LiteralPath $sample).Hash
function Install-Recall([string]$Path) {
    $result = Start-Process $Path -ArgumentList '/S' -Wait -PassThru
    if ($result.ExitCode) { throw "NSIS install failed with $($result.ExitCode)" }
}
$script:fileId = $null
function Start-And-Check {
    $shortcut = Get-ChildItem ([Environment]::GetFolderPath('CommonPrograms')),([Environment]::GetFolderPath('Programs')) -Filter Recall.lnk -Recurse | Select-Object -First 1
    if (!$shortcut) { throw 'Start Menu shortcut missing' }
    Start-Process $shortcut.FullName
    foreach ($i in 1..90) {
        Start-Sleep -Seconds 1
        try {
            $hits = Invoke-RestMethod "http://127.0.0.1:8000/search?q=laptop%20warranty"
        } catch {
            Write-Verbose $_
            continue
        }
        $match = $hits.results | Where-Object local_path -eq $sample | Select-Object -First 1
        if ($match.file_id -and (Get-Process Recall -ErrorAction SilentlyContinue | Where-Object MainWindowHandle)) {
            if ($script:fileId -and $script:fileId -ne $match.file_id) { throw 'Stored file ID changed' }
            $script:fileId = $match.file_id
            if ((Get-FileHash $sample).Hash -ne $hash) { throw 'Original was changed' }
            return
        }
    }
    throw 'Installed GUI or indexed fixture failed to appear'
}
function Stop-And-Check {
    Get-Process Recall | Stop-Process -Force
    foreach ($i in 1..30) {
        $sidecar = Get-CimInstance Win32_Process | Where-Object {
            $_.Name -in 'python.exe','recall-server.exe' -and
                $_.ExecutablePath -like "$env:ProgramFiles\Recall\resources\backend\*"
        }
        if (!$sidecar) { return }
        Start-Sleep -Seconds 1
    }
    throw 'Orphaned backend'
}
if ($PreviousInstaller) {
    Install-Recall $PreviousInstaller
} else {
    Install-Recall $Installer
}
Start-And-Check
Stop-And-Check
$dbPath = Join-Path $root 'recall.db'
$before = (Get-FileHash $dbPath).Hash
Install-Recall $Installer
if ((Get-FileHash $dbPath).Hash -ne $before) { throw 'Installer changed the existing database' }
Start-And-Check
Stop-And-Check
Start-And-Check
Stop-And-Check
$exe = Join-Path $env:ProgramFiles 'Recall/Uninstall Recall.exe'
$result = Start-Process $exe -ArgumentList '/S' -Wait -PassThru
if ($result.ExitCode -or !(Test-Path "$root/recall.db") -or (Get-FileHash $sample).Hash -ne $hash) { throw 'Uninstall or data preservation check failed' }
if (Test-Path $exe) { throw 'Uninstaller still present' }
if (Get-ChildItem ([Environment]::GetFolderPath('CommonPrograms')),([Environment]::GetFolderPath('Programs')) -Filter Recall.lnk -Recurse) {
    throw 'Start Menu shortcut still present after uninstall'
}
