import { DialogueProsody } from '../src/audio/voices/DialogueProsody';
import { Intent as I } from '../src/npc/dialogue/DialogueProtocol';
import { renderStudioVoice } from '../src/audio/voices/physical/renderStudioVoice';
import { CognitiveCore } from '../src/npc/cognition/CognitiveCore';
import { talkStyle } from '../src/npc/dialogue/DialogueEngine';
import { ukSpeechText } from '../src/npc/dialogue/UkrainianMorphology';

const rate=24000;
const send=(id,body)=>fetch(location.href,{method:'POST',headers:{'x-preview':id},body});
const voices=[1,2,3,4,5,6].map(id=>[id,I.InviteFishing,ENGLISH_PREVIEW?'Do you want to go fishing?':'Ходімо на риболовлю?']);
const englishPhrases=[
  [1,I.OfferApple,'Would you like an apple?'],
  [2,I.Answer,'I can wait for you at the house.'],
  [3,I.Answer,'You got it! Good morning!'],
  [4,I.InviteFishing,'Do you want to go fishing?'],
];
const phrases=[
  [8,I.Answer,'Я віднесу кошик.','Хто віднесе кошик?'],
  [8,I.Answer,'Я віднесу кошик.','Ти точно віднесеш кошик?'],
  [8,I.Answer,'Я віднесу кошик.','Що ти віднесеш?'],
  [2,I.Doubt,'Ти в цьому впевнений?'],
  [8,I.Surprise,'Ого! Оце так риба!'],
  [2,I.Complain,'Ну, знову дощ…'],
];
const dialogue=[
  [8,I.InviteFishing,'Слухай, ходімо на риболовлю?'],
  [2,I.Clarify,'Зараз?'],
  [8,I.Answer,'Ага! Поки дощ не почався.'],
  [2,I.Hypothesize,'Ну… Я навіть не знаю.'],
  [8,I.Tease,'А хто вчора спіймав найбільшу рибу?'],
  [2,I.Boast,'Я, звичайно!'],
  [8,I.InviteFishing,'То йдемо?'],
  [2,I.AcceptFishing,'Гаразд, я беру вудки!'],
];
function join(parts){
  const out=new Float32Array(parts.reduce((n,p)=>n+p.length,0));
  let offset=0;
  for(const p of parts){out.set(p,offset);offset+=p.length;}
  return out;
}
const silence=s=>new Float32Array(Math.round(s*rate));
function wav(data){
  const raw=new ArrayBuffer(44+data.length*2), view=new DataView(raw);
  const str=(i,s)=>new Uint8Array(raw,i,s.length).set(new TextEncoder().encode(s));
  str(0,'RIFF');str(8,'WAVEfmt ');str(36,'data');
  for(const [i,x] of [[4,raw.byteLength-8],[16,16],[24,rate],[28,rate*2],[40,data.length*2]])view.setUint32(i,x,true);
  for(const [i,x] of [[20,1],[22,1],[32,2],[34,16]])view.setUint16(i,x,true);
  data.forEach((x,i)=>view.setInt16(44+i*2,Math.round(x*32767),true));
  return raw;
}
// Audition only. Relative pitch (semitones), formant scale, pace multiplier,
// glottal open quotient, breathiness and melodic range for each of the six speakers.
const distinctProfiles=[
  [ 1.45, 1.033, .955, .619, 1.12, 1.02],
  [-2.55, 1.015, .94,  .615, 1.16, .90],
  [ -.65,  .936, 1.04, .544,  .89, 1.01],
  [-1.65,  .969, .99,  .591, 1.03, .91],
  [  .55,  .942, 1.07, .551,  .91, 1.08],
  [ 2.65, 1.069, 1.02, .568,  .97, 1.10],
];
async function render(rows){
  const engine=new DialogueProsody(), clips=[];
  for(const [i,[speaker,intent,text,context]] of rows.entries()){
    const npc=new CognitiveCore(speaker-1);
    const act={version:1,id:i+1,conversation:rows===dialogue?1:i+2,replyTo:i,speaker,listener:10-speaker,intent,
      style:talkStyle(npc.dialogueProfile),voice:npc.speechProfile};
    const d=engine.prepare(act,text,context);
    if(DISTINCT_VOICES){
      const [pitch,resonance,pace,oqBase,breathiness,range]=distinctProfiles[speaker-1];
      d.pitch+=pitch-d.character.pitch;
      Object.assign(d.character,{pitch,resonance,oqBase,breathiness});
      d.speed*=pace;
      d.intonation*=range;
    }
    if(i) clips.push(silence(rows===dialogue?Math.max(.225,d.responseDelay-.045):.65));
    const {buffer}=await renderStudioVoice(ENGLISH_PREVIEW?text:ukSpeechText(text),ENGLISH_PREVIEW?'en':'uk',true,{dialogue:d});
    const pcm=buffer.getChannelData(0);
    let a=pcm.findIndex(x=>Math.abs(x)>.002), b=pcm.findLastIndex(x=>Math.abs(x)>.002);
    if(a<0 || !pcm.every(Number.isFinite))throw Error(text);
    const clip=pcm.slice(Math.max(0,a-360),b+720);
    const rms=Math.sqrt(clip.reduce((s,x)=>s+x*x,0)/clip.length);
    const gain=Math.min(.094/rms,.93/clip.reduce((s,x)=>Math.max(s,Math.abs(x)),0));
    clips.push(clip.map((x,j)=>x*gain*Math.min(1,j/100,(clip.length-1-j)/100)));
  }
  return clips;
}
async function main(){
  const timing=[];
  const tracks=DISTINCT_VOICES?{'voices-distinct':voices}:ENGLISH_PREVIEW?{phrases:englishPhrases,voices}:{phrases,dialogue,voices};
  for(const [name,rows] of Object.entries(tracks)){
    const clips=await render(rows);
    let t=.18;
    clips.forEach((clip,i)=>{
      if(i%2===0) timing.push([name,t,rows[i/2][0],...rows[i/2].slice(2)]);
      t+=clip.length/rate;
    });
    await send(name,wav(join([silence(.18),...clips,silence(.3)])));
  }
  await send('done',JSON.stringify(timing,null,2));
}
main().catch(e=>send('error',String(e)+' '+e.stack));
