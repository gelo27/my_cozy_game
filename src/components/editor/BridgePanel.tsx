import { Crosshair, Plus, Trash2 } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Vector3 } from 'three';
import { CHARACTER_CONFIG } from '../../config/constants';
import type { GameEngine } from '../../engine/GameEngine';
import { BRIDGE_RANGES, MAX_BRIDGES, MAX_BRIDGE_SPAN, MAX_BRIDGE_SUPPORTS, PIER_PLATFORM_DEFAULTS, PIER_PLATFORM_RANGES, PIER_WIDTH_RANGE, bridgeMaxSlope, bridgeMinSpan, bridgeSpan } from '../../world/BridgeTypes';
import { chip, NumberField, Section, Slider } from './EditorWidgets';

const metres = (value: number) => `${value.toFixed(2)} м`;
const fields = [
  ['width', 'Ширина настилу'],
  ['rise', 'Підйом дуги'],
  ['thickness', 'Товщина настилу'],
  ['railHeight', 'Висота перил'],
] as const;
const placementHints = {
  slope: 'Ухил завеликий. Відведи курсор далі від початку.',
  overlap: 'Тут уже є настил. Вибери інший напрямок або край.',
  bounds: 'Вибери місце в межах світу.',
  angle: 'Звідси пандус не поміститься. Посунь кінець уздовж краю або вибери інший край.',
};

export function BridgePanel({ engine }: { engine: GameEngine }) {
  const editor = engine.world!.editor;
  const tool = editor.bridges;
  useSyncExternalStore(tool.subscribe, tool.getRevision);
  const draft = tool.draft;
  const spanHint = `Вибери кінець на відстані ${bridgeMinSpan(draft.kind)}–${MAX_BRIDGE_SPAN} м.`;
  const isPier = tool.isPier;
  const isRamp = tool.isRamp;
  const straight = isPier || isRamp;
  const platform = draft.platform;
  const list = tool.list;
  const hasPier = list.some((item) => item.kind === 'pier');
  const definition = tool.definition;
  const slope = definition ? bridgeMaxSlope(definition) : null;
  const maxSlope = CHARACTER_CONFIG.MAX_WALKABLE_SLOPE_DEG;
  const selected = list.find(({ id }) => id === tool.selected);
  const working = !!selected || !!tool.picking || tool.edited;
  const focus = () => {
    const { a, b } = definition ?? selected!;
    editor.focusOn(new Vector3((a.x + b.x) / 2, (a.y + b.y) / 2 + draft.rise, (a.z + b.z) / 2));
  };

  return (
    <>
      <Section title="Мости, причали й пандуси">
        <div className="flex flex-wrap gap-1">
          <button type="button" className={chip(isPier && tool.quickBuild)} onClick={() => tool.start('pier')}>
            <Plus size={13} /> Новий причал
          </button>
          <button type="button" className={`${chip(isRamp && tool.quickBuild)} disabled:opacity-40`}
            disabled={!hasPier || list.length >= MAX_BRIDGES} title={hasPier ? undefined : 'Спочатку збудуй причал'}
            onClick={() => tool.start('ramp')}>
            <Plus size={13} /> Додати пандус
          </button>
          <button type="button" className={chip(!straight && !!tool.picking && !tool.selected)} onClick={() => tool.start()}>
            <Plus size={13} /> Новий міст
          </button>
          {hasPier && list.length < MAX_BRIDGES && (
            <>
              <button type="button" className={chip(isPier && tool.extending)} onClick={() => tool.startExtension()}>
                <Plus size={13} /> Продовжити від краю
              </button>
              <button type="button" className={chip(false)} onClick={() => tool.startExtension(true)}>
                <Plus size={13} /> Додати майданчик
              </button>
            </>
          )}
          {(definition || selected) && (
            <button type="button" className={chip(false)} onClick={focus}>
              <Crosshair size={13} /> Показати
            </button>
          )}
        </div>
        {list.length > 0 && <Section title="Список споруд" defaultOpen={false}>
          <select aria-label="Збудовані мости, причали й пандуси" value={tool.selected ?? ''} onChange={(event) => tool.select(event.target.value || null)}
            className="w-full rounded border border-white/10 bg-zinc-900 px-2 py-1.5 text-zinc-100">
            <option value="">Мости, причали й пандуси ({list.length})</option>
            {list.map(({ id, a, b, kind }, index) => (
              <option key={id} value={id}>{kind === 'ramp' ? 'Пандус' : kind === 'pier' ? 'Причал' : 'Міст'} {index + 1} · {metres(bridgeSpan(a, b))}</option>
            ))}
          </select>
        </Section>}
        <p className={tool.aimIssue ? 'text-amber-300' : 'text-zinc-400'} role="status">
          {tool.atLimit ? 'Досягнуто ліміту мостів, причалів і пандусів для цього світу.'
            : tool.aimIssue ? (tool.aimIssue === 'span' ? spanHint : placementHints[tool.aimIssue])
            : tool.quickBuild && tool.picking === 'a' ? (isRamp ? 'Клацни край причалу, звідки почнеться пандус.' : 'Клацни на воді або на березі, щоб почати причал.')
            : tool.quickBuild && tool.picking === 'b' ? (isRamp ? 'Наведи на берег або край іншого причалу. Клацни, щоб збудувати пандус.' : 'Наведи на воду й клацни, щоб збудувати причал.')
            : tool.extending && tool.picking === 'a' ? 'Наведи на край готового причалу й клацни, коли з’явиться мітка.'
            : isRamp && tool.picking === 'b' ? 'Постав кінець пандуса на березі або на краю іншого причалу.'
            : tool.extending && tool.picking === 'b' ? 'Постав кінець над водою або наведи на протилежний край уздовж проходу, щоб з’єднати настили.'
            : tool.picking === 'a' ? 'Клацни на березі, щоб поставити точку A по центру входу.'
            : tool.picking === 'b' ? (isPier ? 'Наведи курсор на воду й клацни, щоб поставити кінець причалу.' : 'Клацни на іншому березі, щоб поставити точку B.')
            : tool.edited ? 'Перевір попередній перегляд і застосуй зміни.'
            : selected ? 'Перетягуй ручки на настилі. Клацни зелений кубик з потрібного боку для перил.'
            : 'Клацни споруду в сцені, щоб її редагувати.'}
        </p>
        {selected && !tool.picking && <div className="flex flex-wrap gap-x-3 text-[10px]">
          <span className="text-amber-300">Довжина</span>
          <span className="text-sky-300">Ширина</span>
          <span className="text-purple-300">Висота</span>
          <span className="text-green-300">Перила</span>
        </div>}
        {working && !tool.quickBuild && <div className="grid grid-cols-2 gap-2">
          {(['a', 'b'] as const).map((end) => {
            const point = draft[end];
            const label = end.toUpperCase();
            return (
              <div className="flex flex-col gap-1.5" key={end}>
                <button type="button" className={`${chip(tool.picking === end)} disabled:opacity-40`}
                  disabled={tool.atLimit || (end === 'b' && !draft.a) || (tool.extending && end === 'a' && !!point)}
                  onClick={() => tool.beginPick(end)}>
                  <span className={end === 'a' ? 'text-sky-100' : 'text-amber-300'}>{label}</span>
                  {point ? 'Переставити' : 'Поставити'}
                </button>
                {point && (tool.heightLocked(end)
                  ? <span className="text-zinc-400">Висота стику {metres(point.y)}</span>
                  : <NumberField label={`Висота ${label}, м`} value={point.y} onCommit={(y) => tool.setHeight(end, y)} />)}
              </div>
            );
          })}
        </div>}
        {draft.a && draft.b && (
          <div className="flex justify-between text-zinc-400">
            <span>Проліт {metres(tool.span)}</span>
            {slope !== null && <span className={slope > maxSlope ? 'text-amber-300' : undefined}>Ухил до {slope.toFixed(1)}°</span>}
          </div>
        )}
        {tool.spanInvalid && <p className="text-amber-300">{spanHint}</p>}
        {tool.overlapping && <p className="text-amber-300">Секція накладається на готовий настил. Зміни ширину або вибери інший край.</p>}
        {slope !== null && slope > maxSlope && (
          <p className="text-amber-300">{isRamp ? `Подовж пандус, щоб його ухил був не більше ${maxSlope}°.`
            : `Персонаж ковзатиме на ухилі понад ${maxSlope}°. ${isPier ? 'Зблизь висоти точок або подовж настил.' : 'Зменш підйом або збільш проліт.'}`}</p>
        )}
      </Section>
      {working && <Section key={String(tool.quickBuild)} title={tool.quickBuild ? 'Налаштування настилу' : straight ? 'Настил та опори' : 'Форма та перила'}
        defaultOpen={!tool.quickBuild}>
        {!straight && <label className="flex items-center justify-between gap-2 text-zinc-400">
          Форма дуги
          <select value={draft.shape} onChange={(event) => tool.setSettings({ shape: event.target.value === 'eased' ? 'eased' : 'round' })}
            className="rounded border border-white/10 bg-zinc-900 px-2 py-1 text-zinc-100">
            <option value="round">Класична</option>
            <option value="eased">Пологі входи</option>
          </select>
        </label>}
        <label className="flex items-center gap-2 text-zinc-300">
          <input type="checkbox" checked={draft.railings && (draft.railSides ? draft.railSides.left && draft.railSides.right : true)}
            onChange={(event) => tool.setSettings({ railings: event.target.checked, railSides: undefined })}
            className="accent-sky-500" />
          {platform ? 'Перила вздовж проходу' : 'Перила з обох боків'}
        </label>
        {fields.filter(([key]) => (key !== 'railHeight' || draft.railings) && (key !== 'rise' || !straight)).map(([key, label]) => (
          <Slider key={key} label={label} value={draft[key]} {...(key === 'width' && isPier ? PIER_WIDTH_RANGE : BRIDGE_RANGES[key])} fmt={metres}
            onChange={(value) => tool.setSettings({ [key]: value })} />
        ))}
        <Slider label="Пари опор під настилом" value={draft.supportCount ?? 0} min={0} max={MAX_BRIDGE_SUPPORTS} step={1}
          fmt={(count) => count ? String(count) : 'Без опор'} onChange={(supportCount) => tool.setSettings({ supportCount })} />
      </Section>}
      {working && isPier && (
        <Section title="Кінець причалу" key={`platform-${tool.quickBuild}`} defaultOpen={!tool.quickBuild}>
          <label className="flex items-center gap-2 text-zinc-300">
            <input type="checkbox" checked={!!platform} className="accent-sky-500"
              onChange={(event) => tool.setSettings({ platform: event.target.checked ? PIER_PLATFORM_DEFAULTS : undefined })} />
            Т-подібний майданчик
          </label>
          {platform && <>
            <Slider label="Виступ з кожного боку" value={platform.overhang} {...PIER_PLATFORM_RANGES.overhang} fmt={metres}
              onChange={(overhang) => tool.setSettings({ platform: { ...platform, overhang } })} />
            <Slider label="Глибина майданчика" value={platform.depth} {...PIER_PLATFORM_RANGES.depth} fmt={metres}
              onChange={(depth) => tool.setSettings({ platform: { ...platform, depth } })} />
          </>}
        </Section>
      )}
      <div className="flex flex-wrap gap-1">
        {working && !tool.quickBuild && <button type="button" disabled={!tool.canApply} className={`${chip(tool.canApply)} disabled:opacity-40`}
          onClick={() => tool.apply()}>
          {selected ? 'Застосувати' : tool.extending ? 'Збудувати секцію' : 'Збудувати міст'}
        </button>}
        {(tool.edited || (selected && tool.picking)) && (
          <button type="button" className={chip(false)} onClick={() => tool.quickBuild ? tool.start(draft.kind) : tool.select(tool.selected)}>
            {tool.quickBuild ? 'Почати заново' : 'Скинути зміни'}
          </button>
        )}
        {selected && (
          <button type="button" className={chip(false)} onClick={() => tool.deleteSelected()}><Trash2 size={13} /> Видалити</button>
        )}
      </div>
    </>
  );
}
