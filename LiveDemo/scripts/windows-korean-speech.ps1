$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$pcm = [IO.MemoryStream]::new()
try {
    $line = $reader.ReadToEnd()
    $korean = $voice.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'ko' } | Select-Object -First 1
    if (!$korean) { throw 'Korean voice unavailable' }
    $voice.SelectVoice($korean.VoiceInfo.Name)
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(24000, 'Sixteen', 'Mono')
    $voice.SetOutputToAudioStream($pcm, $format)
    $voice.Speak($line)
    $pcm.WriteTo([Console]::OpenStandardOutput())
} finally {
    $voice.Dispose()
    $reader.Dispose()
    $pcm.Dispose()
}
