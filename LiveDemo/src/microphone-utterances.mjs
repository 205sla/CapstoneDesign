// Client-side PCM16 24 kHz turn boundaries; never an automatic speech recognizer.
export class MicrophoneUtterances {
  constructor({ onStart, onEnd, onReject = () => {}, onAudio = () => {}, silenceMs = 800, maxMs = 15000, threshold = 250 }) {
    Object.assign(this, { onStart, onEnd, onReject, onAudio, silenceMs, maxMs, threshold });
    this.cursor = 0; this.serial = 0; this.reset();
  }
  reset() { this.rest = Buffer.alloc(0); this.pre = []; this.active = null; this.quiet = 0; this.blocked = false; }
  push(bytes) {
    this.rest = Buffer.concat([this.rest, bytes]);
    while (this.rest.length >= 960) {
      const frame = this.rest.subarray(0,960); this.rest = this.rest.subarray(960); this.cursor += 20;
      let square = 0; for (let i=0;i<frame.length;i+=2) square += frame.readInt16LE(i) ** 2;
      const loud = Math.sqrt(square / 480) >= this.threshold;
      this.quiet = loud ? 0 : this.quiet + 20;
      if (this.blocked) { if (this.quiet >= this.silenceMs) this.blocked = false; continue; }
      if (!this.active) {
        this.pre.push(Buffer.from(frame)); if(this.pre.length > 12) this.pre.shift();
        if (!loud) continue;
        this.active = { id: null, start_ms: Math.max(0,this.cursor-this.pre.length*20), frames: this.pre, voiced_ms: 20 };
        this.pre = [];
      } else { this.active.frames.push(Buffer.from(frame)); if(loud) this.active.voiced_ms += 20; }
      // A key click must not interrupt speech or withdraw a valid pending task.
      // Retain the onset PCM, but only announce sustained voice activity.
      if(!this.active.id && this.active.voiced_ms>=160) {
        this.active.id=++this.serial;this.onStart({id:this.active.id,start_ms:this.active.start_ms});
      }
      if(this.active.id){
        const sent=this.active.sentFrames??0;
        this.onAudio({id:this.active.id,audio:Buffer.concat(this.active.frames.slice(sent))});
        this.active.sentFrames=this.active.frames.length;
      }
      if (this.cursor - this.active.start_ms >= this.maxMs) {
        this.onReject({id:this.active.id,reason:'utterance_too_long'}); this.active=null; this.blocked=true;
      } else if (this.quiet >= this.silenceMs) {
        const a = this.active; this.active=null;
        if(a.voiced_ms < 160) this.onReject({id:a.id,reason:'speech_too_short'});
        else this.onEnd({id:a.id,start_ms:a.start_ms,end_ms:this.cursor-this.quiet,audio:Buffer.concat(a.frames)});
      }
    }
  }
}
