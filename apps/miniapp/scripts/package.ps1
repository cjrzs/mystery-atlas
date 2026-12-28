$ErrorActionPreference = 'Stop'
$miniRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$miniBuild = (Resolve-Path (Join-Path $miniRoot 'dist/weapp')).Path
$miniArchive = Join-Path $miniRoot 'dist/mystery-atlas-weapp.zip'

$miniConfig = Get-Content -LiteralPath (Join-Path $miniRoot 'project.config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$miniConfig.miniprogramRoot = './'
[IO.File]::WriteAllText((Join-Path $miniBuild 'project.config.json'), ($miniConfig | ConvertTo-Json -Depth 10))
Copy-Item -LiteralPath (Join-Path $miniRoot 'src/assets/LICENSE-lucide.txt') -Destination (Join-Path $miniBuild 'LICENSE-lucide.txt')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'package-readme.txt') -Destination (Join-Path $miniBuild 'README.txt')
Compress-Archive -Path (Join-Path $miniBuild '*') -DestinationPath $miniArchive -Force
Write-Output $miniArchive
