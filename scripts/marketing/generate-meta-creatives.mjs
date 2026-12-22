import sharp from 'sharp';
import {mkdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const out='output/meta-ads-maroc';
const cards=[
['rappelbeauty-dashboard-pc-reel.webp','Pilotez votre institut','Votre activité en un coup d’œil'],
['rappelbeauty-agenda-pc-complet-2200x1270.webp','Simplifiez vos rendez-vous','Agenda et planning centralisés'],
['rappelbeauty-clientes-pc-reel.webp','Retrouvez vos clientes','Fiches et historique au même endroit'],
['rappelbeauty-caisse-pc-reel.webp','Maîtrisez votre caisse','Encaissements et suivi de votre activité'],
['rappelbeauty-fidelite-pc-reel.webp','Fidélisez vos clientes','Programmes de fidélité et suivi'],
['rappelbeauty-analytics-pc-reel.webp','15 jours d’essai gratuit','470 DH/mois · Sans carte bancaire']];
const esc=s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
await mkdir(out,{recursive:true});
const stories=[];
for(const [i,[file,title,subtitle]] of cards.entries()){
 for(const portrait of [false,true]){
 const w=1080,h=portrait?1920:1080,y=portrait?590:320,fh=portrait?760:570;
 const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="#FCF8F5"/><rect width="1080" height="'+(portrait?490:280)+'" fill="#551C38"/><g font-family="Arial,sans-serif"><text x="64" y="90" font-size="34" font-weight="bold" fill="#E9CBA5">RAPPEL BEAUTY</text><text x="64" y="'+(portrait?245:170)+'" font-size="48" font-weight="bold" fill="white">'+esc(title)+'</text><text x="64" y="'+(portrait?325:230)+'" font-size="28" fill="white">'+esc(subtitle)+'</text><text x="64" y="'+(portrait?1480:970)+'" font-size="34" font-weight="bold" fill="#551C38">470 DH/mois · 15 jours gratuits</text><text x="64" y="'+(portrait?1550:1020)+'" font-size="26" fill="#551C38">rappelbeauty.com/professionnel/</text></g></svg>');
 const shot=await sharp(path.join('public/site',file)).resize(952,fh,{fit:'contain',background:'#FFFFFF'}).png().toBuffer();
 const dest=path.join(out,(portrait?'story-':'carousel-')+String(i+1).padStart(2,'0')+'.png');
 await sharp(svg).composite([{input:shot,left:64,top:y}]).png().toFile(dest);
 if(portrait)stories.push(dest);
 }}
const args=['-y','-filter_complex_threads','1'];for(const f of stories)args.push('-loop','1','-t','3.5','-i',f);
const filter=stories.map((_,i)=>'['+i+':v]fps=30,format=yuv420p,setsar=1[v'+i+']').join(';')+';'+stories.map((_,i)=>'[v'+i+']').join('')+'concat=n=6:v=1:a=0[out]';
const result=spawnSync('ffmpeg',[...args,'-filter_complex',filter,'-map','[out]','-c:v','libx264','-threads','2','-movflags','+faststart',path.join(out,'rappel-beauty-reels-21s.mp4')],{stdio:'inherit'});
await writeFile(path.join(out,'manifest.json'),JSON.stringify({cards:cards.map(c=>c[0]),videoGenerated:result.status===0},null,2));
if(result.status!==0)console.warn('FFmpeg unavailable or failed; PNG files generated.');
