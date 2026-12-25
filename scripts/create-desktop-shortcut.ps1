$ErrorActionPreference = "Stop"
$StudioDir = Split-Path -Parent $PSScriptRoot
$DesktopDir = [Environment]::GetFolderPath("Desktop")
$ShortcutPath = Join-Path $DesktopDir "AI Microdrama Studio.lnk"
$VbsLauncher = Join-Path $StudioDir "scripts\launch-studio.vbs"
$IconPath = Join-Path $StudioDir "public\studio-icon.ico"

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = "$env:SystemRoot\System32\wscript.exe"
$Shortcut.Arguments = "`"$VbsLauncher`""
$Shortcut.WorkingDirectory = $StudioDir
$Shortcut.IconLocation = "$IconPath,0"
$Shortcut.Description = "Launch AI Microdrama Studio (Local-First Desktop Web App)"
$Shortcut.Save()

Write-Host "Created Desktop shortcut: $ShortcutPath"
Write-Host "Icon assigned:            $IconPath"
