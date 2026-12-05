# Compila Tailwind -> style.css (sin Node). Uso: .\build.ps1
Set-Location $PSScriptRoot
& .\vendor\tailwindcss.exe -c .\tailwind.config.js -i .\src\input.css -o .\style.css --minify
