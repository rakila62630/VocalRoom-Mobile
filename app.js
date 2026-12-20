const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const n=document.createElement(tag); if(cls)n.className=cls; if(text!==undefined)n.textContent=text; return n; };
let noticeTimer;
function notice(text){$('notice').textContent=text;$('notice').style.display='block';clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').style.display='none',4500)}
function clock(t){t=Math.max(0,Math.floor(t||0));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')}
const database = new Promise((resolve,reject)=>{
  const r=indexedDB.open('vocal-room-mobile',1);
  r.onupgradeneeded=()=>{r.result.createObjectStore('songs',{keyPath:'id'});r.result.createObjectStore('plays',{keyPath:'id'})};
  r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});
async function store(name,method,value){
  const db=await database;
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(name,method==='getAll'?'readonly':'readwrite');
    const request=tx.objectStore(name)[method](...(value===undefined?[]:[value]));
    tx.oncomplete=()=>resolve(request.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });
}
let songs=[], selected=null, songUrl=null;
async function load(){
  try{songs=await store('songs','getAll');renderSongs()}catch(e){notice('端末の保存領域を開けませんでした')}
}
function renderSongs(){
  const list=$('songs'), q=$('search').value.toLowerCase();list.replaceChildren();$('count').textContent=songs.length+' 曲';
  const shown=songs.filter(s=>(s.title+' '+s.artist).toLowerCase().includes(q));
  if(!shown.length){list.append(el('div','empty',q?'一致する曲がありません':'PC から転送した .vocalroom ファイルを読み込んでください'));return}
  for(const s of shown){
    const row=el('div','song'), info=el('div','info'), button=el('button','primary','プレイ');
    info.append(el('div','name',s.title),el('small','',[s.artist,clock(s.duration)].filter(Boolean).join(' · ')));
    button.onclick=()=>openPlayer(s);row.append(el('div','art','♫'),info,button);list.append(row);
  }
}
$('search').oninput=renderSongs;
$('import').onchange=async e=>{
  for(const file of e.target.files){
    try{
      const s=JSON.parse(await file.text());
      if(s.format!=='vocal-room-song'||s.version!==1||typeof s.id!=='string'||typeof s.title!=='string'||!Number.isFinite(s.duration)||!Array.isArray(s.reference)||!Array.isArray(s.lyrics)||typeof s.audio!=='string')throw Error('対応していないファイルです');
      const bytes=atob(s.audio), data=new Uint8Array(bytes.length);
      for(let i=0;i<bytes.length;i++)data[i]=bytes.charCodeAt(i);
      const song={id:s.id,title:s.title,artist:String(s.artist||''),duration:s.duration,lyrics:s.lyrics,reference:s.reference,audio:new Blob([data],{type:'audio/mpeg'})};
      await store('songs','put',song);notice('曲を保存しました');
    }catch(err){notice('読み込み失敗 · '+err.message)}
  }
  e.target.value='';load();
};
function metrics(r){
  const box=el('div','metrics');
  for(const [label,v] of [['音程',r.pitch+'点'],['リズム',r.rhythm+'点'],['表現',r.expression+'点'],['ビブラート',r.vibrato+'区間'],['しゃくり',r.scoop+'区間'],['こぶし',r.kobushi+'区間']])
    box.append(el('span','metric',label+' '+v));
  return box;
}
async function loadHistory(){
  const list=$('plays');list.replaceChildren();
  try{
    const plays=(await store('plays','getAll')).sort((a,b)=>b.created-a.created);
    if(!plays.length){list.append(el('div','empty','採点履歴はまだありません'));return}
    for(const r of plays){const row=el('div','play'),info=el('div','info');info.append(el('div','name',r.title),el('small','',new Date(r.created).toLocaleString('ja-JP')),metrics(r));row.append(info,el('div','points',r.total+' 点'));list.append(row)}
  }catch{notice('履歴を読み込めませんでした')}
}
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('nav button').forEach(n=>n.classList.toggle('active',n===b));
  $('library').hidden=b.dataset.page!=='library';$('history').hidden=b.dataset.page!=='history';
  if(b.dataset.page==='history')loadHistory();else load();
});
$('backup').onclick=async()=>{
  try{
    const blob=new Blob([JSON.stringify(await store('plays','getAll'),null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='vocal-room-history.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{notice('履歴を保存できませんでした')}
};
let installPrompt=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e});
$('install').onclick=async()=>{if(installPrompt){try{await installPrompt.prompt();installPrompt=null}catch{$('help').showModal()}}else $('help').showModal()};
$('closeHelp').onclick=()=>$('help').close();
if(matchMedia('(display-mode: standalone)').matches||navigator.standalone)$('install').hidden=true;
if('serviceWorker' in navigator&&isSecureContext)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));

const audio=$('audio'),player=$('player');
let stream=null,ctx=null,analyser=null,timer=null,samples=[],singing=false,preview=false;
function openPlayer(s){
  selected=s;songUrl=URL.createObjectURL(s.audio);audio.src=songUrl;
  $('songTitle').textContent=s.title;$('duration').textContent=clock(s.duration);$('elapsed').textContent='0:00';
  $('status').textContent='待機中';$('currentLine').textContent='準備ができたら歌いましょう';$('nextLine').textContent='';$('result').hidden=true;player.showModal();
}
function release(){
  clearInterval(timer);timer=null;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;
  if(ctx)ctx.close().catch(()=>{});ctx=null;analyser=null;
}
function stop(){
  singing=false;preview=false;audio.pause();release();$('start').disabled=false;$('finish').disabled=true;$('preview').disabled=false;$('preview').textContent='伴奏を試聴';
}
$('close').onclick=()=>player.close();
player.onclose=()=>{stop();audio.removeAttribute('src');audio.load();if(songUrl)URL.revokeObjectURL(songUrl);songUrl=null};
function sample(){
  if(!singing||!analyser||audio.paused)return;
  const raw=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(raw);
  let rms=0;for(const x of raw)rms+=x*x;rms=Math.sqrt(rms/raw.length);
  let f=0;
  if(rms>.002){
    const rate=ctx.sampleRate/2,n=raw.length/2,x=new Float32Array(n);
    for(let i=0;i<n;i++)x[i]=(raw[2*i]+raw[2*i+1])*.5;
    const lo=Math.floor(rate/1000),hi=Math.min(Math.floor(rate/65),Math.floor(n/2)-1),c=new Float32Array(hi+1);
    let best=0;
    for(let lag=lo;lag<=hi;lag++){
      let a=0,b=0,d=0;for(let i=0;i<n-lag;i++){a+=x[i]*x[i+lag];b+=x[i]*x[i];d+=x[i+lag]*x[i+lag]}
      c[lag]=a/Math.sqrt(b*d+1e-12);best=Math.max(best,c[lag]);
    }
    for(let lag=lo+1;lag<hi;lag++)if(c[lag]>=Math.max(.65,best*.92)&&c[lag]>=c[lag-1]&&c[lag]>c[lag+1]){f=rate/lag;break}
  }
  samples.push({t:audio.currentTime,f,v:rms});
}
function mean(a){return a.length?a.reduce((s,v)=>s+v,0)/a.length:0}
function std(a){const m=mean(a);return Math.sqrt(mean(a.map(v=>(v-m)**2)))}
function calculate(ref,input,duration){
  const errors=[],levels=[],times=[],pitches=[];
  const eligible=Math.max(1,ref.filter(r=>r[1]>0).length);
  for(const s of input){
    if(!ref.length||s.t<0||s.t>duration)continue;
    let lo=0,hi=ref.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(ref[mid][0]<s.t)lo=mid+1;else hi=mid}
    const r=ref[lo];
    if(r[1]>0&&s.f>=65&&s.f<=1000&&s.v>.002){
      errors.push(Math.abs(1200*Math.log2(s.f/r[1])));levels.push(s.v);times.push(s.t);pitches.push(69+12*Math.log2(s.f/440));
    }
  }
  const coverage=Math.min(1,errors.length/eligible);
  const pitch=Math.round(100*mean(errors.map(v=>Math.exp(-v/65)))*Math.min(1,coverage/.65));
  let vibrato=0,scoop=0,kobushi=0;
  for(let i=5;i<pitches.length;i++){
    if(times[i]-times[i-5]>.55)continue;
    const w=pitches.slice(i-5,i+1),d=w.slice(1).map((v,j)=>v-w[j]);
    const changes=d.slice(1).filter((v,j)=>Math.sign(v)!==Math.sign(d[j])).length;
    if(std(w)>.12&&std(w)<.85&&changes>=2)vibrato++;
    if(Math.abs(w[5]-w[0])>.5&&Math.abs(w[5]-w[0])<3&&mean(d.map(Math.abs))<1.2)scoop++;
    if(Math.max(...w)-Math.min(...w)>1.5&&changes>=2)kobushi++;
  }
  const expression=levels.length?Math.min(100,Math.round(25+Math.min(45,std(levels)/(mean(levels)+1e-6)*35)+Math.min(30,(vibrato+scoop+kobushi)/Math.max(1,pitches.length)*90))):0;
  const rhythm=Math.round(100*coverage),total=Math.round(pitch*.6+rhythm*.25+expression*.15);
  return {pitch,rhythm,expression,vibrato,scoop,kobushi,total};
}
$('start').onclick=async()=>{
  stop();$('start').disabled=true;
  try{
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error('HTTPS で開いてください');
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
    ctx=new AudioContext();await ctx.resume();analyser=ctx.createAnalyser();analyser.fftSize=2048;ctx.createMediaStreamSource(stream).connect(analyser);
    samples=[];audio.currentTime=0;singing=true;await audio.play();timer=setInterval(sample,80);
    $('status').textContent='歌唱中';$('finish').disabled=false;$('preview').disabled=true;$('result').hidden=true;
  }catch(e){stop();$('status').textContent='待機中';notice('開始できませんでした · '+e.message)}
};
async function finish(){
  if(!singing)return;
  const result=calculate(selected.reference,samples,selected.duration);stop();
  const play={...result,id:crypto.randomUUID(),song_id:selected.id,title:selected.title,created:Date.now()};
  try{
    await store('plays','put',play);$('result').replaceChildren(el('div','points',result.total+' 点'),metrics(result),el('p','hint','履歴に保存しました'));$('result').hidden=false;$('status').textContent='採点完了';
  }catch{notice('採点履歴を保存できませんでした')}
}
$('finish').onclick=finish;
$('preview').onclick=async()=>{
  if(preview){stop();$('status').textContent='待機中';return}
  try{audio.currentTime=0;await audio.play();preview=true;$('preview').textContent='試聴を停止';$('status').textContent='伴奏を試聴中'}catch(e){notice(e.message)}
};
audio.onended=()=>{if(singing)finish();else{stop();$('status').textContent='待機中'}};
audio.ontimeupdate=()=>{
  const t=audio.currentTime;$('elapsed').textContent=clock(t);
  if(!selected)return;
  const i=selected.lyrics.findIndex(l=>t>=l.start&&t<l.end);
  if(i>=0){$('currentLine').textContent=selected.lyrics[i].text;$('nextLine').textContent=selected.lyrics[i+1]?.text||''}
  else{$('currentLine').textContent='♪';$('nextLine').textContent=selected.lyrics.find(l=>l.start>t)?.text||''}
};
load();
