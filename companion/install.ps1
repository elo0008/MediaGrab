$ErrorActionPreference = 'Stop'
$name = 'com.media_grabber.host'
$chromeKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
$firefoxKey = "HKCU:\Software\Mozilla\NativeMessagingHosts\$name"
$chromeManifestPath = Join-Path $PSScriptRoot "$name.json"
$firefoxManifestPath = Join-Path $PSScriptRoot "$name.firefox.json"
$launcher = Join-Path $PSScriptRoot 'run_host.bat'
Get-Command python.exe -CommandType Application | Out-Null
Get-Item -LiteralPath $launcher, (Join-Path $PSScriptRoot 'host.py') | Out-Null

$chromeManifest = [ordered]@{
    name = $name
    description = 'Media Grabber companion'
    path = $launcher
    type = 'stdio'
    allowed_origins = @('chrome-extension://fiobiginnlmmgbnijjdimhnocnhmehff/')
}
$firefoxManifest = [ordered]@{
    name = $name
    description = 'Media Grabber companion'
    path = $launcher
    type = 'stdio'
    allowed_extensions = @('mediagrab@elo0008.github.io')
}
$utf8NoBom = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($chromeManifestPath, ($chromeManifest | ConvertTo-Json), $utf8NoBom)
[IO.File]::WriteAllText($firefoxManifestPath, ($firefoxManifest | ConvertTo-Json), $utf8NoBom)

foreach ($entry in @(
    @{ Key = $chromeKey; Path = $chromeManifestPath },
    @{ Key = $firefoxKey; Path = $firefoxManifestPath }
)) {
    if (-not (Test-Path -LiteralPath $entry.Key)) {
        New-Item -Path $entry.Key -Force | Out-Null
    }
    Set-Item -LiteralPath $entry.Key -Value $entry.Path
}
Write-Host "Registered $chromeManifestPath (Chrome) and $firefoxManifestPath (Firefox) for this Windows user."
