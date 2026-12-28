@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion

cd /d "%~dp0"
echo ================================================================
echo  WIPE GEMINI — DONG BO ANDROID & DAY LEN GITHUB (AUTO BUILD APK)
echo ================================================================
echo.

echo [1/4] Dong bo ma nguon Extension vao android-app/app/src/main/assets/ext ...
node "scripts\sync-to-android.mjs"
if errorlevel 1 (
    echo [LOI] Dong bo that bai! Vui long kiem tra lai.
    pause
    exit /b 1
)

echo.
echo [2/4] Quet bao mat API Key (AIza / AQ.) truoc khi commit ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$hits = git ls-files -o -m --exclude-standard | Where-Object { Test-Path $_ -PathType Leaf } | Where-Object { $_ -notmatch '\.(png|jpg|jpeg|woff2|apk|zip|keystore|jks)$' } | ForEach-Object { Select-String -Path $_ -Pattern '(AIza[0-9A-Za-z_\-]{20,}|AQ\.[0-9A-Za-z_\-]{18,})' -AllMatches -ErrorAction SilentlyContinue }; if ($hits) { Write-Host '[CANH BAO] Phat hien chuoi giong API Key:' -ForegroundColor Red; $hits | ForEach-Object { Write-Host ($_.Path + ':' + $_.LineNumber) }; exit 2 } else { Write-Host 'OK - Khong phat hien API Key bi lo.' -ForegroundColor Green }"
if errorlevel 1 (
    echo [DUNG] Hay go bo API Key ca nhan truoc khi push len GitHub!
    pause
    exit /b 1
)

echo.
set /p "COMMIT_MSG=Nhap loi nhan commit (Enter de dung mac dinh): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=feat: update Wipe Gemini Android app & CI/CD APK release"

echo.
echo [3/4] git add & git commit ...
git add .
git commit -m "%COMMIT_MSG%"
if errorlevel 1 (
    echo [INFO] Khong co thay doi moi de commit hoac da commit san.
)

echo.
echo [4/4] git push origin main ...
git push origin main
if errorlevel 1 (
    echo [LOI] git push that bai! Kiem tra mang hoac quyen GitHub.
    pause
    exit /b 1
)

echo.
echo ================================================================
echo  HOAN TAT! GitHub Actions dang tu dong build file .APK:
echo  - Actions : https://github.com/PhungVanCuong/silent-prism/actions
echo  - Releases: https://github.com/PhungVanCuong/silent-prism/releases/latest
echo  Sau ~2-3 phut, mo link Releases tren dien thoai Android va bam
echo  thang vao wipe-gemini-android-latest.apk de tai va cai ngay!
echo ================================================================
pause
