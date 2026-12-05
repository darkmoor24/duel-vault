@echo off
title Servidor Yu-Gi-Oh! LP Counter
cd /d "%~dp0"
echo ========================================================
echo    Iniciando Servidor Local para Yu-Gi-Oh! LP Counter
echo ========================================================
powershell -ExecutionPolicy Bypass -File "%~dp0servidor.ps1"
pause
