# Known, synthetic Korean fixtures only. No microphone recording or cloud TTS.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speechDir = Join-Path (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path 'Saved\GPTLiveDemo\speech'
New-Item -ItemType Directory -Path $speechDir -Force | Out-Null
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice = $speaker.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'ko-KR' } | Select-Object -First 1
    if (!$voice) { throw 'A local Korean SAPI voice is required.' }
    $speaker.SelectVoice($voice.VoiceInfo.Name)
    $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(24000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
    # Unicode escapes keep Windows PowerShell 5.1 source-encoding independent.
    $fixtures = @{
        greeting = '\uc548\ub155\ud558\uc138\uc694. \uac19\uc774 \uac8c\uc784\ud558\uc790.'
        hello = '\ucf58\uc194\uc5d0 \uc548\ub155\ud558\uc138\uc694\ub77c\uace0 \uc801\uc5b4 \uc918.'
        test123 = '\ud654\uba74\uc5d0 \ud14c\uc2a4\ud2b8 123\uc774\ub77c\uace0 \ucd9c\ub825\ud574 \uc918.'
        ready = '\uc774\ubc88\uc5d0\ub294 \uc900\ube44 \uc644\ub8cc\ub77c\uace0 \uc801\uc5b4 \uc918.'
    }
    foreach ($entry in $fixtures.GetEnumerator()) {
        $text = [regex]::Unescape($entry.Value)
        $speaker.SetOutputToWaveFile((Join-Path $speechDir ($entry.Key + '.wav')), $format)
        $speaker.Speak($text)
        $speaker.SetOutputToNull()
        Write-Output ('Created synthetic speech: ' + $entry.Key)
    }
} finally { $speaker.Dispose() }
