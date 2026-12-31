// Production UI + real Three.js scene; synthetic account, tracks and lyrics only.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';
const desktop=process.env.RHINE_DESKTOP_EXE;
const artistRegression = process.argv.includes('--artist-regression');
const playbackRegression = process.argv.includes('--playback-regression');
const output = artistRegression ? 'artifacts/artist-qa' : playbackRegression ? 'artifacts/playback-regression' : desktop ? 'artifacts/current-native-ux' : 'artifacts/current-ux';
await fs.mkdir(output, {recursive:true});
let server,browser,page,child;
async function recordTransition(name = 'playlist-transition') {
  const cdp=await page.context().newCDPSession(page), frames=[], writes=[];
  const dir=path.resolve(output,name); await fs.mkdir(dir,{recursive:true});
  cdp.on('Page.screencastFrame',event=>{
    const name=String(frames.length).padStart(4,'0')+'.jpg';
    frames.push({file:name,time:event.metadata.timestamp});
    writes.push(fs.writeFile(path.join(dir,name),Buffer.from(event.data,'base64')));
    void cdp.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});
  });
  await cdp.send('Page.startScreencast',{format:'jpeg',quality:85,maxWidth:1440,maxHeight:900,everyNthFrame:1});
  return async()=>{await cdp.send('Page.stopScreencast');await Promise.all(writes);await cdp.detach();
    await fs.writeFile(path.join(dir,'frames.json'),JSON.stringify(frames,null,2));
    await fs.writeFile(path.join(dir,'frames.txt'),frames.map((f,i)=>`file '${f.file}'\nduration ${Math.max(.01,(frames[i+1]?.time??f.time+.08)-f.time)}`).join('\n')+'\n');};
}
if(desktop) {
  child=spawn(path.resolve(desktop),[],{windowsHide:true,stdio:'ignore',env:{...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=9336 --mute-audio',
    WEBVIEW2_USER_DATA_FOLDER:path.resolve(`artifacts/current-native-profile-${process.pid}`),
    RHINE_DESKTOP_DATA_DIR:path.resolve(`artifacts/current-native-data-${process.pid}`)}});
  try {
    for(let i=0;i<100&&!browser;i++) {
      if(child.exitCode!==null)throw Error('Desktop exited before WebView initialization');
      try{browser=await chromium.connectOverCDP('http://127.0.0.1:9336',{timeout:2000});}catch{await new Promise(r=>setTimeout(r,300));}
    }
    if(!browser)throw Error('Desktop debugging connection unavailable');
    for(let i=0;i<100&&!page;i++) {
      page=browser.contexts()[0].pages().find(p=>p.url().includes('desktop=1')&&!/taskbar=1|tray=1/.test(p.url()));
      if(!page)await new Promise(r=>setTimeout(r,300));
    }
    if(!page)throw Error('Desktop main window missing');
  } catch(error) {await browser?.close();child.kill();throw error;}
} else {
  server=await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**/src-tauri/**','**/artifacts/**','**/release/**','**/desktop-runtime/**']}},logLevel:'error'});
  await server.listen();
  browser=await chromium.launch({executablePath:process.env.RHINE_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,args:['--mute-audio','--use-angle=d3d11']});
  page=await browser.newPage({viewport:{width:1280,height:800}});
}
page.setDefaultTimeout(90000);
const errors = [], report = {runtimeChecked:false,scope:desktop?'Windows production WebView2; isolated profile, synthetic data and muted audio':'Real browser WebGL; synthetic account/data, muted, no private library',sizes:[]};
if (playbackRegression) page.on('console', m => {if (m.type()==='error') console.log(m.text().slice(0,500));});
page.on('pageerror',e=>errors.push(e.stack));
await page.addInitScript(()=>{localStorage.setItem('rhine-music-preferences',JSON.stringify({startupOpening:true,reduced:false,sfx:false,theme:'night',quality:'performance'}));});
const silence=Buffer.alloc(44+8000*2*(playbackRegression ? 12 : 180));silence.write('RIFF');silence.writeUInt32LE(silence.length-8,4);silence.write('WAVEfmt ',8);silence.writeUInt32LE(16,16);silence.writeUInt16LE(1,20);silence.writeUInt16LE(1,22);silence.writeUInt32LE(8000,24);silence.writeUInt32LE(16000,28);silence.writeUInt16LE(2,32);silence.writeUInt16LE(16,34);silence.write('data',36);silence.writeUInt32LE(silence.length-44,40);
const tracks = Array.from({length:120},(_,i)=>({id:`netease-${1000+i}`,title:`合成曲目 ${String(i+1).padStart(3,'0')}`,artist:'测试歌手 / 合作歌手',albumId:`album-${i}`,duration:180,format:'在线音频',browserPlayable:true,onlineSource:{provider:'netease',artists:[{name:'测试歌手',id:'101'},{name:'合作歌手',id:'102'}],id:String(1000+i),albumTitle:'合成专辑'}}));
const fixtureLyrics = Array.from({length:20},(_,i)=>`[00:${String(i*3).padStart(2,'0')}.00]合成歌词第 ${i+1} 行 · 用于检查底部渐隐`).join('\n');
const wordLyrics = Array.from({length:20},(_,i)=>{
  const text=['夜色慢慢落在窗前','风带着旋律经过身边','把每个字唱给你听','这一刻让音乐缓缓流动'][i%4];
  if(i===0)return '[0,5400](0,500,0)夜(500,500,0)色(1000,500,0)慢(1500,500,0)慢(2000,500,0)落(2500,500,0)在(3000,600,0)窗(3600,1800,0)前';
  return `[${i*6000},5400]`+Array.from(text).map((word,j,all)=>`(${i*6000+Math.floor(j*5400/all.length)},${Math.floor(5400/all.length)},0)${word}`).join('');
}).join('\n');
const searchTracks=tracks.slice(0,40).map((t,i)=>({...t,id:'netease-'+(9000+i),title:'搜索独立曲目 '+(i+1),onlineSource:{...t.onlineSource,id:String(9000+i)}}));
let releaseDelayed;
const delayedPage = new Promise(resolve => { releaseDelayed=resolve; });
await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url()), p=url.pathname;
  if (p.endsWith('/auth/start')) { await route.fulfill({json:{id:'synthetic-qr',image:'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMjgiIGhlaWdodD0iMTI4Ij48cmVjdCB3aWR0aD0iMTI4IiBoZWlnaHQ9IjEyOCIgc3R5bGU9ImZpbGw6d2hpdGUiLz48L3N2Zz4=',expiresAt:Date.now()+60000}}); return; }
  if(p.includes('/456/') && p.endsWith('/tracks')) { await delayedPage; await route.fulfill({json:{tracks:tracks.slice(0,12),total:12}}).catch(()=>{});return; }
  if(p==='/api/fixture.wav'){await route.fulfill({contentType:'audio/wav',body:silence});return;}
  const offset=Number(url.searchParams.get('offset')) || 0;
  if (p.includes('/artists/')) {
    assert.match(p,/^\/api\/online\/netease\/artists\/10[12]\/songs$/);
    await route.fulfill({json:{tracks:tracks.slice(offset,offset+40),offset,limit:40,total:120,hasMore:offset<80}});
    return;
  }
  const json=p.endsWith('/search')?{provider:'netease',query:'fixture',tracks:searchTracks.slice(offset,offset+20),offset,limit:20,total:40,hasMore:offset===0}:p.includes('/prepare/')?{audioUrl:url.origin+'/api/fixture.wav',duration:180}:p==='/api/library'?{version:1,albums:[],genres:[],roots:[],scan:{running:false},onlineEnabled:true}:
    p==='/api/audio/capabilities'?{decoderAvailable:false,nativeAvailable:false,devices:[]}:
    p.endsWith('/auth/status')?{loggedIn:p.includes('/netease/'),profile:{nickname:'合成测试用户',userId:'12345'}}:
    p.endsWith('/playlist-management')?{session:'synthetic',create:true,rename:true,delete:true,add:true,remove:true}:
    p.endsWith('/playlists')?{playlists:[{id:'123',name:'合成歌单 · 档案测试',trackCount:120,owned:true},{id:'456',name:'延迟歌单',trackCount:12,owned:true}],hasMore:false}:
    p.endsWith('/tracks')?{tracks:p.includes('/456/')?[]:tracks.slice(Number(url.searchParams.get('offset')),Number(url.searchParams.get('offset'))+50),total:p.includes('/456/')?0:120}:
    p.includes('/together')?{session:'test',inRoom:false,active:false,queueIds:[],chat:{connected:false,messages:[]}}:
    p.endsWith('/info')?{track:tracks[0],album:{title:'合成专辑'},lyrics:{original:fixtureLyrics,yrc:wordLyrics}}:
    p.includes('/lyric')?{original:fixtureLyrics}:{};
  await route.fulfill({json}).catch(()=>{});
});
async function checkEqualizer() {
  const button = page.locator('.song-eq-button');
  const modeButton = await page.locator('.lyric-playback-mode').boundingBox();
  const effectsButton = await button.boundingBox();
  assert.ok(Math.abs(modeButton.y - effectsButton.y) < 1 && effectsButton.x > modeButton.x + 100);
  await button.click();
  const effects = page.locator('#song-eq-panel');
  await effects.getByText('清澈人声', {exact:true}).first().click();
  await effects.getByText('WH-1000XM6', {exact:true}).first().click();
  assert.equal(await effects.locator('[data-preset="1"]').getAttribute('aria-pressed'),'true');
  assert.equal(await effects.locator('[data-headphone="xm6"]').getAttribute('aria-pressed'),'true');
  await effects.evaluate(panel => Promise.all(panel.getAnimations({subtree:true}).map(a => a.finished)));
  assert.equal(await effects.locator('[role=switch]').getAttribute('aria-checked'),'true');
  assert.equal(await effects.locator('[data-band]').count(),10);
  const curve = await effects.locator('.eq-curve').getAttribute('d');
  await page.screenshot({path:output+'/equalizer.png'});
  const band = effects.locator('[data-band="3"]');
  await band.press('ArrowUp');
  assert.equal(await band.inputValue(), '-1');
  assert.notEqual(await effects.locator('.eq-curve').getAttribute('d'),curve);
  await effects.locator('[data-preset="0"]').click();
  await effects.locator('[data-preset="-1"]').click();
  assert.equal(await band.inputValue(),'-1');
  await effects.locator('[role=switch]').click();
  await page.keyboard.press('Escape');
  await effects.waitFor({state:'hidden'});
  await button.click();
  assert.equal(await effects.locator('[role=switch]').getAttribute('aria-checked'),'false');
  await effects.locator('.eq-back').click();
  await button.waitFor({state:'visible'});
}

async function checkPlaybackRegression() {
  const title = page.locator('#album-detail-content > h1');
  await page.locator('.open-album').click();
  await page.waitForFunction(() => window.rhineMusic.player.playing);
  const first = await page.evaluate(() => window.rhineMusic.player.currentTrack.id);
  await page.waitForFunction(id => window.rhineMusic.player.currentTrack?.id !== id && window.rhineMusic.player.playing, first);
  await page.waitForFunction(() => window.rhineMusic.selectedAlbum?.tracks[0]?.id === window.rhineMusic.player.currentTrack.id &&
    document.querySelector('#song-view')?.dataset.song === window.rhineMusic.player.currentTrack.id);
  await page.locator('#music-detail[data-transition="open"]').waitFor();
  console.log('Ended event advanced playback and detail', await title.innerText());
  await page.locator('[data-action="cycle-playback-mode"]').click();
  await page.waitForFunction(() => window.rhineMusic.player.playbackMode === 'shuffle');
  await page.evaluate(() => {window.originalRandom = Math.random; Math.random = () => 0.95;});
  await page.waitForFunction(() => Number(window.rhineMusic.player.currentTrack?.id.split('-')[1]) > 1100);
  await page.evaluate(() => {Math.random = window.originalRandom;});
  await page.waitForFunction(() => window.rhineMusic.presentation.phase === 'detail' &&
    document.querySelector('#song-view')?.dataset.song === window.rhineMusic.player.currentTrack.id);
  console.log('Shuffle advanced across playlist pages', await title.innerText());
  await page.locator('#album-detail-content h1 .document-redaction-window').waitFor({state:'detached'});
  await page.waitForTimeout(450);
  await page.screenshot({path:output+'/advanced.png'});
  await page.locator('#album-detail-content [data-playlist-open]').click();
  await page.locator('[data-playlist-detail-track="0"]:enabled').waitFor();
  await page.waitForTimeout(700);
  await page.screenshot({path:output+'/playlist-from-song.png'});
  const playbackId = await page.evaluate(() => window.rhineMusic.player.currentTrack.id);
  await page.locator('#transport-track').click();
  await page.waitForFunction(id => document.querySelector('#song-view')?.dataset.song === id &&
    window.rhineMusic.player.currentTrack.id === id && window.rhineMusic.presentation.menuVisible, playbackId);
  await page.locator('#album-detail-content [data-playlist-open]').click();
  await page.locator('[data-playlist-detail-track="0"]').click();
  await page.locator('#song-view').waitFor();
  await page.locator('[data-action="search"]').first().click();
  assert.equal(await page.locator('#online-search').getAttribute('autocomplete'), 'off');
  await page.locator('#online-search').fill('fixture');
  await page.locator('#online-search').press('Enter');
  await page.locator('[data-online-page="20"]').click();
  const result = page.locator('[data-online-track="netease-9034"]');
  await result.scrollIntoViewIfNeeded();
  const scroll = await page.locator('.music-panel').evaluate(node => node.scrollTop);
  assert.ok(scroll > 0);
  await result.click();
  await page.waitForFunction(() => document.querySelector('#song-view')?.dataset.song === 'netease-9034' && window.rhineMusic.player.playing);
  await page.locator('[data-action="reopen-search"]').click();
  assert.equal(await page.locator('#online-search').inputValue(),'fixture');
  await page.locator('[data-online-track="netease-9034"][aria-pressed=true]').waitFor();
  assert.ok(Math.abs(await page.locator('.music-panel').evaluate(node => node.scrollTop) - scroll) < 2);
  assert.match(await page.locator('.online-search-status').innerText(), /第 2 页/);
  await page.screenshot({path:output+'/restored-search.png'});
  await page.locator('[data-action="close-panel"]').click();
  await page.waitForFunction(() => window.rhineMusic.player.currentTrack?.id !== 'netease-9034' && window.rhineMusic.player.playing);
  await page.waitForFunction(() => document.querySelector('#song-view')?.dataset.song === window.rhineMusic.player.currentTrack.id &&
    window.rhineMusic.selectedAlbum?.tracks[0]?.id === window.rhineMusic.player.currentTrack.id);
  console.log('Search replacement ended and detail resumed the original shuffled queue', await title.innerText());
  await page.waitForFunction(() => window.rhineMusic.presentation.cameraReady);
  await page.locator('#album-detail-content h1 .document-redaction-window').waitFor({state:'detached'});
  await page.screenshot({path:output+'/search-follow.png'});
  await checkEqualizer();
  assert.match(await page.locator('.music-back').innerText(), /返回之前的位置/);
  await page.locator('.music-back').click();
  await page.waitForFunction(() => !!window.rhineMusic.selectedAlbum?.playlistCell);
  await page.locator('[data-action="search"]').first().click();
  await page.locator('[data-search-source="local"]').click();
  assert.equal(await page.locator('#album-search').getAttribute('autocomplete'), 'off');
  await page.locator('#album-search').fill('合成');
  await page.locator('#album-search').clear();
  await page.locator('[data-action="close-panel"]').click();
  const canvas = page.locator('#three-scene canvas').first();
  const size = await canvas.evaluate(c => [c.width, c.height]);
  const before = await page.evaluate(() => ({id:window.rhineMusic.player.currentTrack.id, time:window.rhineMusic.player.currentTime}));
  if (desktop) await page.evaluate(() => window.__TAURI__.core.invoke('desktop_window_action', {action:'minimize'}));
  else await page.evaluate(() => window.dispatchEvent(new CustomEvent('rhine-desktop-visibility', {detail:{hidden:true}})));
  await page.waitForFunction(() => document.querySelector('#three-scene canvas').width <= 4, null, {polling:200, timeout:20000});
  const minimizedSize = await canvas.evaluate(c => [c.width, c.height]);
  if (desktop) await page.evaluate(() => window.__TAURI__.core.invoke('desktop_tray_action', {action:'show'}));
  else await page.evaluate(() => window.dispatchEvent(new CustomEvent('rhine-desktop-visibility', {detail:{hidden:false}})));
  await page.waitForFunction(w => document.querySelector('#three-scene canvas').width === w, size[0]);
  assert.deepEqual(await canvas.evaluate(c => [c.width, c.height]), size);
  await page.waitForFunction(before => window.rhineMusic.player.playing &&
    (window.rhineMusic.player.currentTrack.id !== before.id || window.rhineMusic.player.currentTime > before.time), before);
  assert.deepEqual(errors, []);
  console.log('Passed playlist breadcrumb, search and background buffers', {size, minimizedSize});
}
async function checkArtist() {
  const credits=page.locator('#selection-artist .artist-link');
  assert.deepEqual(await credits.allTextContents(),['测试歌手','合作歌手']);
  const open=page.locator('.artist-scrim[data-transition=open]');
  const scroller=page.locator('.artist-scroll');
  const rows=page.locator('.artist-song');
  const stopRecording=process.env.RHINE_RECORD_ARTIST ? await recordTransition('artist-entry') : undefined;
  await credits.last().click();
  await open.waitFor();
  await rows.first().waitFor();
  assert.equal(await open.locator('h2').innerText(),'合作歌手');
  assert.equal(await open.locator('.artist-count').innerText(),'120 首');
  await page.waitForTimeout(350);
  await page.screenshot({path:output+'/artist.png'});
  await stopRecording?.();
  await page.keyboard.press('Escape');
  await open.waitFor({state:'detached'});
  await credits.first().click();
  await open.waitFor();
  assert.equal(await open.locator('h2').innerText(),'测试歌手');
  const retained = await page.locator('[data-artist-index="9"]').elementHandle();
  await retained.focus();
  await scroller.evaluate(el=>el.scrollTop=52*7);
  await page.locator('[data-artist-index="0"]').waitFor({state:'detached'});
  assert.ok(await retained.evaluate(el=>el.isConnected && document.activeElement===el),'Scrolling keeps overlapping artist buttons and their focus');
  await scroller.evaluate(el=>el.scrollTop=0);
  await page.locator('[data-artist-index="0"]').waitFor({state:'attached'});
  const order = await rows.evaluateAll(nodes=>nodes.map(node=>Number(node.dataset.artistIndex)));
  assert.deepEqual(order,order.map((_,i)=>i),'Reversing scroll keeps keyboard order');
  await scroller.evaluate(el=>el.scrollTop=el.scrollHeight);
  await page.locator('[data-artist-index="40"]').waitFor({state:'attached'});
  assert.ok(await rows.count()<35);
  await scroller.evaluate(el=>el.scrollTop=52*40);
  await page.locator('[data-artist-index="41"]').click();
  await page.locator('[data-action="artist-source"]').waitFor();
  await page.waitForFunction(()=>document.querySelector('#music-detail')?.dataset.transition==='open');
  await page.waitForTimeout(1000);
  assert.match(await page.locator('#album-detail-content h1').innerText(),/042/);
  assert.equal(await page.locator('.detail-artist .artist-link').count(),2);
  await page.screenshot({path:output+'/detail.png'});
  await page.locator('[data-action="artist-source"]').click();
  await open.waitFor();
  assert.ok(await scroller.evaluate(el=>el.scrollTop>=52*39));
  assert.equal(await page.locator('.artist-song[aria-current=true]').getAttribute('data-artist-index'),'41');
  await page.locator('.artist-back').click();
  await open.waitFor({state:'detached'});
  await page.locator('[data-action="playing-next"]').click();
  await page.waitForFunction(()=>window.rhineMusic.player.currentTrack?.id==='netease-1042' && document.querySelector('#album-detail-content h1')?.textContent.includes('043'));
  await page.locator('.detail-artist .artist-link').last().click();
  await open.waitFor();
  assert.equal(await open.locator('h2').innerText(),'合作歌手');
  await page.keyboard.press('Escape');
  await page.locator('.artist-scrim').waitFor({state:'detached'});
  await page.evaluate(()=>{document.querySelector('.detail-artist .artist-link').click();document.querySelector('.artist-back').click();});
  await page.locator('.artist-scrim').waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  console.log('Artist navigation, virtual paging, playback, source and back passed.');
}
async function checkReleaseUX() {
  if (desktop) {
    const toggle=page.locator('[data-action="toggle-taskbar-lyrics"]');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'),'false');
    const lyric=browser.contexts()[0].pages().find(p=>p.url().includes('taskbar=1'));
    await page.waitForTimeout(500);
    assert.equal(await lyric.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),false);
    await toggle.click();
    await page.waitForTimeout(500);
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    assert.equal(await lyric.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),true);
    await page.locator('.music-topnav').screenshot({path:output+'/lyrics-toggle.png'});
    report.lyricsQuickToggle=true;
  }
  for(const viewport of [{width:1280,height:800},{width:1440,height:900},{width:1920,height:1080},{width:1024,height:768}]) {
    await page.setViewportSize(viewport); await page.waitForTimeout(350);
    const geometry=await page.evaluate(()=>{
      const left=s=>document.querySelector(s).getBoundingClientRect().left;
      return {brand:left('.music-identity'),toggle:left('.music-view-toggle'),overview:parseFloat(getComputedStyle(document.querySelector('.overview-heading')).left)};
    });
    assert.ok(Math.abs(geometry.brand-geometry.toggle)<1,JSON.stringify({viewport,geometry}));
    assert.ok(Math.abs(geometry.brand-geometry.overview)<1,JSON.stringify({viewport,geometry}));
    const iconCenters=await page.locator('.music-topnav > .icon-button:visible').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2};}));
    assert.ok(Math.max(...iconCenters.map(p=>p.y))-Math.min(...iconCenters.map(p=>p.y))<1,'Header icons share a center line');
    const distances=iconCenters.slice(1).map((p,i)=>p.x-iconCenters[i].x);
    assert.ok(Math.max(...distances)-Math.min(...distances)<1,'Header navigation icons have equal spacing');
    const baselines=await page.evaluate(()=>{
      const baseline=selector=>{
        const host=document.querySelector(selector), marker=document.createElement('span');
        marker.style.cssText='display:inline-block;width:0;height:0;padding:0;margin:0;vertical-align:baseline';
        host.append(marker);const y=marker.getBoundingClientRect().bottom;marker.remove();return y;
      };
      return {counter:[baseline('#selection-number .selection-number-strip > span'),baseline('.music-counter > div > span')],code:[baseline('#selection-code'),baseline('#selection-code-number .selection-number-strip > span')]};
    });
    for(const [name,values] of Object.entries(baselines)) assert.ok(Math.abs(values[0]-values[1])<1,`${name} text baselines align: ${values}`);
    await page.screenshot({path:`${output}/home-${viewport.width}.png`});
    await page.locator('.open-album').click();
    await page.locator('#song-tab-info').waitFor({state:'visible'});
    await page.waitForTimeout(500);
    const tabs=[];
    for(const tab of ['lyrics','info','together']) {
      if(tab==='together'&&await page.locator('#song-tab-together').count()===0)continue;
      await page.locator(`#song-tab-${tab}`).click(); await page.waitForTimeout(1000);
      if(desktop && viewport.width===1440 && tab==='lyrics') {
        await page.locator('#song-lyrics[data-engine="amll"]').waitFor();
        if(!await page.evaluate(()=>window.rhineMusic.player.playing)) await page.locator('#song-toggle-stop').click();
        await page.waitForFunction(()=>window.rhineMusic.player.playing && window.rhineMusic.player.duration>0);
        await page.locator('#song-view .playback-seek').evaluate(input=>{
          input.value='0'; input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
        });
        const stopRecording=await recordTransition('lyrics-playback');
        const motion=await page.evaluate(async()=>{
          const samples=[], start=performance.now();
          while(performance.now()-start<8000){
            const root=document.querySelector('.amll-lyric-player');
            samples.push({y:root.querySelector('[class*="lyricMainLine"]').closest('[class*="lyricLineWrapper"]').getBoundingClientRect().top,
              time:window.rhineMusic.player.currentTime,
              running:root.getAnimations({subtree:true}).filter(a=>a.playState==='running'&&/word/.test(a.id)).map(a=>a.id),
              all:root.getAnimations({subtree:true}).filter(a=>/emphasize/.test(a.id)).map(a=>({id:a.id,state:a.playState,time:a.currentTime}))});
            await new Promise(resolve=>setTimeout(resolve,100));
          }
          return samples;
        });
        await stopRecording();
        await fs.writeFile(`${output}/native-lyric-motion.json`,JSON.stringify(motion,null,2));
        await page.locator('#song-toggle-stop').click();
        assert.ok(motion.some(s=>s.running.some(id=>id.includes('emphasize'))),'Native playback runs long-note emphasis');
        assert.ok(new Set(motion.map(s=>Math.round(s.y))).size>4,'Native playback scrolls through intermediate positions');
        report.nativeLyricMotion={samples:motion.length,springPositions:new Set(motion.map(s=>Math.round(s.y))).size,longNote:true};
      }
      const geometry=await page.evaluate(()=>{
        const box=s=>document.querySelector(s).getBoundingClientRect().toJSON();
        return {title:box('#album-detail-content > h1'),artist:box('.detail-artist'),play:box('#song-toggle-stop'),add:box('.song-add-playlist'),tabs:box('.song-view-tabs'),heading:box('.song-view-heading'),firstTab:box('#song-tab-info'),font:getComputedStyle(document.querySelector('#album-detail-content > h1')).fontSize};
      });
      assert.ok(geometry.play.right+4<=geometry.add.left,'Playback and add button must not overlap');
      assert.ok(geometry.add.bottom<=geometry.tabs.top,'Actions precede tabs');
      const gaps=[geometry.artist.top-geometry.title.bottom,geometry.heading.top-geometry.artist.bottom,geometry.tabs.top-geometry.heading.bottom];
      assert.ok(Math.max(...gaps)-Math.min(...gaps)<1,`Equal detail row gaps: ${JSON.stringify(gaps)}`);
      const icons=await page.evaluate(()=>[...document.querySelectorAll('.music-topnav svg')].filter(n=>{const b=n.getBoundingClientRect();return b.width&&b.height&&getComputedStyle(n.parentElement).opacity!=='0'&&!n.closest('.mini-playback-below')}).map(n=>{const b=n.getBoundingClientRect();return {id:n.closest('button')?.id||n.closest('button')?.dataset.action,center:b.top+b.height/2}}));
      assert.ok(Math.max(...icons.map(n=>n.center))-Math.min(...icons.map(n=>n.center))<1,`Icon centers: ${JSON.stringify(icons)}`);
      geometry.gaps=gaps;geometry.icons=icons;
      tabs.push(geometry);
      await page.screenshot({path:`${output}/detail-${viewport.width}-${tab}.png`});
    }
    for(const item of tabs.slice(1)) {assert.equal(item.font,tabs[0].font);assert.equal(item.title.height,tabs[0].title.height);assert.equal(item.title.y,tabs[0].title.y);}
    report.sizes.push({viewport,geometry,tabs});
    await page.locator('.music-back').click(); await page.waitForTimeout(1000);
  }
  await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(300);
  // Real wheel events and per-frame observations catch a one-frame old-title return.
  await page.evaluate(()=>{window.titleFrames=[];window.captureTitles=true;const frame=()=>{if(!window.captureTitles)return;const n=document.querySelector('#selection-title');window.titleFrames.push({title:n.getAttribute('aria-label'),rapid:document.querySelector('.music-title-rapid').hidden,faces:[...n.querySelectorAll('.music-title-face')].filter(n=>{const b=n.getBoundingClientRect(),s=n.closest('.music-title-slot').getBoundingClientRect();return getComputedStyle(n.closest('.music-title-slot')).visibility!=='hidden'&&b.top>=s.top-1&&b.top<s.bottom-1;}).map(n=>n.textContent).join(''),counterTop:document.querySelector('#selection-number').getBoundingClientRect().top,numberAnimation:document.querySelector('#selection-code-number').getAnimations({subtree:true}).length});requestAnimationFrame(frame);};frame();});
  await page.mouse.move(400,400);
  for(let i=0;i<6;i++){await page.mouse.wheel(0,120);await page.waitForTimeout(120);}
  await page.waitForTimeout(1100);
  const frames=await page.evaluate(()=>{window.captureTitles=false;return window.titleFrames;});
  assert.ok(new Set(frames.map(f=>f.title)).size>2,'Real wheel changes selection');
  assert.ok(frames.some(f=>f.numberAnimation>0),'SONG number has a live rolling animation');
  assert.ok(Math.max(...frames.map(f=>f.counterTop))-Math.min(...frames.map(f=>f.counterTop))<1,'Counter position stays fixed throughout the animation');
  for(const f of frames)if(f.rapid&&f.title&&f.faces)assert.equal(f.faces,f.title,'Every painted settled title matches the current selection');
  report.wheel=frames;
  for(const number of [18,20]) {
    await page.locator('[data-song-bar="'+(number-1)+'"]').dispatchEvent('click');
    await page.waitForTimeout(650);
    await page.screenshot({path:output+'/number-'+number+'.png'});
  }
  await page.locator('#selection-genre').click();
  await page.locator('[aria-label="歌单歌曲列表"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.playlist-detail-tools').count(),0);
  assert.ok(await page.locator('[data-playlist-detail-track]').count()<40,'Full playlist keeps a bounded visible row pool');
  await page.locator('#album-detail-content').evaluate(n=>n.scrollTop=n.scrollHeight);
  await page.locator('[data-playlist-detail-track="119"]:not([disabled])').waitFor();
  report.continuousPlaylist=true;
  await page.locator('#album-detail-content').evaluate(n=>n.scrollTop=0);
  await page.screenshot({path:`${output}/playlist-detail.png`});
  await page.locator('.music-back').click();await page.waitForTimeout(1000);
  await page.locator('.music-view-toggle').click();await page.waitForTimeout(1500);
  await page.screenshot({path:`${output}/overview.png`});
  const stopRecording=await recordTransition();
  const openedAt=Date.now();
  await page.locator('[data-overview-playlist-open]').filter({hasText:'合成歌单'}).first().click();
  await page.locator('[aria-label="歌单歌曲列表"]').waitFor({state:'visible'});
  assert.ok((await page.locator('#album-detail-content > h1').textContent()).includes('合成歌单'));
  report.overviewOpenMs=await page.evaluate(()=>performance.now()-window.qaActionAt);
  assert.ok(report.overviewOpenMs<2400,`Overview opens promptly: ${report.overviewOpenMs}ms`);
  // Opening a playlist must keep the mini player visible, and the early header
  // mask may finish once but must not restart when extraction settles.
  assert.equal(await page.locator('#mini-playback-below').isVisible(),true);
  assert.ok(await page.locator('.playlist-continuous-row .document-redaction-window').count()>0,'Playlist rows participate in the entrance mask');
  assert.equal(await page.locator('#music-overview').isVisible(),false,'Outgoing overview controls cannot overlap the incoming playlist');
  const header = await page.locator('#album-detail-content > h1').elementHandle();
  await page.waitForTimeout(1800);
  assert.equal(await header.evaluate(n=>n.isConnected),true,'Metadata refresh retains the revealed header');
  assert.equal(await page.locator('#album-detail-content > h1 .document-redaction-window').count(),0);
  await stopRecording();
  await page.locator('.music-topnav').screenshot({path:`${output}/statusbar-playlist.png`});
  report.repeatedPlaylistOpen=[];
  for(let cycle=0;cycle<3;cycle++) {
    await page.locator('.music-back').click();await page.waitForTimeout(1300);
    await page.locator('.music-view-toggle').click();await page.waitForTimeout(1100);
    if(cycle===2)await page.evaluate(()=>{
      window.qaOriginalRAF=requestAnimationFrame;window.qaOriginalCancelRAF=cancelAnimationFrame;
      window.requestAnimationFrame=callback=>setTimeout(()=>callback(performance.now()),100);
      window.cancelAnimationFrame=id=>clearTimeout(id);
    });
    await page.evaluate(()=>{window.miniHiddenFrames=0;window.watchMini=true;const f=()=>{if(!window.watchMini)return;if(document.querySelector('#mini-playback-below').hidden)window.miniHiddenFrames++;requestAnimationFrame(f);};f();});
    const at=Date.now();await page.locator('[data-overview-playlist-open]').filter({hasText:'合成歌单'}).first().click();
    await page.locator('[aria-label="歌单歌曲列表"]').waitFor({state:'visible'});
    const elapsed=await page.evaluate(()=>window.qaPlaylistFrameMs ?? performance.now()-window.qaActionAt);assert.ok(elapsed<2400,`Playlist entrance ${elapsed}ms`);
    // A slow frame must not stretch the text-mask timeline.
    await page.locator('#album-detail-content > h1 .document-redaction-window').waitFor({state:'detached', timeout:2500});
    assert.equal(await page.evaluate(()=>{window.watchMini=false;return window.miniHiddenFrames;}),0,'Mini lyrics stay continuous across archive/overview/playlist');
    report.repeatedPlaylistOpen.push(elapsed);
    if(cycle===2){
      report.lowFrameMaskComplete=true;
      await page.evaluate(()=>{window.requestAnimationFrame=window.qaOriginalRAF;window.cancelAnimationFrame=window.qaOriginalCancelRAF;});
    }
  }
  await page.locator('.music-back').click();await page.waitForTimeout(1300);
  await page.locator('.music-view-toggle').click();await page.waitForTimeout(1100);
  const delayedAt=Date.now();
  await page.locator('[data-overview-playlist-open]').filter({hasText:'延迟歌单'}).first().click();
  await page.locator('[aria-label="歌单歌曲列表"]').waitFor({state:'visible'});
  report.delayedPlaylistShellMs=await page.evaluate(()=>window.qaPlaylistFrameMs ?? performance.now()-window.qaActionAt);
  assert.ok(report.delayedPlaylistShellMs<2400,'Playlist shell does not wait for the network');
  const delayedHeader=await page.locator('#album-detail-content > h1').elementHandle();
  assert.ok(await page.locator('#album-detail-content > h1 .document-redaction-window').count()>0,'Mask starts with initial zoom');
  assert.equal(await page.locator('[data-playlist-detail-track]:disabled').count(),12);
  await page.screenshot({path:`${output}/playlist-entering.png`});
  await page.waitForTimeout(1600);
  assert.equal(await page.locator('#album-detail-content > h1 .document-redaction-window').count(),0);
  releaseDelayed();
  await page.locator('[data-playlist-detail-track="0"]:enabled').waitFor();
  await page.waitForTimeout(400);
  assert.equal(await delayedHeader.evaluate(n=>n.isConnected),true);
  assert.equal(await page.locator('#album-detail-content > h1 .document-redaction-window').count(),0,'Loaded tracks do not restart the mask');
  assert.equal(await page.locator('[data-action^="playlist-detail-"]').count(),0,'Single-page playlists have no paging controls');
  await page.screenshot({path:`${output}/playlist-loaded.png`});
  report.delayedPlaylistMaskOnce=true;
  await page.locator('[data-action="settings"]').first().click();
  const categories=await page.locator('[data-category]').evaluateAll(ns=>ns.map(n=>n.dataset.category));
  report.settingsCategories=categories;
  for(const category of categories) {
    await page.locator(`[data-category="${category}"]`).click();
    assert.equal(await page.locator('.settings-page:visible').count(),1);
    assert.ok(await page.locator(`.settings-page[data-settings-page="${category}"] .panel-section`).count()>0);
    await page.screenshot({path:`${output}/settings-${category}.png`});
  }
  if(desktop) {
    await page.locator('[data-category="desktop"]').click();
    await page.locator('#taskbar-lyrics-enabled').uncheck();
    const lyric=browser.contexts()[0].pages().find(p=>p.url().includes('taskbar=1'));
    assert.ok(lyric);
    await page.waitForTimeout(600);
    assert.equal(await lyric.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),false);
    await page.locator('[data-action="restore-taskbar-lyrics"]').click();
    await page.waitForTimeout(600);
    assert.equal(await lyric.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),true);
    await lyric.waitForFunction(async()=>Math.abs(innerHeight*devicePixelRatio-(await window.__TAURI__.window.getCurrentWindow().innerSize()).height)<2 && innerHeight>=24);
    const lyricLayout=await lyric.evaluate(()=>({height:innerHeight,bottom:document.querySelector('[data-current]').getBoundingClientRect().bottom}));
    assert.ok(lyricLayout.bottom<=lyricLayout.height,JSON.stringify(lyricLayout));
    assert.equal(await page.locator('#taskbar-lyrics-enabled').isChecked(),true);
    await page.evaluate(()=>window.__TAURI__.core.invoke('desktop_tray_action',{action:'controls'}));
    const tray=browser.contexts()[0].pages().find(p=>p.url().includes('tray=1'));
    await page.waitForTimeout(800);
    const bounds=await tray.evaluate(async()=>({position:await window.__TAURI__.window.getCurrentWindow().outerPosition(),size:await window.__TAURI__.window.getCurrentWindow().outerSize(),screen:{w:screen.width*devicePixelRatio,h:screen.availHeight*devicePixelRatio},title:document.querySelector('[data-title]').textContent}));
    assert.ok(bounds.position.x>0 && bounds.position.y>0,JSON.stringify(bounds));
    assert.ok(bounds.position.x+bounds.size.width<=bounds.screen.w+1 && bounds.position.y+bounds.size.height<=bounds.screen.h+1,JSON.stringify(bounds));
    assert.match(bounds.title,/合成曲目/);report.trayPopup=bounds;
    assert.equal(await tray.evaluate(()=>Math.round(innerHeight*devicePixelRatio)),bounds.size.height,'Tray WebView fills native client area');
    await tray.screenshot({path:`${output}/tray-controls.png`});
    const beforeToggle=await tray.locator('[data-toggle]').getAttribute('aria-label');
    await tray.locator('[data-tray-action="toggle"]').click();
    await tray.waitForFunction(before=>document.querySelector('[data-toggle]').getAttribute('aria-label')!==before,beforeToggle);
    await tray.locator('[data-tray-action="toggle"]').click();
    await tray.waitForFunction(before=>document.querySelector('[data-toggle]').getAttribute('aria-label')===before,beforeToggle);
    await tray.evaluate(()=>window.__TAURI__.core.invoke('desktop_tray_action',{action:'hide'}));
  }
  await page.locator('[data-category="appearance"]').click();
  const follow=page.locator('#follow-system-theme');
  await follow.check();assert.equal(await page.locator('[data-theme]:disabled').count(),2);
  await follow.uncheck();assert.equal(await page.locator('[data-theme]:disabled').count(),0);
  assert.equal(await page.locator('.theme-follow-system').evaluate(n=>getComputedStyle(n).borderBottomWidth),'0px');
  const mask=page.locator('#page-text-mask');
  assert.equal(await mask.isChecked(),true);
  await mask.uncheck();
  assert.equal(await page.locator('.music-app').evaluate(n=>n.classList.contains('no-text-masks')),true);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('rhine-music-preferences')).pageTextMask),false);
  await page.screenshot({path:`${output}/settings-appearance.png`});
  await page.locator('[data-category="appearance"]').click();
  await page.locator('[data-action="replay-boot"]').click();
  await page.locator('.rhine-loading').waitFor({state:'visible'});
  await page.waitForFunction(()=>Number(document.querySelector('.rhine-loading .opening-stage')?.dataset.bootFrame)>=330);
  await page.screenshot({path:`${output}/manual-full-opening.png`});
  await page.locator('.opening-skip').click();
  await page.locator('.music-boot-skip').waitFor({state:'visible'});
  await page.locator('.music-boot-skip').click();
  await page.waitForFunction(()=>document.querySelector('.music-app').dataset.musicBoot==='done');
  report.manualFullOpening=true;
  const beforeSearch = await page.evaluate(()=>({id:window.rhineMusic.selectedAlbum?.id,title:document.querySelector('#album-detail-content > h1')?.textContent}));
  await page.locator('[data-action="search"]').first().click();
  await page.locator('[data-search-source="network"]').click();
  await page.locator('#online-search').fill('fixture');await page.locator('#online-search').press('Enter');
  await page.locator('[data-online-track="netease-9000"]').click();
  await page.waitForFunction(()=>window.rhineMusic.player.currentTrack?.id==='netease-9000' && document.querySelector('#song-view') && document.querySelector('#music-detail')?.getAttribute('aria-hidden')==='false');
  assert.ok((await page.locator('#album-detail-content > h1').textContent()).includes('搜索独立曲目 1'));
  await page.waitForFunction(()=>window.rhineMusic.presentation.cameraReady);
  await page.screenshot({path:output+'/search-playing-detail.png'});
  await page.locator('.music-back').click(); await page.waitForTimeout(1300);
  assert.equal(await page.evaluate(()=>window.rhineMusic.selectedAlbum?.id),beforeSearch.id,'Search back restores the previous shelf selection');
  report.searchReturn=true;
  const orderSelection = await page.evaluate(()=>window.rhineMusic.selectedAlbum?.id);
  await page.locator('[data-action="manage-playlists"]').dispatchEvent('click');
  await page.locator('[data-move="123"][data-direction="1"]').click();
  await page.waitForFunction(()=>document.querySelector('.playlist-choice')?.getAttribute('data-choose')==='456');
  assert.equal(await page.evaluate(()=>window.rhineMusic.selectedAlbum?.id), orderSelection, 'sorting preserves the selected song');
  await page.screenshot({path:output+'/playlist-order.png'});
  await page.locator('[data-order]').selectOption('default');
  await page.waitForFunction(()=>document.querySelector('.playlist-choice')?.getAttribute('data-choose')==='123');
  await page.locator('[data-close]').click();
  report.playlistOrderPreservesSelection = true;
  await page.locator('#transport-track').click();
  await page.waitForFunction(()=>document.querySelector('#album-detail-content > h1')?.textContent.includes('搜索独立曲目 1') && document.querySelector('#music-detail')?.getAttribute('aria-hidden')==='false');
  await page.locator('[data-action="search"]').first().click();
  await page.locator('[data-online-track="netease-9001"]').click();
  await page.waitForFunction(()=>window.rhineMusic.player.currentTrack?.id==='netease-9001' && document.querySelector('#album-detail-content > h1')?.textContent.includes('搜索独立曲目 2'));
  await page.waitForFunction(()=>window.rhineMusic.presentation.cameraReady);
  await page.locator('#transport-track').click();
  await page.waitForFunction(()=>window.rhineMusic.presentation.cameraReady && document.querySelector('#album-detail-content > h1')?.textContent.includes('搜索独立曲目 2'));
  report.searchPlayingDetail=true;
  await page.locator('#netease-login-button').click();
  await page.locator('[data-login-provider="qq"]').click();
  await page.locator('[data-qq-login-method]').waitFor({state:'visible'});
  assert.equal(await page.locator('[data-login-provider="qq"]').getAttribute('aria-selected'),'true');
  await page.locator('[data-qq-login-method]').selectOption('wechat');
  await page.screenshot({path:`${output}/qq-login.png`});
  report.qqLoginEntry=true;
  await page.locator('[data-action="close-panel"]').click();
  report.performance=await page.evaluate(()=>({frame:JSON.parse(document.querySelector('#three-scene').dataset.frameTiming||'{}'),stats:window.rhineMusic.stats()}));
  assert.deepEqual(errors,[]);
  if(desktop) {
    const closePreference=await page.evaluate(()=>window.__TAURI__.core.invoke('desktop_close_preference'));
    try {
      await page.evaluate(()=>window.__TAURI__.core.invoke('desktop_close_decision',{behavior:'tray',remember:false}));
      assert.equal(await page.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),false);
      await page.evaluate(()=>window.__TAURI__.core.invoke('desktop_tray_action',{action:'show'}));
      assert.equal(await page.evaluate(()=>window.__TAURI__.window.getCurrentWindow().isVisible()),true);
    } finally {
      await page.evaluate(behavior=>window.__TAURI__.core.invoke('desktop_set_close_preference',{behavior:behavior||'ask'}),closePreference);
    }
    report.trayHideRestore=true;
  }
  report.runtimeChecked=true;report.playlistEntrances=true;report.errors=errors;
  await fs.writeFile(`${output}/results.json`,JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,sizes:report.sizes.length,wheelFrames:frames.length,playlistEntrances:true}));
}
try {
  if(desktop)await page.reload();else await page.goto(server.resolvedUrls.local[0]+(artistRegression?'?scheduler=1':''));
  await page.locator('.music-app').waitFor();
  if(desktop) await page.evaluate(()=>window.__TAURI__.core.invoke('desktop_tray_action',{action:'show'}));
  await page.evaluate(()=>document.addEventListener('click',()=>{
    window.qaActionAt=performance.now();window.qaPlaylistFrameMs=undefined;
    requestAnimationFrame(()=>{const p=document.querySelector('#album-detail-content');if(p?.querySelector('.playlist-continuous-list')&&p.getBoundingClientRect().width&&p.closest('#music-detail')?.getAttribute('aria-hidden')==='false')window.qaPlaylistFrameMs=performance.now()-window.qaActionAt;});
  },true));
  await page.waitForFunction(()=>!document.querySelector('#music-loading'));
  report.startup=await page.evaluate(()=>JSON.parse(document.querySelector('#three-scene').dataset.startupPreparation||'{}'));
  await page.locator('.music-boot-skip').waitFor({state:'visible'});
  assert.equal(await page.locator('.rhine-loading').count(),0,'Daily startup skips the full loading film');
  await page.locator('.music-boot-skip').click();
  await page.waitForFunction(()=>document.querySelector('.music-app').dataset.musicBoot==='done');
  await page.locator('.open-album').waitFor({state:'visible'});
  await page.waitForTimeout(1500);
  if (artistRegression) await checkArtist();
  else if (playbackRegression) await checkPlaybackRegression();
  else await checkReleaseUX();
} catch(error) {await page.screenshot({path:`${output}/failure.png`});console.error(errors);console.error(await page.evaluate(()=>({stage:document.querySelector('.music-app')?.dataset,stats:window.rhineMusic?.stats(),presentation:window.rhineMusic?.presentation?.phase})));throw error;}
finally {releaseDelayed();await browser.close();await server?.close();child?.kill();}
