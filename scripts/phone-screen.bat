@echo off
rem Shows the USB phone's screen on this PC (screen only: phones block apps from capturing call audio).
rem Needs tools\platform-tools (adb) and tools\scrcpy-win64-v5.1 (see README, "Calling with a USB phone").
rem Use the same adb as Sellora, so the two do not fight over the connection.
set "ROOT=%~dp0.."
set "ADB=%ROOT%\tools\platform-tools\adb.exe"
"%ROOT%\tools\scrcpy-win64-v5.1\scrcpy.exe" --window-title "My phone" --stay-awake --no-audio %*
if errorlevel 1 pause
