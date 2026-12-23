$ErrorActionPreference = 'Stop'
$name = 'com.media_grabber.host'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
$manifestPath = Join-Path $PSScriptRoot "$name.json"
$launcher = Join-Path $PSScriptRoot 'run_host.bat'
Get-Command python.exe -CommandType Application | Out-Null
Get-Item -LiteralPath $launcher, (Join-Path $PSScriptRoot 'host.py') | Out-Null

$manifest = [ordered]@{
    name = $name
    description = 'Media Grabber companion'
    path = $launcher
    type = 'stdio'
    allowed_origins = @('chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff/')
}
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
if (-not (Test-Path -LiteralPath $key)) {
    New-Item -Path $key -Force | Out-Null
}
Set-Item -LiteralPath $key -Value $manifestPath
Write-Host "Registered $manifestPath for this Windows user."
