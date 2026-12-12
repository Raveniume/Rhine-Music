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
    const {readEqualizer, measureEqualizer, eqPresets, EqualizerOutput} = module;
    const migrated = readEqualizer({enabled:true, gains:[-3,-2,1,2,1]});
    const rows = [];
    for (const rate of [44100, 48000, 96000]) {
      for (const preset of [...eqPresets, {name:'All bands',gains:Array(10).fill(12)}, {name:'Legacy', gains:migrated.gains}]) {
        const settings = readEqualizer({...preset, enabled:true});
        const {db, compensation} = measureEqualizer(rate,settings.gains);
        const context = new OfflineAudioContext(1,rate,rate);
        const source = context.createBufferSource();
        source.buffer = context.createBuffer(1,rate,rate);
        const input = source.buffer.getChannelData(0);
        const frequencies = [125,500,2000,8000];
        for (const freq of frequencies) {
          for (let j=0;j<rate;j++) input[j] += .1*Math.sin(2*Math.PI*freq*j/rate);
        }
        const output = new EqualizerOutput(context,source);
        output.configure(settings);
        source.start();
        const samples = (await context.startRendering()).getChannelData(0);
        const errors = frequencies.map(freq => {
          let sin = 0, cos = 0;
          for (let j=rate/2;j<rate;j++) {
            const phase = 2*Math.PI*freq*j/rate;
            sin += samples[j]*Math.sin(phase);
            cos += samples[j]*Math.cos(phase);
          }
          const actual = 20*Math.log10(40*Math.hypot(sin,cos)/rate);
          const expected = db[Math.round(40*(Math.log2(freq/31.25)+.5))] + compensation;
          return Math.abs(actual-expected);
        });
        rows.push({rate,name:preset.name,error:Math.max(...errors),peak:Math.max(...db)+compensation});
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
  }
  console.log('Offline audio checks',results.rows.length,'max deviation (dB)',Math.max(...results.rows.map(r=>r.error)));
} finally { await browser.close(); }
