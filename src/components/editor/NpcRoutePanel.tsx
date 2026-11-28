import { useEffect, useState } from 'react';
import type { NpcRouteTester } from '../../navigation/NpcRouteTester';
import { chip, Section } from './EditorWidgets';

const SOURCES = { direct: 'Пряма', roads: 'Граф доріг', grid: 'Сітка', none: '—' };
const OUTCOMES = { complete: 'Повний', partial: 'Частковий', unreachable: 'Шлях відсутній' };
const STATUS = {
  idle: '', queued: 'Готую граф і перевіряю точки…', walking: 'NPC іде до цілі',
  arrived: 'NPC дійшов до цілі', stalled: 'NPC не дійшов до цілі',
  invalid: 'Обери прохідні точки на землі', changed: 'Світ змінився під час порівняння. Запусти його ще раз.',
};

export function NpcRoutePanel({ tester }: { tester: NpcRouteTester }) {
  const [, render] = useState(0);
  useEffect(() => tester.subscribe(() => render((value) => value + 1)), [tester]);
  const { picking, status, result, benchmarking, benchmarkResults } = tester;
  const hasPoints = !!tester.start && !!tester.goal;
  const message = picking === 'start' ? 'ЛКМ по землі, щоб задати старт'
    : picking === 'goal' ? 'ЛКМ по землі, щоб задати ціль'
    : benchmarking ? `Порівняння пошуку · ${benchmarkResults.length} з 6 серій` : STATUS[status];

  return (
    <Section title="Тест маршруту NPC">
      <button className={chip(!!picking)} aria-pressed={!!picking} onClick={() => picking ? tester.stop() : tester.arm()}>
        {picking ? 'Скасувати вибір' : 'Вказати старт і ціль'}
      </button>
      {hasPoints && <div className="grid grid-cols-2 gap-1">
        <button className={chip(false)} onClick={() => tester.run()}>Повторити прохід</button>
        <button className={chip(benchmarking)} onClick={() => benchmarking ? tester.stop() : tester.compare()}>
          {benchmarking ? 'Зупинити замір' : 'Порівняти з сіткою'}
        </button>
      </div>}
      {message && <p role="status" className="text-[11px] text-zinc-300">{message}</p>}
      {result && !benchmarking && (
        <div className="space-y-1 text-[11px] text-zinc-300">
          <div className="flex justify-between gap-2"><span>{SOURCES[result.source]} · {OUTCOMES[result.outcome]}</span>
            <span className="tabular-nums">{result.ms.toFixed(2)} мс · {result.samples} клітин</span></div>
          <div className="flex flex-wrap gap-x-3"><span className="text-pink-300">Маршрут</span>
            {result.roadLegs.length > 0 && <span className="text-yellow-300">Використані ребра</span>}</div>
        </div>
      )}
      {hasPoints && (status === 'walking' || status === 'queued') && <button className={chip(false)} onClick={() => tester.stop()}>Зупинити NPC</button>}
      {tester.start && <button className={chip(false)} onClick={() => tester.clear()}>Очистити тест</button>}
      {benchmarkResults.length > 0 && (
        <div className="space-y-1 overflow-x-auto">
          <p className="text-[10px] text-zinc-400">Одна пара точок для всіх NPC. Спершу порожній кеш, потім повтор серії.</p>
          <table className="w-full text-left text-[10px] tabular-nums text-zinc-300">
            <thead className="text-zinc-400"><tr><th>NPC</th><th>Пошук</th><th>Перший</th><th>Повтор P95</th><th>Частк./без</th></tr></thead>
            <tbody>{benchmarkResults.map((row) => (
              <tr key={`${row.count}:${row.mode}`} className="border-t border-white/10 align-top">
                <td>{row.count}</td><td>{row.mode === 'roads' ? 'З графом' : 'Сітка'}</td>
                <td>{row.cold.ms.toFixed(2)} мс<br />{row.cold.samples} кл.</td>
                <td>{row.warmP95.toFixed(2)} мс<br />{row.warmAverageSamples.toFixed(1)} кл.</td>
                <td title={`Повторів через граф: ${row.warmRoads} з ${row.count}`}>
                  {row.warmPartial}/{row.warmUnreachable}
                  {row.mode === 'roads' && <><br />{row.warmRoads} граф</>}
                </td>
              </tr>
            ))}</tbody>
          </table>
          <p className="text-[10px] text-zinc-400">Кл. — нові фізичні проби. Частк./без — часткові маршрути й запити без шляху в повторній серії.</p>
        </div>
      )}
    </Section>
  );
}
