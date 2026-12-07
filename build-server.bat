@echo off
set CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" (
    echo No se encontro csc.exe en %CSC%
    exit /b 1
)
"%CSC%" /nologo /optimize+ /target:exe /out:"%~dp0FastErpServer.exe" /reference:System.Web.Extensions.dll "%~dp0FastErpServer.cs"
if %errorlevel% neq 0 (
    echo ERROR compilando FastErpServer.exe
    exit /b %errorlevel%
)
echo Compilado correctamente: FastErpServer.exe
