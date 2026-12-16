// Run from the project root with node tools/voice-ab.mjs (Chrome + esbuild).
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

// Render the production audio modules unchanged.
const distinct = process.argv.includes('--distinct');
const english = process.argv.includes('--english');
const bundle = await build({
  entryPoints: ['tools/voice-ab-browser.js'], bundle: true, write: false,
  define: { DISTINCT_VOICES: JSON.stringify(distinct), ENGLISH_PREVIEW: JSON.stringify(english) },
});
const dir = english ? 'exports/english-tone' : process.argv.includes('--gender') ? 'exports/voice-gender' : 'exports/voice-auto';
mkdirSync(dir,{recursive:true});
const token = '/'+randomUUID();
const done = Promise.withResolvers();
const server = createServer(async (req,res)=>{
  if(req.url!==token) {res.writeHead(404).end();return;}
  if(req.method==='GET'){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end('<script>'+bundle.outputFiles[0].text+'</script>');
    return;
  }
  const chunks=[];
  for await (const chunk of req) chunks.push(chunk);
  const data=Buffer.concat(chunks);
  res.end('ok');
  const id=req.headers['x-preview'];
  if(id==='error') done.reject(Error(data.toString()));
  else if(id==='done') {writeFileSync(dir+(distinct?'/voices-distinct.json':'/timing.json'),data);done.resolve();}
  else if(distinct ? id==='voices-distinct' : /^(phrases|dialogue|voices)$/.test(id)){
    writeFileSync(dir+'/'+id+'.wav',data);
    console.log(id,((data.length-44)/48000).toFixed(2),'seconds');
  }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const chrome=spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless','--no-first-run','--disable-background-networking','--disable-extensions',
   '--user-data-dir='+mkdtempSync(join(tmpdir(),'npc-ab-')),
   'http://127.0.0.1:'+server.address().port+token],{windowsHide:true,stdio:['ignore','ignore','inherit']});
chrome.on('error',done.reject);
chrome.on('exit',code=>done.reject(Error('Chrome exited '+code)));
const timeout=setTimeout(()=>done.reject(Error('Preview timed out')),90000);
try {await done.promise;} finally {clearTimeout(timeout); chrome.kill();server.close();server.closeAllConnections();}
