@echo off
setlocal
pushd "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Instale o Python para iniciar o app com acesso a camera.
  pause
  exit /b 1
)
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8765/"
echo Mantenha esta janela aberta durante o treino. Pressione Ctrl+C para encerrar.
py -3 -m http.server 8765 --bind 127.0.0.1
pause
