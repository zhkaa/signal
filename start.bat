@echo off
rem Запуск Signal на Windows двойным кликом.
rem Первый запуск: ставит зависимости и готовит базу. Дальше — просто запускает сайт.
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>&1 || (echo [!] Установите Node.js 22+ с https://nodejs.org & pause & exit /b 1)
if not exist .env (copy .env.example .env >nul & echo [!] Создан .env — заполните DATABASE_URL и SESSION_SECRET и запустите снова. & pause & exit /b 1)

if not exist node_modules (call npm install || goto fail)
call npm run setup || goto fail

start "" http://localhost:3000
call npm run dev
exit /b 0

:fail
echo [!] Ошибка — прочитайте сообщение выше.
pause
exit /b 1
