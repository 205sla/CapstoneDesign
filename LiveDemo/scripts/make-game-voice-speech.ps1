param([Parameter(Mandatory = $true)][string]$OutputDirectory,
      [string]$FixturesPath = (Join-Path $PSScriptRoot 'game-voice-fixtures.json'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$fixtures = Get-Content -LiteralPath $FixturesPath -Raw -Encoding UTF8 | ConvertFrom-Json
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice = $speaker.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'ko-KR' } | Select-Object -First 1
    if (!$voice) { throw 'A local Korean SAPI voice is required.' }
    $speaker.SelectVoice($voice.VoiceInfo.Name)
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    foreach ($entry in $fixtures.PSObject.Properties) {
        $speaker.SetOutputToWaveFile((Join-Path $OutputDirectory ($entry.Name + '.wav')), $format)
        $speaker.Speak($entry.Value)
        $speaker.SetOutputToNull()
    }
    Write-Output 'Created synthetic Korean gameplay fixtures (PCM16 mono 24 kHz).'
} finally { $speaker.Dispose() }
