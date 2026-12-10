@echo off
setlocal EnableExtensions

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

set "PYTHON_EXE=%ROOT_DIR%\backend\.venv\Scripts\python.exe"
set "FRONTEND_DIR=%ROOT_DIR%\frontend"

echo ==================================================
echo   JanSetu - Intelligent Grievance Redressal Portal
echo ==================================================
echo.

if not exist "%PYTHON_EXE%" (
    echo [ERROR] Python virtual environment not found at:
    echo   %PYTHON_EXE%
    echo Please set up backend\.venv before running this script.
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found in PATH. Please install Node.js first.
    pause
    exit /b 1
)

REM 1. Ensure MySQL (port 3306) is running
"%PYTHON_EXE%" -c "import socket,sys; s=socket.socket(); s.settimeout(1); rc=s.connect_ex(('127.0.0.1',3306)); s.close(); sys.exit(0 if rc==0 else 1)" >nul 2>&1
if errorlevel 1 (
    if exist "C:\xampp\mysql\bin\mysqld.exe" (
        echo [1/4] Starting XAMPP MySQL on port 3306...
        start "XAMPP MySQL" /D "C:\xampp" /MIN "C:\xampp\mysql\bin\mysqld.exe" --defaults-file="mysql\bin\my.ini" --standalone
        set /a MYSQL_WAIT=0
        goto wait_mysql
    ) else (
        echo [ERROR] MySQL is not running on 127.0.0.1:3306 and C:\xampp\mysql\bin\mysqld.exe was not found.
        echo Please start MySQL in XAMPP Control Panel and retry.
        pause
        exit /b 1
    )
) else (
    echo [1/4] MySQL already running on port 3306.
    goto mysql_ready
)

:wait_mysql
timeout /t 1 /nobreak >nul
"%PYTHON_EXE%" -c "import socket,sys; s=socket.socket(); s.settimeout(1); rc=s.connect_ex(('127.0.0.1',3306)); s.close(); sys.exit(0 if rc==0 else 1)" >nul 2>&1
if not errorlevel 1 goto mysql_ready
set /a MYSQL_WAIT+=1
if %MYSQL_WAIT% LSS 25 goto wait_mysql
echo [ERROR] XAMPP MySQL did not start on port 3306 in time.
echo Please start MySQL manually in XAMPP Control Panel and retry.
pause
exit /b 1

:mysql_ready
echo       MySQL is ready.

REM 2. Ensure frontend dependencies exist
if not exist "%FRONTEND_DIR%\node_modules" (
    echo [2/4] Installing frontend dependencies...
    pushd "%FRONTEND_DIR%"
    call npm install
    if errorlevel 1 (
        popd
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
    popd
) else (
    echo [2/4] Frontend dependencies found.
)

REM 3. Start FastAPI Backend (port 8000)
echo [3/4] Starting FastAPI Backend on http://127.0.0.1:8000 ...
start "JanSetu Backend (Port 8000)" cmd /k "cd /d "%ROOT_DIR%" && "%PYTHON_EXE%" -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload"

echo       Waiting for backend /api/health...
set /a API_WAIT=0
:wait_api
timeout /t 1 /nobreak >nul
"%PYTHON_EXE%" -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=1).status==200 else 1)" >nul 2>&1
if not errorlevel 1 goto api_ready
set /a API_WAIT+=1
if %API_WAIT% LSS 25 goto wait_api
echo [WARN] Backend is still initializing; opening frontend anyway.
goto api_continue

:api_ready
echo       Backend API is healthy.

:api_continue

REM 4. Start Vite Frontend (port 5173) and open browser
echo [4/4] Starting Vite Frontend on http://localhost:5173 ...
start "JanSetu Frontend (Port 5173)" cmd /k "cd /d "%FRONTEND_DIR%" && npm run dev"

timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo JanSetu is starting!
echo   Website : http://localhost:5173
echo   API Docs: http://127.0.0.1:8000/docs
echo.
echo Close the two launched terminal windows to stop the servers.
endlocal
