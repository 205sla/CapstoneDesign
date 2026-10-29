$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$sourceRelative = 'Saved/AI/Sessions/4146D248-4F45-948A-B86E-E1AEF60BCA88/Agents/entity-75bd3a816db0c23fa89a3358ce4df98c/CurrentState.json'
$sourcePath = Join-Path $projectRoot $sourceRelative
$outputDir = Join-Path $PSScriptRoot 'actual-json'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$preserved = Join-Path $outputDir 'CurrentState.source.json'
if (-not (Test-Path -LiteralPath $preserved)) { Copy-Item -LiteralPath $sourcePath -Destination $preserved }
$state = Get-Content -Raw -LiteralPath $preserved | ConvertFrom-Json

$retrieval = [ordered]@{
    active_scope_ids = $state.active_scope_ids
    model_context = [ordered]@{
        related_episodes = @($state.model_context.related_episodes | ForEach-Object {
            [ordered]@{ episode_id = $_.episode_id; scope_ids = $_.scope_ids }
        })
    }
}
$episode = $state.action_episodes | Where-Object { $_.episode_id -eq 'experience:49' }
$bridgeChange = $episode.changes | Where-Object { $_.after.metadata.kind -eq 'bridge' }
if (-not $episode -or -not $bridgeChange) { throw 'Expected source evidence is missing.' }
$stateFields = @('property.bBridgeDeployed', 'component.BridgeMesh.visible', 'component.BridgeMesh.collision')
$beforeState = [ordered]@{}
$afterState = [ordered]@{}
foreach ($field in $stateFields) {
    $beforeState[$field] = $bridgeChange.before.state.$field
    $afterState[$field] = $bridgeChange.after.state.$field
}
$changeEvidence = [ordered]@{
    action_episodes = @([ordered]@{
        episode_id = $episode.episode_id
        scope_ids = $episode.scope_ids
        target_metadata = $episode.target_metadata
        action = [ordered]@{ action = $episode.action.action }
        action_result = [ordered]@{ outcome = $episode.action_result.outcome; reason = $episode.action_result.reason }
        changes = @([ordered]@{
            entity_id = $bridgeChange.entity_id
            before = [ordered]@{ state = $beforeState }
            after = [ordered]@{ state = $afterState }
        })
    })
}

function Render-JsonEvidence($Data, [string]$Stem, [string]$Title, [string]$Subtitle, [string]$Caption, [string]$Limit, [string]$Highlight) {
    $json = $Data | ConvertTo-Json -Depth 20
    [IO.File]::WriteAllText((Join-Path $outputDir ($Stem + '.json')), $json, [Text.UTF8Encoding]::new($false))
    $lines = $json -split '\r?\n'
    $width = 1800
    $lineHeight = 31
    $height = 210 + $lines.Count * $lineHeight + 150
    $bitmap = [Drawing.Bitmap]::new($width, $height)
    $g = [Drawing.Graphics]::FromImage($bitmap)
    $g.Clear([Drawing.Color]::FromArgb(246,248,251))
    $g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $titleFont = [Drawing.Font]::new('Malgun Gothic', 32, [Drawing.FontStyle]::Bold, [Drawing.GraphicsUnit]::Pixel)
    $labelFont = [Drawing.Font]::new('Malgun Gothic', 22, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
    $codeFont = [Drawing.Font]::new('Consolas', 25, [Drawing.FontStyle]::Regular, [Drawing.GraphicsUnit]::Pixel)
    $dark = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(20,35,55))
    $muted = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(78,91,111))
    $code = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(220,229,241))
    $numbers = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(115,135,155))
    $panel = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(21,30,43))
    $highlightBrush = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(33,72,79))
    $g.DrawString($Title,$titleFont,$dark,48,26)
    $g.DrawString($Subtitle,$labelFont,$muted,48,78)
    $g.DrawString('CurrentState.json | 실제 저장 파일 발췌 · 비표시 필드/항목 생략 · 값 변경 없음',$labelFont,$muted,48,120)
    $g.FillRectangle($panel,36,170,$width-72,$lines.Count*$lineHeight+30)
    for ($i=0; $i -lt $lines.Count; $i++) {
        $y=185+$i*$lineHeight
        if ($lines[$i] -match $Highlight) { $g.FillRectangle($highlightBrush,110,$y-1,$width-162,$lineHeight) }
        $g.DrawString(($i+1).ToString('00'),$codeFont,$numbers,55,$y)
        $g.DrawString($lines[$i],$codeFont,$code,122,$y)
    }
    $footer = 220+$lines.Count*$lineHeight
    $g.DrawString($Caption,$labelFont,$dark,48,$footer)
    $g.DrawString($Limit,$labelFont,$muted,48,$footer+36)
    $g.DrawString('출처: session 4146D248-4F45-948A-B86E-E1AEF60BCA88 / agent CurrentState.json',$labelFont,$muted,48,$footer+72)
    $bitmap.Save((Join-Path $outputDir ($Stem+'.png')),[Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bitmap.Dispose()
    foreach($item in @($titleFont,$labelFont,$codeFont,$dark,$muted,$code,$numbers,$panel,$highlightBrush)) { $item.Dispose() }
}

Render-JsonEvidence $retrieval '01-cross-room-retrieval' '실제 JSON ①  두 번째 방에서 첫 번째 방 경험 검색' '현재 관찰 범위는 Stage_02, 선택된 관련 경험에는 Stage_01 기록이 포함됨' '확인: 방을 이동해도 이전 경험이 유지되며, 관련 경험 검색 결과에 다시 포함된다.' '범위: 검색 결과 확인이며, 모델의 활용 효과나 문 개방 규칙 학습을 입증하지 않는다.' 'Stage_01|Stage_02|related_episodes'
Render-JsonEvidence $changeEvidence '02-lever-bridge-experience' '실제 JSON ②  갈색 레버 조작과 다리 변화 기록' '같은 행동 경험 안에 조작 대상·수락 결과·다리의 이전/이후 상태를 저장' '확인: 다리 생성 False → True, 표시 false → true, 충돌 NoCollision → QueryAndPhysics.' '범위: 고정 순서 시험의 관찰 기록이며, 인과관계 확정이나 자율 클리어 성과는 아니다.' 'brown|accepted|before|after|bBridgeDeployed|BridgeMesh'

$manifest = [ordered]@{
    source = $sourceRelative
    sha256 = (Get-FileHash -LiteralPath $preserved -Algorithm SHA256).Hash
    saved_source_modified = (Get-Item -LiteralPath $sourcePath).LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
    session_id = $state.session_id
    note = 'Images render selected real JSON fields. They are not Unreal Editor screenshots. Line numbers belong to excerpts, not original file.'
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputDir 'provenance.json') -Encoding utf8
Get-ChildItem -LiteralPath $outputDir | Select-Object Name,Length
