@echo off
chcp 65001 >nul
setlocal

cd /d "%~dp0"
echo [1/3] Dong bo ma nguon Extension vao Android assets ...
node "scripts\sync-to-android.mjs"
if errorlevel 1 exit /b 1

echo [2/3] Kiem tra Gradle & Java ...
where gradle >nul 2>nul
if errorlevel 1 (
    echo [THONG BAO] May tinh chua cai Gradle tren PATH.
    echo Hay chay push-github.bat de GitHub Actions tu dong build file .APK mien phi!
    pause
    exit /b 1
)

echo [3/3] Build APK (assembleRelease -> tu dong fallback Debug Keystore neu chua co release.keystore) ...
cd /d "%~dp0android-app"
gradle assembleRelease --no-daemon
if errorlevel 1 exit /b 1

if not exist "%~dp0dist-apk" mkdir "%~dp0dist-apk"
copy /Y "app\build\outputs\apk\release\*.apk" "%~dp0dist-apk\wipe-gemini-latest.apk" >nul
echo.
echo [OK] Da xuat file APK tai: %~dp0dist-apk\wipe-gemini-latest.apk
pause
