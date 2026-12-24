[CmdletBinding()]
param(
    [string]$Url
)

$ErrorActionPreference = "Stop"

$publishDir = Join-Path (Split-Path $PSScriptRoot -Parent) "MediaGrab-publish"
if (-not (Test-Path (Join-Path $publishDir ".git"))) {
    throw "MediaGrab-publish repository not found at: $publishDir"
}

$pageRel = "docs/support/index.html"
$pagePath = Join-Path $publishDir $pageRel
if (-not (Test-Path $pagePath)) {
    throw "Support page not found at: $pagePath"
}

Push-Location $publishDir
try {
    $dirty = git status --porcelain
    if ($dirty) {
        throw "MediaGrab-publish has uncommitted changes. Commit or clean them before running this script."
    }

    git fetch origin main | Out-Null
    $ahead = [int](git rev-list --count "origin/main..HEAD").Trim()
    if ($ahead -gt 0) {
        throw "STOPPED: MediaGrab-publish has $ahead unpushed commit(s) waiting on main. Push or resolve those first so unapproved work is not pushed."
    }

    $currentHtml = Get-Content -Raw -Encoding UTF8 $pagePath
    $oldUrl = "(not found)"
    if ($currentHtml -match 'id="support-link"\s+href="([^"]+)"') {
        $oldUrl = [System.Net.WebUtility]::HtmlDecode($Matches[1])
    }

    if (-not $Url) {
        $Url = Read-Host "Enter new HTTPS support link"
    }
    $Url = $Url.Trim()

    $uri = $null
    if (-not [System.Uri]::TryCreate($Url, [System.UriKind]::Absolute, [ref]$uri) -or
        $uri.Scheme -ne "https" -or
        -not $uri.Host -or
        $uri.UserInfo -or
        $Url -match '[\s<>''"`]') {
        throw "Invalid URL. Enter a valid https:// URL without spaces, credentials, quotes, or angle brackets."
    }

    $safeUrl = $uri.AbsoluteUri
    Write-Host ""
    Write-Host "Old support link: $oldUrl"
    Write-Host "New support link: $safeUrl"
    Write-Host ""

    $htmlUrl = [System.Net.WebUtility]::HtmlEncode($safeUrl)
    $jsUrl = ($safeUrl | ConvertTo-Json -Compress)

    $newHtml = @"
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="refresh" content="0; url=$htmlUrl">
  <link rel="canonical" href="$htmlUrl">
  <title>Support MediaGrab</title>
  <style>
    body{margin:0;min-height:100vh;display:grid;place-items:center;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#faf9f7;color:#181715;padding:16px}
    main{max-width:420px;width:100%;background:#fff;border:1px solid #e6e2da;border-radius:16px;padding:24px;text-align:center;box-shadow:0 18px 42px -10px rgba(24,23,21,.09)}
    h1{margin:0 0 8px;font-size:18px}
    p{margin:0 0 16px;color:#5c5852}
    a{display:inline-block;padding:10px 16px;border-radius:10px;background:#4f46e5;color:#fff;text-decoration:none;font-weight:600}
    a:hover{background:#4338ca}
  </style>
  <script>window.location.replace($jsUrl);</script>
</head>
<body>
  <main>
    <h1>Support MediaGrab</h1>
    <p>Redirecting you to the MediaGrab support page. If you are not redirected automatically, use the link below.</p>
    <a id="support-link" href="$htmlUrl" rel="noopener noreferrer">Open support page</a>
  </main>
</body>
</html>
"@

    $confirm = Read-Host "Update $pageRel in MediaGrab-publish and push ONLY that page to origin/main? (type YES)"
    if ($confirm -ne "YES") {
        Write-Host "Cancelled. No files were changed and nothing was pushed."
        return
    }

    [System.IO.File]::WriteAllText($pagePath, $newHtml + "`n", [System.Text.UTF8Encoding]::new($false))
    git add -- $pageRel
    $staged = @(git diff --cached --name-only)
    if ($staged.Count -ne 1 -or $staged[0] -ne $pageRel) {
        git reset | Out-Null
        throw "Unexpected staged files detected. Aborting commit and push."
    }

    git commit -m "Update support redirect link"
    $aheadAfter = [int](git rev-list --count "origin/main..HEAD").Trim()
    if ($aheadAfter -ne 1) {
        throw "Expected exactly 1 commit ahead of origin/main, found $aheadAfter. Aborting push."
    }

    git push origin main
    Write-Host "Support link updated and pushed."
}
finally {
    Pop-Location
}
