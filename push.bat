@echo off
REM Posts a lead CSV to the CRM straight from the command line.
REM
REM Usage:  push "C:\path\to\leads.csv" [extra options]
REM
REM Checks first and sends nothing until you confirm.
REM Any extra options are passed straight through to push.js, so you can do:
REM
REM   push "leads.csv" --set cProject=prestige
REM   push "leads.csv" --exclude "already-in-crm.csv"
REM   push "leads.csv" --limit 1
REM
cd /d "%~dp0"
if "%~1"=="" (
  echo.
  echo  Usage: push "C:\path\to\leads.csv" [options]
  echo.
  echo  Drag a CSV onto this file, or pass the path.
  echo  It shows a report first, then asks before posting anything.
  echo.
  echo  Common options:
  echo    --set cProject=prestige      fill a column the sheet does not have
  echo    --exclude already-in-crm.csv skip leads already in the CRM
  echo    --limit 1                    send only the first row, as a test
  echo.
  pause
  exit /b 1
)
echo.
echo  === STEP 1: checking the file (nothing is sent yet) ===
echo.
node push.js %*
if errorlevel 1 goto done
echo.
echo  === STEP 2: posting ===
echo.
node push.js %* --post
:done
echo.
pause
