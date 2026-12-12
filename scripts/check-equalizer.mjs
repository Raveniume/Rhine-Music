import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
import { chromium } from 'playwright';

const source = await fs.readFile(new URL('../src/music-equalizer.ts', import.meta.url), 'utf8');
const javascript = ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext}
}).outputText;
const browser = await chromium.launch({
  executablePath: process.env.RHINE_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--mute-audio']
});
try {
  const page = await browser.newPage();
  const results = await page.evaluate(async code => {
    const module = await import(URL.createObjectURL(new Blob([code], {type:'text/javascript'})));
    const {readEqualizer, measureEqualizer, eqPresets, headphoneProfiles, combinedGains, EqualizerOutput} = module;
    const migrated = readEqualizer({enabled:true, gains:[-3,-2,1,2,1]});
    const rows = [];
    for (const rate of [44100, 48000, 96000]) {
      const profiles = headphoneProfiles.slice(1).flatMap(({id}) => eqPresets.slice(0,2).map(p => ({...p, headphone:id})));
      for (const preset of [...eqPresets, ...profiles, {name:'All bands',gains:Array(10).fill(12)}, {name:'Legacy', gains:migrated.gains}]) {
        const settings = readEqualizer({...preset, enabled:true});
        const {db, compensation} = measureEqualizer(rate,combinedGains(settings));
        const context = new OfflineAudioContext(1,rate,rate);
        const source = context.createBufferSource();
        source.buffer = context.createBuffer(1,rate,rate);
        const input = source.buffer.getChannelData(0);
        const frequencies = [32,64,126,250,500,1000,2000,2500,3150,4000,6000,8000,16000];
        for (const freq of frequencies) {
          for (let j=0;j<rate;j++) input[j] += .04*Math.sin(2*Math.PI*freq*j/rate);
        }
        const output = new EqualizerOutput(context,source);
        output.configure(settings);
        source.start();
        const samples = (await context.startRendering()).getChannelData(0);
        const response = {};
        const errors = frequencies.map(freq => {
          let sin = 0, cos = 0;
          for (let j=rate/2;j<rate;j++) {
            const phase = 2*Math.PI*freq*j/rate;
            sin += samples[j]*Math.sin(phase);
            cos += samples[j]*Math.cos(phase);
          }
          const actual = 20*Math.log10(100*Math.hypot(sin,cos)/rate);
          response[freq] = actual - compensation;
          const pos = 40*(Math.log2(freq/31.25)+.5), low = Math.floor(pos);
          const expected = db[low] + (db[low+1]-db[low])*(pos-low) + compensation;
          return Math.abs(actual-expected);
        });
        rows.push({rate,name:preset.name,headphone:settings.headphone,response,error:Math.max(...errors),peak:Math.max(...db)+compensation});
        output.dispose();
      }
    }
    return {migrated,rows};
  },javascript);
  assert.equal(results.migrated.gains.length,10);
  assert.equal(results.migrated.gains[5],1);
  for (const row of results.rows) {
    assert.ok(row.error < .1, JSON.stringify(row));
    assert.ok(row.peak < .02, JSON.stringify(row));
    if (row.name === '清澈人声' && row.headphone === 'off') {
      assert.ok(row.response[250] < -1 && row.response[2000] > 1 && row.response[4000] > .75);
      assert.ok(row.response[8000] <= 0 && Math.abs(row.response[64]) < .5);
      console.log('Vocal response before headroom', row.rate, row.response);
    }
  }
  console.log('Offline audio checks',results.rows.length,'max deviation (dB)',Math.max(...results.rows.map(r=>r.error)));
} finally { await browser.close(); }
