import { combinedGains, eqFrequencies, eqPresets, headphoneProfiles, measureEqualizer, type EqualizerSettings } from './music-equalizer';
import './song-equalizer.css';

export const equalizerMarkup = `<button type="button" class="song-eq-button" data-action="equalizer" aria-controls="song-eq-panel" aria-label="音效" title="音效"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h2m4 0h12"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="7" cy="18" r="2"/></svg></button>`;

const frequencyLabels = ['31', '63', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(1);
function presetButtons(start: number, end: number) {
  return eqPresets.slice(start,end).map((preset,i) =>
    `<button data-preset="${start+i}">${preset.name}<svg viewBox="0 0 50 18" aria-hidden="true"><polyline points="${preset.gains.map((v,j) => [2+j*5, 9-v*2].join(',')).join(' ')}"/></svg></button>`).join('');
}

function markup() {
  return `<div class="eq-layout">
    <aside class="eq-presets">
      <button class="eq-back">← 返回歌曲</button>
      <h2>音效预设</h2>${presetButtons(0,5)}
      <button data-preset="-1">自定义</button>
      <h2>耳机校正</h2>${headphoneProfiles.map(p => `<button data-headphone="${p.id}">${p.name}</button>`).join('')}
    </aside>
    <div class="eq-console">
      <header><h1>均衡器</h1><span class="eq-current"></span>
        <button class="eq-reset">重置</button>
        <button role="switch" aria-label="启用均衡器" class="eq-toggle"><span></span><i></i></button>
      </header>
      <div class="eq-graph" aria-label="均衡器频响曲线" role="img">
        <div class="eq-scale"><span>+12</span><span>+6</span><span>0 dB</span><span>−6</span><span>−12</span></div>
        <svg viewBox="0 0 1000 240" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="eq-fill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".36"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
          <path class="eq-grid" d="M0 0H1000M0 60H1000M0 120H1000M0 180H1000M0 240H1000${frequencyLabels.map((_,i)=>'M'+(50+100*i)+' 0V240').join('')}"/>
          <path class="eq-area" fill="url(#eq-fill)"/><path class="eq-curve"/>
        </svg>
        ${frequencyLabels.map((_,i)=>`<i style="left:${5+10*i}%"></i>`).join('')}
      </div>
      <div class="eq-controls"><div class="eq-bands">${frequencyLabels.map((label,i)=>`<label class="eq-band"><output></output>
        <input type="range" min="-12" max="12" step=".5" data-band="${i}" aria-label="${label} Hz" aria-orientation="vertical">
        <span>${label}</span></label>`).join('')}</div><small>Hz</small></div>
      <footer><label>前级衰减<input type="range" min="-12" max="0" step=".5" aria-label="前级衰减"><output></output></label>
        <span>自动补偿 <output></output></span></footer>
    </div>
  </div>`;
}

export function mountEqualizer(stage: HTMLElement, settings: EqualizerSettings, sampleRate: () => number,
  change: (settings: EqualizerSettings) => void, visibility: (open: boolean) => void) {
  const panel = document.createElement('section');
  panel.id = 'song-eq-panel';
  panel.hidden = true;
  panel.setAttribute('aria-label', '音效');
  panel.innerHTML = markup();
  stage.append(panel);
  const back = panel.querySelector<HTMLButtonElement>('.eq-back')!;
  const toggle = panel.querySelector<HTMLButtonElement>('.eq-toggle')!;
  const trim = panel.querySelector<HTMLInputElement>('footer input')!;
  const presets = [...panel.querySelectorAll<HTMLButtonElement>('[data-preset]')];
  const headphones = [...panel.querySelectorAll<HTMLButtonElement>('[data-headphone]')];
  const bands = [...panel.querySelectorAll<HTMLInputElement>('[data-band]')];
  const dots = [...panel.querySelectorAll<HTMLElement>('.eq-graph i')];
  let scale = 12;
  let customSelected = false;
  function paint() {
    const current = customSelected ? -1 : eqPresets.findIndex(p => p.gains.every((v,i) => v === settings.gains[i]));
    for (const button of presets) button.setAttribute('aria-pressed', String(Number(button.dataset.preset) === current));
    for (const button of headphones) button.setAttribute('aria-pressed', String(button.dataset.headphone === settings.headphone));
    panel.querySelector('.eq-current')!.textContent = eqPresets[current]?.name ?? '自定义';
    toggle.setAttribute('aria-checked', String(settings.enabled));
    toggle.querySelector('span')!.textContent = settings.enabled ? '已开启' : '已关闭';
    const rate = sampleRate();
    const {db, compensation} = measureEqualizer(rate, combinedGains(settings));
    scale = Math.max(...db) > 12 || Math.min(...db) < -12 ? 24 : 12;
    panel.querySelectorAll('.eq-scale span').forEach((node,i) => {
      const level = (2-i) * scale/2;
      node.textContent = level ? (level > 0 ? '+' : '') + level : '0 dB';
    });
    const y = (v: number) => 120 - v * 120 / scale;
    const curve = 'M' + Array.from(db, (v,i) => `${(1000*i/(db.length-1)).toFixed(2)} ${y(v).toFixed(2)}`).join('L');
    panel.querySelector('.eq-curve')!.setAttribute('d', curve);
    panel.querySelector('.eq-area')!.setAttribute('d', curve+'V240H0Z');
    bands.forEach((band, i) => {
      const value = settings.gains[i];
      band.value = String(value);
      band.disabled = eqFrequencies[i] >= rate / 2;
      band.setAttribute('aria-valuetext', signed(value)+' dB');
      band.previousElementSibling!.textContent = signed(value);
      const point = Math.round((i+.5)*(db.length-1)/10);
      dots[i].style.top = y(db[point])/2.4+'%';
      const percent = 50 + value / 24 * 100;
      band.style.setProperty('--from', Math.min(50, percent)+'%');
      band.style.setProperty('--to', Math.max(50, percent)+'%');
    });
    trim.value = String(settings.trim);
    trim.nextElementSibling!.textContent = signed(settings.trim)+' dB';
    panel.querySelector('footer span output')!.textContent = signed(compensation)+' dB';
  }
  function commit(next: EqualizerSettings) {
    settings = next;
    change(settings);
    paint();
  }
  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    stage.classList.remove('eq-open');
    visibility(false);
    stage.querySelector<HTMLButtonElement>('.song-eq-button')?.focus({preventScroll:true});
  }
  back.onclick = close;
  toggle.onclick = () => commit({...settings, enabled: !settings.enabled});
  panel.querySelector<HTMLButtonElement>('.eq-reset')!.onclick = () => {
    customSelected = false;
    commit({...settings, gains:[...eqPresets[0].gains], trim:0, headphone:'off'});
  };
  for (const button of headphones) button.onclick = () => {
    const headphone = button.dataset.headphone;
    commit({...settings, enabled:settings.enabled || headphone !== 'off', headphone});
  };
  for (const button of presets) button.onclick = () => {
    const preset = eqPresets[Number(button.dataset.preset)];
    customSelected = !preset;
    const gains = preset?.gains ?? settings.custom ?? settings.gains;
    commit({...settings, enabled:true, gains:[...gains]});
  };
  panel.oninput = event => {
    if (event.target === trim) commit({...settings, enabled:true, trim:trim.valueAsNumber});
    else if (event.target instanceof HTMLInputElement) {
      customSelected = true;
      const gains = bands.map(b => b.valueAsNumber);
      commit({...settings, enabled:true, gains, custom:gains});
    }
  };
  for (const band of bands) band.ondblclick = () => {
    band.value = '0';
    band.dispatchEvent(new Event('input',{bubbles:true}));
  };
  dots.forEach((dot, i) => {
    dot.onpointerdown = event => {
      if (event.button || bands[i].disabled) return;
      event.preventDefault();
      const start = bands[i].valueAsNumber, top = event.clientY;
      const step = 2 * scale / dot.parentElement!.clientHeight;
      dot.setPointerCapture(event.pointerId);
      dot.onpointermove = move => {
        const band = bands[i], previous = band.value;
        band.value = String(start + (top - move.clientY) * step);
        if (previous !== band.value) band.dispatchEvent(new Event('input', {bubbles:true}));
      };
      dot.onlostpointercapture = () => { dot.onpointermove = null; };
    };
  });
  panel.addEventListener('wheel', event => event.stopPropagation(), {passive:true});
  return {
    get open() { return !panel.hidden; },
    show() {
      panel.hidden = false;
      stage.classList.add('eq-open');
      visibility(true);
      paint();
      back.focus({preventScroll:true});
    },
    close,
  };
}
