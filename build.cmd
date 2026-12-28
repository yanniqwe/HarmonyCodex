@echo off
setlocal
if "%~1"=="" (
 echo Drag the matching original .hap onto build.cmd.
 pause
 exit /b 2
)
python -I -B -X utf8 "%~dp0adapt.py" "%~f1" -o "%~dp0dist"
set "result=%errorlevel%"
pause
exit /b %result%
