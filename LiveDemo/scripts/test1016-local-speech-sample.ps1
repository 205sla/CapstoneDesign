param([Parameter(Mandatory=$true)][string]$Text64)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$line=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Text64))
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$memory=New-Object IO.MemoryStream
try {
    $voice.SelectVoice('Microsoft Heami Desktop')
    $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(24000,'Sixteen','Mono')
    $voice.SetOutputToAudioStream($memory,$format)
    $voice.Speak($line)
    if ($memory.Length -lt 1920) {throw 'No full Korean PCM packet.'}
    [Convert]::ToBase64String($memory.ToArray(),0,1920)
} finally {
    $voice.Dispose()
    $memory.Dispose()
}
