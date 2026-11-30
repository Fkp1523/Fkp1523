$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktopPort = 3010
$appUrl = "http://127.0.0.1:$desktopPort"

function Get-FinanceiroHealth {
  try {
    return Invoke-RestMethod -Uri "$appUrl/api/health" -TimeoutSec 2
  } catch {
    return $null
  }
}

function Test-FinanceiroReady {
  $health = Get-FinanceiroHealth
  return ($health.ok -and $health.database -eq 'connected' -and $health.payoffPlanning)
}

foreach ($candidatePort in 3010..3012) {
  # Durante uma atualização, uma instância antiga pode continuar aberta.
  $desktopPort = $candidatePort
  $appUrl = "http://127.0.0.1:$desktopPort"
  $runningApp = Get-FinanceiroHealth
  if (-not $runningApp.ok -or $runningApp.payoffPlanning) { break }
}

if (-not (Test-FinanceiroReady)) {
  foreach ($serviceName in @('MySQL80', 'MySQL')) {
    try {
      $mysqlService = Get-Service -Name $serviceName -ErrorAction Stop
      if ($mysqlService.Status -ne 'Running') {
        Start-Service -Name $serviceName -ErrorAction Stop
        $mysqlService.WaitForStatus('Running', [TimeSpan]::FromSeconds(20))
      }
      break
    } catch {
      continue
    }
  }
  $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $node) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show('O Node.js não foi encontrado. Instale o Node.js para iniciar o Meu Financeiro.', 'Meu Financeiro') | Out-Null
    exit 1
  }
  $previousPort = $env:PORT
  try {
    $env:PORT = [string]$desktopPort
    Start-Process -FilePath $node.Source -ArgumentList 'server.js' -WorkingDirectory $projectPath -WindowStyle Hidden
  } finally {
    $env:PORT = $previousPort
  }
  $deadline = [DateTime]::UtcNow.AddSeconds(25)
  do {
    Start-Sleep -Seconds 1
    if (Test-FinanceiroReady) { break }
  } while ([DateTime]::UtcNow -lt $deadline)
}

if (Test-FinanceiroReady) {
  $openUrl = $appUrl
  $initialMonthFile = Join-Path $projectPath '.periodo-inicial'
  if (Test-Path -LiteralPath $initialMonthFile) {
    $initialMonth = (Get-Content -LiteralPath $initialMonthFile -Raw).Trim()
    if ($initialMonth -match '^[1-9]\d{3}-(0[1-9]|1[0-2])$') {
      $openUrl = "$appUrl/?mesInicial=$initialMonth"
    }
  }
  Start-Process $openUrl
} else {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show('Não consegui conectar ao MySQL. Confira se o serviço MySQL está iniciado e tente novamente.', 'Meu Financeiro') | Out-Null
  exit 1
}
