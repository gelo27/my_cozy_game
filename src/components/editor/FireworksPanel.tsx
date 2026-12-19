import { useEffect, useReducer } from 'react';
import { Crosshair, Play, Trash2 } from 'lucide-react';
import type { EditorController } from '../../editor/EditorController';
import { MAX_FIREWORK_DENSITY, MAX_FIREWORKS, type FireworkStyle } from '../../particles/Fireworks';
import { chip, Section, Slider } from './EditorWidgets';

const styles: { id: FireworkStyle; label: string }[] = [
  { id: 'chrysanthemum', label: 'Хризантема' },
  { id: 'willow', label: 'Золота верба' },
];

export function FireworksPanel({ editor }: { editor: EditorController }) {
  const tool = editor.fireworks;
  const [, refresh] = useReducer((revision: number) => revision + 1, 0);
  useEffect(() => {
    if (!tool) return;
    tool.onPlacementChange = refresh;
    return () => {
      tool.onPlacementChange = null;
      tool.picking = false;
    };
  }, [tool]);
  if (!tool) return null;

  const points = tool.launchPoints;
  const settings = tool.settings;
  const launch = (all: boolean) => {
    const error = tool.launch(all);
    if (error) editor.onNotify(error, 'warning');
  };

  return (
    <>
      <Section title="Феєрверки">
        <div className="flex flex-wrap gap-1">
          <button className={`${chip(tool.picking)} disabled:opacity-40`} disabled={points.length >= MAX_FIREWORKS}
            onClick={() => { tool.picking = !tool.picking; }}>
            <Crosshair className="h-3.5 w-3.5" />{tool.picking ? 'Скасувати' : 'Поставити точку'}
          </button>
          <span className="self-center text-[10px] tabular-nums text-zinc-500">{points.length}/{MAX_FIREWORKS}</span>
        </div>
        {tool.picking && <p className="text-zinc-400">Клацніть по сухій ділянці терейну.</p>}
        {points.length > 0 && (
          <>
            <div className="flex items-center gap-1">
              <select aria-label="Точка запуску" className="min-w-0 flex-1 rounded border border-white/10 bg-zinc-800 px-2 py-1.5"
                value={tool.selectedId ?? ''} onChange={(event) => { tool.select(Number(event.target.value)); refresh(); }}>
                {points.map((point) => <option key={point.id} value={point.id}>Точка {point.id}</option>)}
              </select>
              <button className={chip(false)} aria-label="Видалити точку" title="Видалити точку"
                onClick={() => { tool.removeSelected(); refresh(); }}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex gap-1">
              <button className={chip(true)} onClick={() => launch(false)}><Play className="h-3.5 w-3.5" /> Запустити</button>
              {points.length > 1 && <button className={chip(false)} onClick={() => launch(true)}>Запустити всі</button>}
            </div>
          </>
        )}
      </Section>
      <Section title="Налаштування запуску">
        <div className="flex flex-wrap gap-1" aria-label="Пресет феєрверка">
          {styles.map(({ id, label }) => (
            <button key={id} className={chip(settings.style === id)} aria-pressed={settings.style === id}
              title="Застосувати типові налаштування пресета" onClick={() => { tool.setPreset(id); refresh(); }}>{label}</button>
          ))}
        </div>
        <label className="flex items-center justify-between text-zinc-400">
          Колір
          <input type="color" className="h-6 w-10 cursor-pointer bg-transparent" value={settings.color}
            onChange={(event) => { settings.color = event.target.value; refresh(); }} />
        </label>
        <Slider label="Висота вибуху" value={settings.height} min={8} max={40} step={1} fmt={(v) => `${v} м`}
          onChange={(v) => { settings.height = v; refresh(); }} />
        <Slider label="Розмах" value={settings.radius} min={4} max={18} step={0.5} fmt={(v) => `${v} м`}
          onChange={(v) => { settings.radius = v; refresh(); }} />
        <Slider label="Кількість шлейфів" value={settings.density} min={24} max={MAX_FIREWORK_DENSITY} step={1}
          onChange={(v) => { settings.density = v; refresh(); }} />
        <Slider label="Тривалість шлейфу" value={settings.trails} min={0.2} max={1.4} step={0.01} fmt={(v) => `${v.toFixed(2)} с`}
          onChange={(v) => { settings.trails = v; refresh(); }} />
        <Slider label="Освітлення від вибуху" value={settings.light} min={0} max={3} step={0.05} fmt={(v) => v === 0 ? 'Вимкнено' : `${v.toFixed(2)}×`}
          onChange={(v) => { settings.light = v; refresh(); }} />
        <p className="text-[10px] text-zinc-500">Точки запуску тимчасові. Для нічного перегляду змініть час доби в панелі погоди.</p>
      </Section>
    </>
  );
}
