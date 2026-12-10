<#
.SYNOPSIS
  Start FastAPI backend on 127.0.0.1:8000 wired to XAMPP MySQL as primary storage.
#>
param(
    [string]$MysqlHost = "127.0.0.1",
    [int]$MysqlPort = 3306,
    [string]$MysqlUser = "root",
    [string]$MysqlPassword = "",
    [string]$MysqlDatabase = "jansetu_grievance",
    [int]$ApiPort = 8000,
    [switch]$Production,
    [int]$Workers = 1
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$PythonExe = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"

$env:DB_BACKEND = "mysql"
$env:MYSQL_HOST = $MysqlHost
$env:MYSQL_PORT = "$MysqlPort"
$env:MYSQL_USER = $MysqlUser
$env:MYSQL_PASSWORD = $MysqlPassword
$env:MYSQL_DATABASE = $MysqlDatabase

if ($Production) {
    $env:APP_ENV = "production"
    if ($Workers -lt 2) { $Workers = 4 }
    Write-Host "Starting JanSetu FastAPI [PRODUCTION, $Workers workers] on http://127.0.0.1:$ApiPort..." -ForegroundColor Green
    Set-Location $RepoRoot
    & $PythonExe -m uvicorn backend.main:app --host 127.0.0.1 --port $ApiPort --workers $Workers
} else {
    Write-Host "Starting JanSetu FastAPI [DEV] on http://127.0.0.1:$ApiPort (Primary DB: MySQL $MysqlHost`:$MysqlPort/$MysqlDatabase)..." -ForegroundColor Cyan
    Set-Location $RepoRoot
    & $PythonExe -m uvicorn backend.main:app --host 127.0.0.1 --port $ApiPort --reload
}
