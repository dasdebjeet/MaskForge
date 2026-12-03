@echo off
setlocal

echo ========================================
echo       maskforge Remote Branch Cleanup
echo ========================================
echo.

git fetch origin --prune
if errorlevel 1 (
    echo ERROR: Could not fetch remote branches.
    exit /b 1
)

echo Branches selected for deletion:
echo.

for /f "delims=" %%B in ('git for-each-ref --format="%%(refname:strip=3)" refs/remotes/origin') do (
    if /i not "%%B"=="HEAD" if /i not "%%B"=="main" if /i not "%%B"=="development" if /i not "%%B"=="gh-pages" (
        echo   %%B
    )
)

echo.
set /p confirm=Type DELETE to confirm remote cleanup:

if /i not "%confirm%"=="DELETE" (
    echo Cleanup cancelled. No remote branches were deleted.
    exit /b 0
)

echo.
for /f "delims=" %%B in ('git for-each-ref --format="%%(refname:strip=3)" refs/remotes/origin') do (
    if /i not "%%B"=="HEAD" if /i not "%%B"=="main" if /i not "%%B"=="development" if /i not "%%B"=="gh-pages" (
        echo Deleting %%B...
        git push origin --delete "%%B"
        if errorlevel 1 echo WARNING: Could not delete %%B. Review the error above.
    )
)

echo.
echo Refreshing remote branch list...
git fetch origin --prune
echo.
echo Remaining remote branches:
git branch -r

echo.
echo Cleanup finished.
endlocal
