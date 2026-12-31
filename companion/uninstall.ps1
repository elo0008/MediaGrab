$ErrorActionPreference = 'Stop'
$name = 'com.media_grabber.host'
$registrations = @(
    @{
        Key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$name"
        Path = (Join-Path $PSScriptRoot "$name.json")
    },
    @{
        Key = "HKCU:\Software\Mozilla\NativeMessagingHosts\$name"
        Path = (Join-Path $PSScriptRoot "$name.firefox.json")
    }
)
foreach ($entry in $registrations) {
    if (Test-Path -LiteralPath $entry.Key) {
        if ((Get-Item -LiteralPath $entry.Key).GetValue('') -ne $entry.Path) {
            throw "The registration at $($entry.Key) belongs to another installation."
        }
        Remove-Item -LiteralPath $entry.Key
    }
    if (Test-Path -LiteralPath $entry.Path) {
        Remove-Item -LiteralPath $entry.Path
    }
}
Write-Host 'Companion registration removed for Chrome and Firefox.'
