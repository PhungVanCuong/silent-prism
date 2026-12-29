@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion

cd /d "%~dp0"
echo ====================================================================
echo  WIPE AI FREE — PUSH CODE ^& TU DONG BUILD EXTENSION + .APK (GITHUB RELEASES)
echo ====================================================================
echo.

echo [1/4] Dong bo ma nguon Extension sang android-app/app/src/main/assets/ext ...
node "scripts\sync-to-android.mjs"
if errorlevel 1 (
    echo [LOI] Dong bo that bai!
    pause
    exit /b 1
)

echo.
echo [2/4] Quet bao mat API Key (AIza / AQ.) truoc khi commit ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$hits = Get-ChildItem -Recurse -File -Force . | Where-Object { $_.FullName -notmatch '\\(\.git|tools|node_modules|dist-apk)\\' -and $_.Name -notmatch '\.(png|jpg|jpeg|woff2|apk|zip|keystore|jks)$' } | ForEach-Object { Select-String -Path $_.FullName -Pattern '(AIza[0-9A-Za-z_\-]{20,}|AQ\.[0-9A-Za-z_\-]{18,})' -AllMatches -ErrorAction SilentlyContinue }; if ($hits) { Write-Host '[CANH BAO] Phat hien chuoi giong API Key:' -ForegroundColor Red; $hits | ForEach-Object { Write-Host ($_.Path + ':' + $_.LineNumber) }; exit 2 } else { Write-Host 'OK - Khong phat hien API Key bi lo.' -ForegroundColor Green }"
if errorlevel 1 (
    echo [DUNG] Hay go bo API Key truoc khi push len GitHub!
    pause
    exit /b 1
)

echo.
set /p "COMMIT_MSG=Nhap loi nhan commit (Enter de dung mac dinh): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=chore: update Android app and trigger APK build"

echo.
echo [3/4] git add ^& git commit ...
git add .
git commit -m "%COMMIT_MSG%"
if errorlevel 1 (
    echo [INFO] Khong co thay doi moi de commit hoac da commit san.
)

echo.
echo [4/4] git push -u origin main ...
git push -u origin main
if errorlevel 1 (
    echo [LOI] git push that bai! Vui long kiem tra mang hoac dang nhap GitHub.
    pause
    exit /b 1
)

echo.
echo ====================================================================
echo  PUSH THANH CONG! GitHub Actions dang tu dong build file .APK:
echo  - Tai APK truc tiep : https://github.com/PhungVanCuong/silent-prism/releases/latest
echo  - Theo doi build    : https://github.com/PhungVanCuong/silent-prism/actions
echo ====================================================================
pause
