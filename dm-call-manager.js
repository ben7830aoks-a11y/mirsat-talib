/* Authenticated one-to-one WebRTC call lifecycle; independent of study-room voice. */
(function () {
'use strict';
if (window.DmCallManager) return;
const ICE={iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}]};
const TIMEOUT=45000; let call=null, bound=false;
const uid=()=>String((window.getCurrentUid&&window.getCurrentUid())||(window.currentUser&&window.currentUser.uid)||'');
const toast=(s,e)=>typeof showToast==='function'?showToast(s,!!e):console.warn('[dm-call]',s);
const id=()=> 'dm_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,9);
async function send(type,c,extra={}) {
 if(!window.VoiceComms||!window.VoiceComms.sendWsWhenReady) throw Error('خدمة الاتصال الفوري غير متاحة؛ تحقق من الخادم.');
 const ok=await window.VoiceComms.sendWsWhenReady(Object.assign({type,callId:c.id,targetUid:c.peer},extra));
 if(!ok) throw Error('تعذر إرسال إشارة الاتصال. تحقق من جلسة الدخول واتصال الخادم.');
}
function timerOff(c){if(c.timer){clearTimeout(c.timer);c.timer=null;}}
function finish(c,notify=true,why='ended'){
 if(!c||call!==c)return;timerOff(c);
 if(notify)send('dm-call:end',c,{reason:why}).catch(()=>{});
 if(c.pc){c.pc.onicecandidate=null;c.pc.ontrack=null;c.pc.onconnectionstatechange=null;try{c.pc.close()}catch(_){}}
 if(c.stream)c.stream.getTracks().forEach(t=>{try{t.stop()}catch(_){}});
 if(c.audio){c.audio.srcObject=null;c.audio.remove();}
 if(c.dialog)c.dialog.remove();call=null;
}
async function media(c){
 if(c.stream)return c.stream;
 if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw Error('المكالمات تتطلب HTTPS ومتصفحاً يدعم الميكروفون.');
 c.stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});return c.stream;
}
async function peer(c){
 if(c.pc)return c.pc;const stream=await media(c),pc=c.pc=new RTCPeerConnection(ICE);
 stream.getTracks().forEach(t=>pc.addTrack(t,stream));
 const audio=c.audio=document.createElement('audio');audio.autoplay=true;audio.playsInline=true;audio.style.cssText='position:fixed;width:1px;height:1px;opacity:0;bottom:0;left:0';document.body.appendChild(audio);
 pc.ontrack=e=>{if(e.streams&&e.streams[0]){audio.srcObject=e.streams[0];audio.play().catch(()=>toast('اضغط الشاشة لتشغيل صوت المكالمة',true));}};
 pc.onicecandidate=e=>{if(e.candidate&&call===c)send('dm-call:ice',c,{candidate:e.candidate.toJSON()}).catch(err=>console.warn('[dm-call] ICE send',err));};
 pc.onconnectionstatechange=()=>{if(call!==c)return;if(pc.connectionState==='connected'){timerOff(c);c.status='connected';toast('تم الاتصال الصوتي بنجاح 🎙️');}else if(pc.connectionState==='failed'){finish(c,true,'connection-failed');toast('فشل الاتصال الصوتي؛ الشبكة قد تمنع WebRTC.',true);}else if(pc.connectionState==='disconnected'){timerOff(c);c.timer=setTimeout(()=>{if(call===c&&pc.connectionState==='disconnected'){finish(c,true,'disconnected');toast('انقطع الاتصال الصوتي.',true);}},12000);}};
 return pc;
}
async function flush(c){if(!c.pc||!c.pc.remoteDescription)return;for(const x of c.ice.splice(0)){try{await c.pc.addIceCandidate(new RTCIceCandidate(x));}catch(e){console.warn('[dm-call] queued ICE',e);}}}
function incomingDialog(c){
 const d=c.dialog=document.createElement('div');d.style.cssText='position:fixed;z-index:99999;inset:0;background:#0009;display:flex;align-items:center;justify-content:center;padding:16px';
 const box=document.createElement('div');box.style.cssText='background:var(--panel,#fff);color:var(--text,#111);border-radius:15px;padding:22px;max-width:340px;width:100%;text-align:center';
 const h=document.createElement('h3');h.textContent='📞 مكالمة صوتية واردة';const p=document.createElement('p');p.textContent=(c.name||'طالب')+' يتصل بك';
 const row=document.createElement('div');row.style.cssText='display:flex;gap:10px;justify-content:center;margin-top:16px';
 const a=document.createElement('button');a.textContent='قبول';a.style.cssText='background:#16a34a;color:white;border:0;border-radius:9px;padding:10px 18px';
 const r=document.createElement('button');r.textContent='رفض';r.style.cssText='background:#dc2626;color:white;border:0;border-radius:9px;padding:10px 18px';
 a.onclick=async()=>{a.disabled=r.disabled=true;timerOff(c);try{await peer(c);await send('dm-call:accept',c);c.status='accepted';d.remove();c.dialog=null;toast('تم قبول المكالمة، جارٍ الاتصال…');}catch(e){finish(c,true,'accept-error');toast(e.message||'تعذر قبول المكالمة',true);}};
 r.onclick=()=>{send('dm-call:reject',c).catch(()=>{});finish(c,false,'rejected');toast('تم رفض المكالمة');};
 row.append(a,r);box.append(h,p,row);d.append(box);
 document.body.append(d);
}
async function receive(m){
 if(!m||!m.type||!m.type.startsWith('dm-call:'))return;
 if(m.type==='dm-call:error'||m.type==='dm-call:offline'){if(call&&(!m.callId||m.callId===call.id)){finish(call,false,'server-error');toast(m.error||'المستخدم غير متصل حالياً',true);}return;}
 if(m.type==='dm-call:ring'){
  if(!m.callId||!m.fromUid||m.fromUid===uid())return;
  if(call){send('dm-call:reject',{id:m.callId,peer:m.fromUid},{reason:'busy'}).catch(()=>{});return;}
  call={id:m.callId,peer:m.fromUid,name:m.fromName||'طالب',incoming:true,status:'ringing',pc:null,stream:null,audio:null,ice:[],timer:null};
  call.timer=setTimeout(()=>{if(call){const c=call;finish(c,true,'no-answer');toast('انتهت مهلة المكالمة الواردة.',true);}},TIMEOUT);incomingDialog(call);return;
 }
 if(!call||m.callId!==call.id||m.fromUid!==call.peer)return;const c=call;
 if(m.type==='dm-call:reject'||m.type==='dm-call:end'){finish(c,false,m.type);toast(m.type==='dm-call:reject'?'رفض الطرف الآخر المكالمة':'أنهى الطرف الآخر المكالمة');return;}
 if(m.type==='dm-call:accept'&&!c.incoming){try{timerOff(c);const pc=await peer(c),offer=await pc.createOffer();await pc.setLocalDescription(offer);await send('dm-call:offer',c,{sdp:pc.localDescription});c.timer=setTimeout(()=>{if(call===c){finish(c,true,'setup-timeout');toast('لم يكتمل الاتصال خلال المهلة.',true);}},TIMEOUT);}catch(e){finish(c,true,'offer-error');toast(e.message||'تعذر إنشاء عرض الاتصال',true);}return;}
 if(m.type==='dm-call:offer'&&c.incoming){try{const pc=await peer(c);await pc.setRemoteDescription(new RTCSessionDescription(m.sdp));const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await send('dm-call:answer',c,{sdp:pc.localDescription});await flush(c);}catch(e){finish(c,true,'answer-error');toast(e.message||'تعذر الرد على الاتصال',true);}return;}
 if(m.type==='dm-call:answer'&&!c.incoming){try{await c.pc.setRemoteDescription(new RTCSessionDescription(m.sdp));await flush(c);}catch(e){finish(c,true,'remote-answer-error');toast(e.message||'تعذر استلام رد الاتصال',true);}return;}
 if(m.type==='dm-call:ice'&&m.candidate){try{if(c.pc&&c.pc.remoteDescription)await c.pc.addIceCandidate(new RTCIceCandidate(m.candidate));else c.ice.push(m.candidate);}catch(e){console.warn('[dm-call] ICE rejected',e);}}
}
async function startCall(target,name){
 const peerUid=String(target||'').trim();if(!uid()){toast('سجّل الدخول أولاً لإجراء مكالمة',true);return false;}if(!peerUid||peerUid===uid()){toast('اختر مستخدماً صالحاً للاتصال',true);return false;}if(call){toast('هناك مكالمة أخرى جارية',true);return false;}
 const c=call={id:id(),peer:peerUid,name:name||'طالب',incoming:false,status:'starting',pc:null,stream:null,audio:null,ice:[],timer:null};
 try{await media(c);await send('dm-call:ring',c);c.status='ringing';c.timer=setTimeout(()=>{if(call===c){finish(c,true,'no-answer');toast('لم يرد الطرف الآخر على المكالمة.',true);}},TIMEOUT);toast('جارٍ رنين الطرف الآخر…');return true;}
 catch(e){finish(c,false,'start-error');toast(e.message||'تعذر بدء المكالمة',true);return false;}
}
function bind(){if(bound||!window.VoiceComms||!window.VoiceComms.onDmCallSignal)return;window.VoiceComms.onDmCallSignal(receive);bound=true;}
window.DmCallManager={startCall,endCall:()=>{if(!call)return false;finish(call,true,'user-ended');toast('تم إنهاء المكالمة');return true;},getState:()=>call?{id:call.id,status:call.status,peer:call.peer}:null};
bind();document.addEventListener('DOMContentLoaded',bind);window.addEventListener('ssp:auth-changed',()=>{if(!uid()&&call)finish(call,false,'signed-out');});
})();