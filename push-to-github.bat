@echo off
setlocal
title SocialBoost AI - push to GitHub
cd /d "%~dp0"

set "GH_USER=youssefalmeldeen"
set "REPO=socialboost-ai"
set "SAFE="

where git >nul 2>nul
if errorlevel 1 goto nogit
if not exist "app\build.gradle" goto wrongfolder

rem After the first push there is nothing to set up on GitHub.
if exist ".git" goto ready

echo.
echo This uploads the project to https://github.com/%GH_USER%/%REPO%
echo.
echo First create an EMPTY repository with that name.
echo Leave "Add README", ".gitignore" and "license" off.
echo The page opens now. Come back here after you create it.
echo If you already created it, close the page and continue.
start "" "https://github.com/new?name=%REPO%"
pause

:ready
rem Drives that were moved between computers need this.
git config --global --get-all safe.directory | findstr /x /c:"*" >nul 2>nul
if errorlevel 1 set "SAFE=-c safe.directory=*"

if not exist ".git" git %SAFE% init
git %SAFE% config core.longpaths true
git %SAFE% config user.name >nul 2>nul
if errorlevel 1 git %SAFE% config user.name "%GH_USER%"
git %SAFE% config user.email >nul 2>nul
if errorlevel 1 git %SAFE% config user.email "%GH_USER%@users.noreply.github.com"

git %SAFE% add -A
git %SAFE% diff --cached --quiet
if errorlevel 1 git %SAFE% commit -m "SocialBoost AI"
git %SAFE% branch -M main

git %SAFE% remote get-url origin >nul 2>nul
if errorlevel 1 goto addremote
git %SAFE% remote set-url origin "https://github.com/%GH_USER%/%REPO%.git"
goto push
:addremote
git %SAFE% remote add origin "https://github.com/%GH_USER%/%REPO%.git"

:push
rem Bring in changes made on the GitHub website first, such as the build file.
git %SAFE% ls-remote --exit-code --heads origin main >nul 2>nul
if errorlevel 1 goto send
git %SAFE% pull --rebase origin main
if errorlevel 1 goto failed
:send
git %SAFE% push -u origin main
if errorlevel 1 goto failed

echo.
echo Done. GitHub is building the APK now. It takes a few minutes.
echo When the build is green, the APK is on the Releases page.
start "" "https://github.com/%GH_USER%/%REPO%/actions"
pause
exit /b 0

:failed
echo.
echo The push didn't go through. Usual reasons:
echo   1. The repository doesn't exist yet, or has a different name.
echo   2. You are signed in to GitHub with another account.
echo   3. There is no internet connection.
echo Nothing on GitHub was overwritten.
pause
exit /b 1

:nogit
echo Git isn't installed. Get it from https://git-scm.com/download/win
echo Then run this file again.
pause
exit /b 1

:wrongfolder
echo Run this file from inside the project folder, next to the "app" folder.
pause
exit /b 1
