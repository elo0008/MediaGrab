$ErrorActionPreference = 'Stop'
$name = 'com.media_grabber.host'
$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
$manifestPath = Join-Path $PSScriptRoot "$name.json"
if (Test-Path -LiteralPath $key) {
    if ((Get-Item -LiteralPath $key).GetValue('') -ne $manifestPath) {
        throw 'The registration belongs to another installation.'
    }
    Remove-Item -LiteralPath $key
}
if (Test-Path -LiteralPath $manifestPath) {
    Remove-Item -LiteralPath $manifestPath
}
Write-Host 'Companion registration removed.'
