param([Parameter(Mandatory = $true)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice = $speaker.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'ko-KR' } | Select-Object -First 1
    if (!$voice) { throw 'A local Korean SAPI voice is required.' }
    $speaker.SelectVoice($voice.VoiceInfo.Name)
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    $questions = [ordered]@{
        map = '지금 맵에 어떤 발판이 있고, 문을 열려면 어떻게 해야 해? 설명만 해 줘.'
        door = '지금 문이 열려 있어, 닫혀 있어? 관측한 현재 상태만 알려 줘.'
    }
    foreach ($entry in $questions.GetEnumerator()) {
        $speaker.SetOutputToWaveFile((Join-Path $OutputDirectory ($entry.Key + '.wav')), $format)
        $speaker.Speak($entry.Value)
        $speaker.SetOutputToNull()
    }
    Write-Output 'Created synthetic Korean map questions (PCM16 mono 24 kHz).'
} finally { $speaker.Dispose() }
