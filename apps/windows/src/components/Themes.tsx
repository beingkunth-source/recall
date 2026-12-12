import { useRef, useState } from 'react';
import { FileInput, Library, Paintbrush } from 'lucide-react';
import { useToast } from './Toast';

const presets = {
  Classic: ['#1e2429','#50baff'],
  Adaptive: ['#28201b','#ffab64'],
  Fluent: ['#1b1f2b','#bc9aff'],
  Bleach: ['#202321','#55e3c1'],
  Azure: ['#171e2c','#689aff'],
  Emerald: ['#142721','#4dd9ad'],
  Violet: ['#251d2c','#d895ff'],
  Phantom: ['#2b1b22','#ff7998'],
  Solarized: ['#002b36','#55cdd1'],
  Forest: ['#1c2416','#a5d966'],
  Sun: ['#292112','#ffd061'],
  'Neon city': ['#22152f','#ff63cc'],
  'Pine valley': ['#102b27','#9adb8a'],
  'Starfall': ['#201c3b','#ba9eff'],
  'Blue hour': ['#112439','#45beff'],
  'Aurora': ['#09292f','#38f5cb'],
  'Ocean mist': ['#1e2930','#94dae8'],
  'Afterglow': ['#311b23','#ff9059'],
  'Moonrise': ['#181e34','#a7b6ff'],
  'Copper': ['#29201f','#f4bd81'],
  'Sakura': ['#2d202c','#ffa5cc'],
};
type Palette = { base: string; accent: string };
const key = 'recall.appearance.v1';
const names = Object.keys(presets) as (keyof typeof presets)[];
const palette = (name: string, custom: Palette) => {
  const pair = presets[name as keyof typeof presets];
  return name === 'Custom' ? custom : { base: pair[0], accent: pair[1] };
};
function validate(value: Palette): Palette {
  const {base, accent} = value;
  if (![base, accent].every(c => typeof c === 'string' && /^#[\da-f]{6}$/i.test(c))) throw Error();
  if (Math.max(...base.slice(1).match(/../g)!.map(x => parseInt(x,16))) > 75) throw Error();
  return {base, accent};
}
function read() {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '{}');
    if (data.name === 'Custom' || names.includes(data.name))
      return {name: String(data.name), custom: validate(data.custom)};
  } catch { /* Fall back to Classic for invalid preferences. */ }
  return {name: 'Classic', custom: {base:'#191b21',accent:'#ad98ff'}};
}
function apply(state: ReturnType<typeof read>) {
  const colors = palette(state.name, state.custom);
  document.documentElement.style.setProperty('--canvas', colors.base);
  document.documentElement.style.setProperty('--tint', colors.accent);
}
export function initializeTheme() {
  apply(read());
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(read());
  });
}

export default function Themes() {
  const [state, setState] = useState(read);
  const file = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const colors = palette(state.name, state.custom);
  function select(name: string, custom = state.custom) {
    const next = { name, custom };
    localStorage.setItem(key, JSON.stringify(next));
    apply(next);
    setState(next);
  }
  function save() {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(colors)], {type:'application/json'}));
    link.download = 'Recall-' + state.name + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function load(input: File) {
    try {
      if (input.size > 4096) throw Error();
      select('Custom', validate(JSON.parse(await input.text())));
      toast('Custom theme applied', 'success');
    } catch { toast('Choose a Recall theme JSON with a dark background and hex accent.', 'error'); }
  }
  function tile(name: string, scene = false) {
    const {base, accent} = palette(name, state.custom);
    return <button key={name} aria-pressed={state.name === name} className={scene ? 'scene' : ''}
      style={{background: scene
        ? 'radial-gradient(circle at 72% 29%, #fff9df 0 7%, transparent 8%), linear-gradient(160deg,'+base+', '+accent+' 57%,'+base+')'
        : 'radial-gradient(ellipse at 60% 100%, '+accent+(name === 'Classic' ? '00' : '18')+', transparent 80%), '+base}}
      onClick={() => select(name)}><span>{name}</span></button>;
  }
  return <div className="themes">
    <div className="swatches">{['Custom', ...names.slice(0,11)].map(name => tile(name))}</div>
    {state.name === 'Custom' && <div className="theme-row">
      <label>Background <input type="color" value={colors.base} onChange={e => {
        const base = '#' + e.target.value.slice(1).match(/../g)!.map(c => Math.min(75,parseInt(c,16)).toString(16).padStart(2,'0')).join('');
        select('Custom',{...colors,base});
      }}/></label>
      <label>Accent <input type="color" value={colors.accent} onChange={e => select('Custom',{...colors,accent:e.target.value})}/></label>
    </div>}
    <div className="theme-row"><Paintbrush/><div>Save current theme<p>Export your Recall colors as a theme file.</p></div><button onClick={save}>Save</button></div>
    <div className="theme-row"><FileInput/><div>Import a custom theme<p>Apply a Recall theme from a JSON file.</p></div>
      <input hidden ref={file} type="file" accept=".json" onChange={e => {
        const picked = e.target.files?.[0];
        if (picked) void load(picked);
        e.target.value = '';
      }}/><button onClick={() => file.current?.click()}>Import</button>
    </div>
    <div className="theme-row gallery"><Library/><div>Theme collection<p>Choose a palette for Settings and Quick Search.</p>
      <div className="swatches">{names.slice(11).map(name => tile(name,true))}</div>
    </div></div>
  </div>;
}

