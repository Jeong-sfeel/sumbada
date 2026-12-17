# 배포용 압축 파일 만들기 → ..\sumbada_v<번호>.zip (이미 있으면 번호를 올립니다)
# 담는 것: git 이 추적하는 파일만 담고, 그 가운데 .env·data·backups·uploads 안의 파일은 뺍니다 (git ls-files 의 목록에서 뺍니다).
#         아래 순서로 봅니다. ① 저장소 맨 위의 data/·backups/ 아래는 모두 뺍니다 (그 안의 .env.example 도 담지 않아요).
#         ② 경로의 마지막이 아닌 어느 칸이든 (폴더 이름이어도) 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 뺍니다 (uploads/.env.local/.gitkeep 처럼 uploads 안이어도 빠져요).
#         ③ 저장소 맨 위의 uploads 안에서는 .gitkeep 만 담습니다.
#         ④ 마지막 이름이 .env 이거나 .env. 으로 시작하면 대소문자를 가리지 않고 뺍니다. 예외는 하나: 마지막 이름이 정확히 .env.example 인 파일이고 그 앞 칸에 그런 이름이 없을 때.
#         (docs/data/ 나 server/data/ 처럼 더 깊은 곳의 data 폴더에는 ①·③ 이 닿지 않아요.) 뺀 파일이 있으면 오류 출력으로 알립니다.
#         추적하지 않는 파일은 들어가지 않으므로 node_modules·설정으로 이름을 바꾼 데이터 폴더도 추적하지 않는 한 담기지 않습니다.
#         커밋하지 않은 변경이 있어도 작업 트리의 현재 내용을 담습니다 (git add 전의 새 파일은 빠져요).
# 실행: powershell -ExecutionPolicy Bypass -File scripts\make-zip.ps1
# 담길 파일 목록만 보기 (zip 도, 임시 폴더도 만들지 않음): powershell -ExecutionPolicy Bypass -File scripts\make-zip.ps1 -ListOnly
param([switch]$ListOnly)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$parent = Split-Path $root -Parent

function Stop-Here([string]$message) {
  [Console]::Error.WriteLine($message)
  exit 1
}

# git 이 보내는 한글 파일 이름이 깨지지 않게 읽는다 (PowerShell 5.1 의 기본 해석은 UTF-8 이 아님)
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

$git = Get-Command git.exe -ErrorAction SilentlyContinue
if (-not $git) { Stop-Here 'git 이 없어서 압축을 만들지 않았어요. git 을 설치한 뒤 다시 실행해 주세요. (이 스크립트는 git 이 추적하는 파일만 담아요)' }

# git 호출: PowerShell 5.1 은 $ErrorActionPreference='Stop' 일 때 git 이 stderr 에 쓰기만 해도 예외로 끝나므로, 호출하는 동안만 'Continue' 로 바꾸고 종료 코드($script:gitExit)로 판단한다.
$script:gitExit = 0
function Invoke-Git([string[]]$GitArgs) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $git.Source -C $root @GitArgs 2>$null
    $script:gitExit = $LASTEXITCODE
    return $out
  } finally { $ErrorActionPreference = $previous }
}

# 이 폴더가 git 저장소의 맨 위 폴더인지 확인한다 (위 폴더가 저장소여도 그것을 담으면 안 된다)
$top = Invoke-Git @('rev-parse', '--show-toplevel')
if ($script:gitExit -ne 0) { $top = '' }
$topPath = ''
if ($top) { $topPath = (Resolve-Path -LiteralPath ([string]$top).Trim()).Path }
if ($topPath.TrimEnd('\', '/') -ne $root.TrimEnd('\', '/')) {
  Stop-Here 'git 저장소가 아니라서 압축을 만들지 않았어요. 이 스크립트는 git 이 추적하는 파일만 담아요. 저장소(git clone 한 폴더) 안에서 실행해 주세요.'
}

$raw = (Invoke-Git @('ls-files', '-z') | Out-String)
if ($script:gitExit -ne 0) { Stop-Here 'git ls-files 가 실패해서 압축을 만들지 않았어요.' }
# 작업 트리에서 지워졌거나 폴더인 항목(하위 저장소)은 건너뛴다
$files = @($raw -split "`0" | Where-Object { $_.Trim("`r", "`n") -ne '' } | ForEach-Object { $_.Trim("`r", "`n") } | Where-Object { Test-Path -LiteralPath (Join-Path $root $_) -PathType Leaf })
if ($files.Count -eq 0) { Stop-Here '담을 파일이 없어요. (git 이 추적하는 파일이 없어요)' }

# 추적 중이어도 담지 않는 파일. 아래 번호 순서대로 보고, 걸리면 거기서 끝낸다 (그래서 data/·backups/·uploads/ 아래의 .env.example 도 담지 않고, uploads/.env.local/.gitkeep 도 담지 않는다).
#  1) 저장소 맨 위의 data/·backups/ 아래는 모두 뺀다. (docs/data/ 처럼 더 깊은 곳은 해당하지 않는다.)
#  2) 경로의 마지막이 아닌 어느 칸이든 이름이 .env 이거나 .env. 으로 시작하면 (대소문자 구분 없이) 뺀다.
#  3) 저장소 맨 위의 uploads/ 아래는 .gitkeep 만 담는다.
#  4) 마지막 이름이 .env 이거나 .env. 으로 시작하면 (대소문자 구분 없이) 뺀다. 예외는 마지막 이름이 정확히 .env.example 인 파일이고 그 앞 칸에 그런 이름이 없을 때 하나.
function Test-EnvName([string]$name) {
  return ($name -ieq '.env' -or $name.StartsWith('.env.', [StringComparison]::OrdinalIgnoreCase))
}
function Test-NeverPack([string]$path) {
  $parts = $path.Split('/')
  $leaf = $parts[$parts.Length - 1]
  if ($path.StartsWith('data/', [StringComparison]::OrdinalIgnoreCase) -or $path.StartsWith('backups/', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  for ($i = 0; $i -lt $parts.Length - 1; $i++) { if (Test-EnvName $parts[$i]) { return $true } }
  if ($path.StartsWith('uploads/', [StringComparison]::OrdinalIgnoreCase)) { return ($leaf -cne '.gitkeep') }
  if ($leaf -ceq '.env.example') { return $false }
  return (Test-EnvName $leaf)
}
$held = @($files | Where-Object { Test-NeverPack $_ })
$files = @($files | Where-Object { -not (Test-NeverPack $_) })
if ($files.Count -eq 0) { Stop-Here '담을 파일이 없어요. (추적 중인 파일이 모두 .env·data·backups·uploads 안의 파일이에요)' }

# 커밋하지 않은 변경 (추적 파일만 본다). 목록 출력과 섞이지 않게 오류 출력으로 알린다.
$changed = @(Invoke-Git @('status', '--porcelain', '--untracked-files=no') | Where-Object { $_ })
if ($changed.Count -gt 0) { [Console]::Error.WriteLine("알림: 커밋하지 않은 변경 $($changed.Count)건이 있어요. 작업 트리의 현재 내용을 담아요.") }
if ($held.Count -gt 0) { [Console]::Error.WriteLine("알림: 추적 중이지만 담지 않은 파일 $($held.Count)개: $($held -join ', ')") }

if ($ListOnly) {
  # 목록만 내고 끝낸다 (저장소 밖에 아무것도 쓰지 않음)
  foreach ($f in $files) { [Console]::Out.WriteLine($f) }
  [Console]::Error.WriteLine("담길 파일 $($files.Count)개 (zip 은 만들지 않았어요)")
  exit 0
}

# 가장 큰 번호 + 1 (옛 번호를 지웠어도 빈 번호를 다시 쓰지 않음)
$nums = @(Get-ChildItem $parent -Filter 'sumbada_v*.zip' -File | ForEach-Object { if ($_.Name -match '^sumbada_v(\d+)\.zip$') { [int]$Matches[1] } })
$n = 1 + (($nums + 0) | Measure-Object -Maximum).Maximum
$zip = Join-Path $parent "sumbada_v$n.zip"

$stage = Join-Path ([IO.Path]::GetTempPath()) ('sumbada-zip-' + [Guid]::NewGuid().ToString('N'))
$dest = Join-Path $stage 'sumbada'
New-Item -ItemType Directory -Force $dest | Out-Null
try {
  foreach ($f in $files) {
    $to = Join-Path $dest $f
    New-Item -ItemType Directory -Force (Split-Path $to -Parent) | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $f) -Destination $to -Force
  }

  $tmpZip = Join-Path $stage 'sumbada.zip'
  # Windows 에 들어 있는 bsdtar 만 쓴다 (PATH 앞쪽의 GNU tar 는 zip 을 만들지 못해요)
  $tar = Join-Path $env:SystemRoot 'System32\tar.exe'
  if (Test-Path -LiteralPath $tar) {
    # tar(bsdtar)는 zip 안 경로를 / 로 저장해서 맥·리눅스에서도 제대로 풀립니다.
    Push-Location $stage
    try { & $tar -a -c -f 'sumbada.zip' 'sumbada'; if ($LASTEXITCODE -ne 0) { throw "tar 실패 ($LASTEXITCODE)" } } finally { Pop-Location }
  } else {
    Compress-Archive -Path $dest -DestinationPath $tmpZip
  }
  Move-Item $tmpZip $zip
} finally {
  Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
}
$size = [Math]::Round((Get-Item $zip).Length / 1KB)
Write-Host "만들었어요: $zip ($size KB, 파일 $($files.Count)개)"
