@echo off
title Odoo FastERP - Servidor Nativo C# Multihilo
if not exist "%~dp0FastErpServer.exe" (
    call "%~dp0build-server.bat"
)
if exist "%~dp0FastErpServer.exe" (
    "%~dp0FastErpServer.exe" --port 8068
) else (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Port 8068
)
pause
