# Lokalna gra: build -> (re)start lokalnego serwera w tle -> wybrana strona.
# (telewizor + pad obok siebie, pad z klawiatury).
#   -BezBudowania   pomija budowanie (gdy nic nie zmieniales w kodzie)
#   -Strona dev     zamiast #/test otwiera tryb developera (#/dev)
#   -Okno           gra w osobnym oknie (Chrome / Edge w trybie aplikacji, bez paskow przegladarki)
# Strona pc (uruchom_lokalnie.bat) synchronizuje postep z serwerem rodzinnym przez SSH, gdy jest siec.
param([switch]$BezBudowania, [ValidateSet('test', 'dev', 'pc')][string]$Strona = 'test', [switch]$BezOtwierania,
      [switch]$Okno)

$ErrorActionPreference = 'Stop'
$Port = 8090
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$env:Path = "C:\Program Files\nodejs;$env:USERPROFILE\.local\bin;$env:Path"

if (-not $BezBudowania) {
    Write-Host '== Budowanie' -ForegroundColor Cyan
    & (Join-Path $PSScriptRoot 'buduj_lokalnie.ps1')
}

# stary serwer na tym porcie (tylko node) zatrzymujemy, zeby wystartowal z nowym kodem
$stary = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
foreach ($id in $stary) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $id"
    if ($p -and $p.ProcessName -eq 'node' -and $processInfo.CommandLine -match 'dist-server[\\/]main\.js') {
        Write-Host "== Zatrzymuje stary serwer (PID $id)" -ForegroundColor Cyan
        Stop-Process -Id $id -Force
    } elseif ($p) {
        throw "Port $Port zajmuje inny program: $($p.ProcessName)"
    }
}

Write-Host "== Start serwera na porcie $Port (w tle)" -ForegroundColor Cyan
$serverFile = Join-Path $Root 'dist-server\main.js'
if (-not (Test-Path -LiteralPath $serverFile)) { throw 'Brak zbudowanej gry. Uruchom bez -BezBudowania.' }
$logDir = Join-Path $Root 'staging'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
# serwer rodzinny dla synchronizacji (jak w aktualizuj_serwer.ps1); test i tryb developera bez niej
$env:PARTY_SYNC_SSH = if ($Strona -eq 'pc') { 'root@srv42.mikr.us:10174' } else { '' }
$serverProcess = Start-Process -FilePath (Get-Command node.exe).Source `
    -ArgumentList @(('"' + $serverFile + '"'), '--port', "$Port") `
    -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'local-server.log') `
    -RedirectStandardError (Join-Path $logDir 'local-server-error.log')

$url = "http://localhost:$Port/"
$ready = $false
for ($i = 0; $i -lt 50; $i++) {
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
        if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch { Start-Sleep -Milliseconds 200 }
}

if (-not $ready) { throw "Serwer nie uruchomil sie. Szczegoly: $logDir\local-server-error.log" }
# okno gry: Chrome albo Edge jako aplikacja; osobny profil, wiec okno pamieta swoj rozmiar
# i dzwiek gra od razu (bez klikania w strone)
function ZnajdzPrzegladarke {
    foreach ($exe in @('chrome.exe', 'msedge.exe')) {
        foreach ($klucz in @("HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths\$exe",
                             "HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths\$exe")) {
            $sciezka = (Get-ItemProperty -Path $klucz -ErrorAction SilentlyContinue).'(default)'
            if ($sciezka -and (Test-Path -LiteralPath $sciezka)) { return $sciezka }
        }
    }
    foreach ($sciezka in @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
                           "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
                           "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")) {
        if (Test-Path -LiteralPath $sciezka) { return $sciezka }
    }
    return $null
}

$adres = "http://localhost:$Port/#/$Strona"
$przegladarka = if ($Okno) { ZnajdzPrzegladarke } else { $null }
if ($BezOtwierania) {
    # tylko serwer
} elseif ($przegladarka) {
    $profil = Join-Path $env:LOCALAPPDATA 'TankiTankers\okno-gry'
    Start-Process -FilePath $przegladarka -ArgumentList @(
        "--app=$adres", "--user-data-dir=`"$profil`"", '--window-size=1600,900',
        '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check')
} else {
    if ($Okno) { Write-Host 'Nie ma Chrome ani Edge - otwieram w zwyklej przegladarce.' -ForegroundColor Yellow }
    Start-Process $adres
}
$ip = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias 'Wi-Fi' -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress
Write-Host ''
Write-Host "Otwarte:     $adres" -ForegroundColor Green
if ($Okno) { Write-Host 'Pelny ekran: F11. Postep i gracze: folder data' -ForegroundColor Green }
if ($ip) { Write-Host "TV w domu:   http://${ip}:$Port/tv" -ForegroundColor Green }
