# Deploy do Syncra Bot no Render (plano gratuito) pela API do Render.
# Cria: banco PostgreSQL "syncra-db" e servico web "syncra-bot" (API + front no mesmo dominio).
$ErrorActionPreference = "Stop"
$key = (Read-Host "Cole sua API Key do Render (rnd_...)").Trim()
$H = @{ Authorization = "Bearer $key"; Accept = "application/json"; "Content-Type" = "application/json" }
$API = "https://api.render.com/v1"
function Chamar($metodo, $rota, $corpo) {
  try {
    if ($corpo) { return Invoke-RestMethod -Method $metodo -Uri "$API$rota" -Headers $H -Body ($corpo | ConvertTo-Json -Depth 10) }
    return Invoke-RestMethod -Method $metodo -Uri "$API$rota" -Headers $H
  } catch {
    $msg = $_.ErrorDetails.Message; if (-not $msg) { $msg = $_.Exception.Message }
    throw "ERRO em $metodo $rota -> $msg"
  }
}
Write-Host "1/5 Conta..." -ForegroundColor Cyan
$owner = (Chamar GET "/owners?limit=1")[0].owner
Write-Host "   workspace: $($owner.name) ($($owner.id))"

Write-Host "2/5 Banco PostgreSQL gratuito..." -ForegroundColor Cyan
$existente = Chamar GET "/postgres?name=syncra-db&limit=1"
if ($existente.Count -gt 0) { $db = $existente[0].postgres; Write-Host "   ja existia: $($db.id)" }
else {
  $db = Chamar POST "/postgres" @{ name="syncra-db"; ownerId=$owner.id; plan="free"; version="16"; region="oregon"; databaseName="syncra"; databaseUser="syncra" }
  Write-Host "   criado: $($db.id)"
}
Write-Host "3/5 Esperando o banco ficar disponivel..." -ForegroundColor Cyan
for ($i=0; $i -lt 60; $i++) { $st = (Chamar GET "/postgres/$($db.id)").status; if ($st -eq "available") { break }; Start-Sleep 10; Write-Host "   status: $st" }
$conn = Chamar GET "/postgres/$($db.id)/connection-info"
$dbUrl = $conn.internalConnectionString

Write-Host "4/5 Servico web syncra-bot..." -ForegroundColor Cyan
$s1 = -join((48..57)+(97..122)|Get-Random -Count 32|%{[char]$_}); $s2 = -join((48..57)+(97..122)|Get-Random -Count 32|%{[char]$_})
$svcExist = Chamar GET "/services?name=syncra-bot&limit=1"
if ($svcExist.Count -gt 0) { $svc = $svcExist[0].service; Write-Host "   ja existia: $($svc.id)" }
else {
  $res = Chamar POST "/services" @{
    type="web_service"; name="syncra-bot"; ownerId=$owner.id
    repo="https://github.com/GabrielCNovaesDev/Syncra"; branch="main"; autoDeploy="yes"
    envVars=@(
      @{key="NODE_VERSION"; value="20"}, @{key="SERVIR_WEB"; value="1"}, @{key="DATABASE_URL"; value=$dbUrl},
      @{key="BETTER_AUTH_SECRET"; value=$s1}, @{key="MERCADOPAGO_WEBHOOK_SECRET"; value=$s2})
    serviceDetails=@{
      runtime="node"; plan="free"; region="oregon"; healthCheckPath="/api/planos"
      envSpecificDetails=@{
        buildCommand="npx --yes pnpm@9.15.0 install --frozen-lockfile && npx --yes pnpm@9.15.0 --filter @syncra/web build"
        startCommand="cd apps/api && ./node_modules/.bin/tsx src/db/migrate.ts && ./node_modules/.bin/tsx src/db/seed.ts && ./node_modules/.bin/tsx src/index.ts"
      }
    }
  }
  $svc = $res.service; Write-Host "   criado: $($svc.id)"
}
$url = $svc.serviceDetails.url
Write-Host "5/5 Acompanhando o deploy (5 a 10 min)..." -ForegroundColor Cyan
for ($i=0; $i -lt 90; $i++) {
  $d = (Chamar GET "/services/$($svc.id)/deploys?limit=1")[0].deploy
  Write-Host "   deploy: $($d.status)"
  if ($d.status -eq "live") { break }
  if ($d.status -match "failed|canceled") { throw "O deploy falhou. Veja os logs em: $($svc.dashboardUrl)" }
  Start-Sleep 15
}
Write-Host ""
Write-Host "PRONTO! Sistema no ar em: $url" -ForegroundColor Green
Write-Host "Painel do Render: $($svc.dashboardUrl)"
