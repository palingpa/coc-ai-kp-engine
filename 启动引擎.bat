@echo off
chcp 65001 >nul
setlocal EnableExtensions

cd /d "%~dp0"

echo ========================================================
echo   档案局 · CoC 7th AI-KP 桌面跑团引擎
echo ========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 22/24 或以上版本：https://nodejs.org/
    pause
    exit /b 1
)

if not defined PORT set "PORT=3177"

if not exist "node_modules" (
    echo [1/3] 首次运行，正在安装依赖...
    call npm install
    if errorlevel 1 (
        echo [错误] 依赖安装失败，请检查网络连接或 npm 配置。
        pause
        exit /b 1
    )
)

if not exist "packages\server\dist\index.js" goto :need_build
if not exist "packages\web\dist\index.html" goto :need_build
goto :start_server

:need_build
echo [2/3] 检测到尚未构建，正在编译引擎与前端界面...
call npm run build
if errorlevel 1 (
    echo [错误] 项目编译失败，请查看上方报错信息。
    pause
    exit /b 1
)

:start_server
echo [3/3] 正在启动本地引擎服务：http://127.0.0.1:%PORT%
echo.
echo   * 浏览器将在 2 秒后自动打开。
echo   * 游玩期间请勿关闭此窗口；按 Ctrl+C 或关闭窗口即可安全停止服务。
echo   * 你的本地存档保存在 data\engine.sqlite，停止服务不会丢失进度。
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start "" "http://127.0.0.1:%PORT%""

node "packages\server\dist\index.js"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
    echo [提示] 引擎服务已退出（退出码：%EXIT_CODE%）。
    pause
)

endlocal
exit /b %EXIT_CODE%
