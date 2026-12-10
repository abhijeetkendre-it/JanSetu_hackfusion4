<#
.SYNOPSIS
  Configure XAMPP Apache (port 8080) + build React frontend + prepare MySQL primary DB.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File deploy\xampp\setup_xampp.ps1 -XamppDir C:\xampp -ApachePort 8080
#>
param(
    [string]$XamppDir = "C:\xampp",
    [int]$ApachePort = 8080
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$FrontendDist = (Join-Path $RepoRoot "frontend\dist") -replace "\\", "/"
$TemplatePath = Join-Path $PSScriptRoot "httpd-jansetu.conf"

Write-Host "[1/4] Building React production bundle (frontend/dist)..." -ForegroundColor Cyan
npm --prefix (Join-Path $RepoRoot "frontend") run build
if ($LASTEXITCODE -ne 0) { throw "Frontend Vite build failed." }

if (-not (Test-Path $XamppDir)) {
    Write-Warning "XAMPP directory not found at '$XamppDir'. Install XAMPP first, then re-run with -XamppDir <path>."
    exit 0
}

$HttpdConf = Join-Path $XamppDir "apache\conf\httpd.conf"
$ExtraDir = Join-Path $XamppDir "apache\conf\extra"
$PhpMyAdminDir = (Join-Path $XamppDir "phpMyAdmin") -replace "\\", "/"
$TargetConf = Join-Path $ExtraDir "httpd-jansetu.conf"

if (-not (Test-Path $HttpdConf)) {
    throw "Could not find Apache httpd.conf at $HttpdConf"
}

$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

Write-Host "[2/4] Generating Apache config on port $ApachePort -> $TargetConf (UTF-8 without BOM)" -ForegroundColor Cyan
$confContent = (Get-Content $TemplatePath -Raw) `
    -replace "Listen 8080", "Listen $ApachePort" `
    -replace "<VirtualHost \*:8080>", "<VirtualHost *:$ApachePort>" `
    -replace "__FRONTEND_DIST__", $FrontendDist `
    -replace "__PHPMYADMIN_DIR__", $PhpMyAdminDir
[System.IO.File]::WriteAllText($TargetConf, $confContent, $Utf8NoBom)

Write-Host "[3/4] Enabling mod_proxy, mod_proxy_http, mod_rewrite, mod_headers and Include in httpd.conf..." -ForegroundColor Cyan
$backupPath = "$HttpdConf.bak_jansetu"
if (-not (Test-Path $backupPath)) {
    Copy-Item $HttpdConf $backupPath
}

$httpdText = Get-Content $HttpdConf -Raw
$httpdText = $httpdText -replace "#LoadModule proxy_module modules/mod_proxy.so", "LoadModule proxy_module modules/mod_proxy.so"
$httpdText = $httpdText -replace "#LoadModule proxy_http_module modules/mod_proxy_http.so", "LoadModule proxy_http_module modules/mod_proxy_http.so"
$httpdText = $httpdText -replace "#LoadModule rewrite_module modules/mod_rewrite.so", "LoadModule rewrite_module modules/mod_rewrite.so"
$httpdText = $httpdText -replace "#LoadModule headers_module modules/mod_headers.so", "LoadModule headers_module modules/mod_headers.so"

$includeLine = 'Include conf/extra/httpd-jansetu.conf'
if ($httpdText -notmatch [regex]::Escape($includeLine)) {
    $httpdText = $httpdText.TrimEnd() + "`r`n`r`n# JanSetu Reverse Proxy + SPA`r`n$includeLine`r`n"
}
[System.IO.File]::WriteAllText($HttpdConf, $httpdText, $Utf8NoBom)

Write-Host "[4/4] Done!" -ForegroundColor Green
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. Open XAMPP Control Panel and start MySQL (port 3306) and Apache (port $ApachePort)."
Write-Host "  2. Run: powershell -ExecutionPolicy Bypass -File deploy\xampp\start_backend_mysql.ps1"
Write-Host "  3. Open App:        http://localhost:$ApachePort/"
Write-Host "  4. Open phpMyAdmin: http://localhost:$ApachePort/phpmyadmin  (Database: jansetu_grievance)"
