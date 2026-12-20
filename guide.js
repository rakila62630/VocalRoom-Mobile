(() => {
  const names = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'];
  const midi = f => 69 + 12 * Math.log2(f / 440);
  const noteName = n => names[((Math.round(n)%12)+12)%12] + (Math.floor(Math.round(n)/12)-1);
  const clamp = (n,a,b) => Math.max(a,Math.min(b,n));

  function makeNotes(reference) {
    const notes=[];
    for (const row of reference || []) {
      const [t,f] = row;
      if (!Number.isFinite(t) || !(f >= 65 && f <= 1000)) continue;
      const pitch=Math.round(midi(f)), last=notes[notes.length-1];
      if (last && last.pitch===pitch && t-last.end<=.045) last.end=t+.08;
      else notes.push({start:t,end:t+.08,pitch});
    }
    return notes;
  }

  function lyricProgress(line,t) {
    const fallback=clamp((t-line.start)/Math.max(.01,line.end-line.start),0,1);
    if (!Array.isArray(line.words) || !line.words.length || !line.text.length) return fallback;
    let cursor=0, progress=0;
    for (const word of line.words) {
      const text=String(word.text || '').trim();
      if (!text) continue;
      const pos=line.text.indexOf(text,cursor);
      if (pos<0 || !Number.isFinite(word.start) || !Number.isFinite(word.end)) return fallback;
      if (t>=word.start) {
        const part=clamp((t-word.start)/Math.max(.01,word.end-word.start),0,1);
        progress=(pos+text.length*part)/line.text.length;
      }
      cursor=pos+text.length;
    }
    return clamp(progress,0,1);
  }

  class KaraokeGuide {
    constructor(canvas, current, next, label) {
      this.canvas=canvas; this.current=current; this.next=next; this.label=label;
      this.ctx=canvas.getContext('2d'); this.notes=[]; this.lyrics=[]; this.trail=[];
      this.range=null; this.lineIndex=-2; this.frame=0;
    }
    setSong(reference,lyrics) {
      this.notes=makeNotes(reference); this.lyrics=lyrics || []; this.trail=[];
      this.range=null; this.lineIndex=-2;
    }
    setLyrics(lyrics) { this.lyrics=lyrics || []; this.lineIndex=-2; }
    resetPitch() { this.trail=[]; }
    addPitch(t,f) {
      if (f>=65 && f<=1000) this.trail.push({t,pitch:midi(f)});
      if (this.trail.length>100) this.trail.splice(0,this.trail.length-100);
    }
    start(getTime) {
      this.stop();
      const tick=()=>{this.render(getTime());this.frame=requestAnimationFrame(tick)};
      tick();
    }
    stop() { if(this.frame)cancelAnimationFrame(this.frame);this.frame=0; }
    lyricsAt(t) {
      const i=this.lyrics.findIndex(l=>t>=l.start && t<l.end);
      if(i!==this.lineIndex) {
        this.lineIndex=i;
        const line=i>=0?this.lyrics[i]:null;
        const upcoming=i>=0?this.lyrics[i+1]:this.lyrics.find(l=>l.start>t);
        this.current.replaceChildren();
        if(line) {
          const span=document.createElement('span');span.className='lyric-fill';span.textContent=line.text;
          this.current.append(span);
        } else this.current.textContent=upcoming?'♪':'…';
        this.next.textContent=upcoming?.text || '';
      }
      if(i>=0) this.current.firstElementChild?.style.setProperty('--progress',(lyricProgress(this.lyrics[i],t)*100)+'%');
    }
    render(t) {
      if(!Number.isFinite(t))t=0;
      this.lyricsAt(t);
      const canvas=this.canvas, ctx=this.ctx, w=canvas.clientWidth, h=canvas.clientHeight;
      if(!ctx || !w || !h)return;
      const dpr=Math.min(2,window.devicePixelRatio||1);
      if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
        canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      const left=33, right=w-5, head=left+(right-left)*.29, px=(right-left)/7;
      const visible=this.notes.filter(n=>n.end>=t-2.1 && n.start<=t+5.1);
      let low=60, high=72;
      if(visible.length){
        low=Math.min(...visible.map(n=>n.pitch))-2;
        high=Math.max(...visible.map(n=>n.pitch))+2;
        if(high-low<12){const pad=(12-high+low)/2;low-=pad;high+=pad;}
      }
      if(!this.range)this.range=[low,high];
      else {this.range[0]+=(low-this.range[0])*.18;this.range[1]+=(high-this.range[1])*.18;}
      const [bottom,top]=this.range, y=n=>h-10-(n-bottom)/(top-bottom)*(h-20);
      ctx.fillStyle='#161422';ctx.fillRect(0,0,w,h);
      ctx.font='10px system-ui';ctx.textBaseline='middle';
      for(let n=Math.ceil(bottom);n<=Math.floor(top);n++){
        if(n%2!==0 && n%12!==1)continue;
        const yy=y(n);ctx.strokeStyle=n%12===0?'#514463':'#302a3d';
        ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(right,yy);ctx.stroke();
        if(n%12===0){ctx.fillStyle='#a99bbd';ctx.fillText(noteName(n),3,yy);}
      }
      const x=s=>head+(s-t)*px;
      for(const n of visible){
        const a=Math.max(left,x(n.start)), b=Math.min(right,x(n.end)), yy=y(n.pitch);
        if(b<=a)continue;
        ctx.fillStyle=n.end<=t?'#6e5a9b':n.start<=t?'#d3b5ff':'#9779d5';
        ctx.beginPath();
        if(ctx.roundRect)ctx.roundRect(a,yy-4,Math.max(2,b-a-1),8,4);
        else ctx.rect(a,yy-4,Math.max(2,b-a-1),8);
        ctx.fill();
      }
      ctx.save();ctx.beginPath();ctx.rect(left,0,right-left,h);ctx.clip();
      for(const p of this.trail){
        if(p.t<t-1.7 || p.t>t+.1)continue;
        const target=this.notes.find(n=>p.t>=n.start && p.t<n.end);
        ctx.fillStyle=target&&Math.abs(target.pitch-p.pitch)<=.5?'#7cf2b5':'#ffc477';
        ctx.beginPath();ctx.arc(x(p.t),y(p.pitch),2.7,0,Math.PI*2);ctx.fill();
      }
      ctx.restore();
      ctx.strokeStyle='#f7d7a1';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(head,3);ctx.lineTo(head,h-3);ctx.stroke();
      const active=this.notes.find(n=>t>=n.start&&t<n.end);
      const text=active?'目標 '+noteName(active.pitch):'目標 —';
      if(this.label.textContent!==text)this.label.textContent=text;
    }
  }
  window.KaraokeGuide=KaraokeGuide;
})();
