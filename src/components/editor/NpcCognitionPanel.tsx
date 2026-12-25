import { useEffect, useState } from 'react';
import type { WorkerManager } from '../../npc/WorkerManager';
import { WORKER_ROLES } from '../../npc/TaskBoard';
import { WORKER_SCHEDULE } from '../../npc/WorkerNPC';
import { ACTIONS, NEEDS, TRAITS } from '../../npc/cognition/CognitiveCore';
import { EPISODE_LIMIT, EventKind, FACT_LIMIT, WORK_EVENTS } from '../../npc/cognition/CognitiveMemory';
import type { MoodReason, QuarrelCause } from '../../npc/cognition/Temper';
import { Slider, chip } from './EditorWidgets';

const eventName = (kind: number, action: number, detail: number) => {
  if (kind === EventKind.Conversation) return 'розмова';
  if (kind === EventKind.Report) return `з чужих слів · ${WORK_EVENTS[detail - 1] ?? 'work'}`;
  if (ACTIONS[action - 1] === 'work' && detail) return WORK_EVENTS[detail - 1] ?? 'work';
  return ACTIONS[action - 1] ?? 'невідома дія';
};
const actorName = (actor: number) => actor ? `NPC #${actor}` : 'гравець';
const percent = (value: number) => `${value}%`;
const needLabels: Record<typeof NEEDS[number], string> = {
  comfort: 'Комфорт', social: 'Спілкування', fun: 'Розваги',
  rest: 'Відпочинок', curiosity: 'Цікавість', purpose: 'Самореалізація',
};
const actionLabels: Record<typeof ACTIONS[number], string> = {
  work: 'Робота', rest: 'Відпочинок', leisure: 'Дозвілля', eat: 'Їжа',
};
const traitLabels: Record<typeof TRAITS[number], string> = {
  diligence: 'Працьовитість', ambition: 'Амбітність', persistence: 'Наполегливість',
  orderliness: 'Організованість', patience: 'Терплячість', responsibility: 'Відповідальність',
  comfortSeeking: 'Любов до комфорту', caution: 'Обережність', sensitivity: 'Чутливість',
  prudence: 'Розсудливість', calmness: 'Спокій', resilience: 'Стійкість',
  playfulness: 'Грайливість', curiosity: 'Допитливість', sociability: 'Товариськість',
  openness: 'Відкритість', energy: 'Енергійність', spontaneity: 'Спонтанність',
  appetite: 'Апетит', selfControl: 'Самоконтроль', adaptability: 'Адаптивність',
  confidence: 'Упевненість', optimism: 'Оптимізм', independence: 'Самостійність',
};

const jobLabels: Record<typeof WORK_EVENTS[number], string> = {
  water: 'Полив', harvest: 'Збір', plant: 'Посадка', chop: 'Рубання', mine: 'Видобуток',
};
const moodLabels: Record<Exclude<MoodReason, 'none'>, string> = {
  quarrel: 'сварка', promise: 'обіцянка гравця', hunger: 'голод', tired: 'втома', job: 'набридла робота', rain: 'дощ', lonely: 'самотність',
};
const causeLabels: Record<QuarrelCause, string> = {
  jealous: 'забрали улюблену роботу', mess: 'безлад', idle: 'лінощі', noise: 'галас', boss: 'командування', gloom: 'похмурість', mood: 'поганий настрій',
};
const clock = (hour: number) => `${Math.floor(hour)}:${String(Math.floor(hour % 1 * 60)).padStart(2, '0')}`;

export function NpcCognitionPanel({ manager }: { manager: WorkerManager }) {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState<number | null>(null);
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => refresh((tick) => tick + 1), 500);
    return () => window.clearInterval(timer);
  }, [open]);

  const worker = open ? manager.workers.find((entry) => entry.id === id) ?? manager.workers[0] : undefined;
  const snapshot = worker?.cognition.debug(worker.food, worker.energy);
  const { queued, dropped } = manager.cognitiveEventStats;
  const edit = (apply: () => void) => {
    apply();
    refresh((tick) => tick + 1);
  };

  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)} className="space-y-2 rounded bg-black/20 p-2 text-[11px]">
      <summary className="cursor-pointer font-semibold text-zinc-200">NPC Cognitive Core</summary>
      {worker && snapshot ? (
        <>
          <select aria-label="Фермерський NPC" value={worker.id} onChange={(event) => setId(Number(event.target.value))}
            className="w-full rounded bg-zinc-800 p-1 text-zinc-100">
            {manager.workers.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
          <div>Стан: {manager.doingText(worker)} · LOD: {worker.cognitiveLod}</div>
          <label className="flex items-center justify-between gap-2 text-zinc-300">
            Професія
            <select value={worker.role} onChange={(event) => {
              const role = WORKER_ROLES.find((item) => item === event.target.value);
              if (role) edit(() => worker.setRole(role));
            }} className="min-w-0 rounded bg-zinc-800 p-1 text-zinc-100">
              {WORKER_ROLES.map((role) => <option key={role} value={role}>{manager.roleLabel(role)}</option>)}
            </select>
          </label>
          <div>Настрій: {-Math.round(worker.mood.level * 100)} · {worker.mood.grumpy ? 'не в гуморі' : worker.mood.cheerful ? 'чудовий' : 'спокійний'}
            {worker.mood.reason !== 'none' && ` · ${moodLabels[worker.mood.reason]}`}</div>
          <div>Останній вибір: {snapshot.action ?? '—'} · результат: {snapshot.outcome
            ? `${snapshot.outcome.action} ${snapshot.outcome.reward.toFixed(2)}` : '—'}</div>
          <table className="w-full text-left tabular-nums">
            <thead><tr><th>Дія</th><th>Оцінка</th><th>Досвід</th></tr></thead>
            <tbody>{snapshot.scores.map(({ action, score, preference }) => <tr key={action}>
              <td>{action}</td><td>{Number.isFinite(score) ? score.toFixed(2) : '—'}</td><td>{preference.toFixed(2)}</td>
            </tr>)}</tbody>
          </table>
          <details>
            <summary className="cursor-pointer">Робота й розпорядок</summary>
            <p>Прокидається о {clock(WORKER_SCHEDULE.wake + snapshot.dayShift)} · лягає о {clock(WORKER_SCHEDULE.sleep + snapshot.dayShift)}</p>
            <table className="w-full text-left tabular-nums">
              <thead><tr><th>Робота</th><th>Смак</th><th>Навичка</th><th>Зроблено</th></tr></thead>
              <tbody>{snapshot.jobs.map(({ kind, taste, skill, done }) => <tr key={kind}>
                <td>{jobLabels[kind]}</td><td>{taste > 0 ? '+' : ''}{taste.toFixed(2)}</td>
                <td>{percent(Math.round(skill * 100))}</td><td>{done}</td>
              </tr>)}</tbody>
            </table>
          </details>
          <details open>
            <summary className="cursor-pointer">Потреби</summary>
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={chip(false)}
                  onClick={() => edit(() => worker.satisfyNeeds())}>Задовольнити всі потреби</button>
                <button type="button" className={chip(false)} onClick={() => edit(() => {
                  for (const npc of manager.workers) npc.satisfyNeeds();
                })}>Задовольнити потреби всіх NPC</button>
              </div>
              <Slider label="Ситість" value={Math.round(worker.food)} min={0} max={100} step={1} fmt={percent}
                onChange={(value) => edit(() => { worker.food = value; })} />
              <Slider label="Енергія" value={Math.round(worker.energy)} min={0} max={100} step={1} fmt={percent}
                onChange={(value) => edit(() => { worker.energy = value; })} />
              {NEEDS.map((need) => <Slider key={need} label={needLabels[need]}
                value={Math.round((1 - snapshot.needs[need]) * 100)} min={0} max={100} step={1} fmt={percent}
                onChange={(value) => edit(() => worker.cognition.setNeed(need, 1 - value / 100))} />)}
            </div>
          </details>
          <details>
            <summary className="cursor-pointer">Риси характеру</summary>
            <div className="mt-2 space-y-2">
              <button type="button" disabled={!snapshot.customTraits} className={`${chip(false)} disabled:opacity-50`}
                onClick={() => edit(() => worker.cognition.resetTraits())}>Повернути початковий характер</button>
              {snapshot.traits.map(({ name, value }) => <Slider key={name} label={traitLabels[name]}
                value={Math.round(value * 100)} min={0} max={100} step={1} fmt={percent}
                onChange={(next) => edit(() => worker.cognition.setTrait(name, next / 100))} />)}
            </div>
          </details>
          <details>
            <summary className="cursor-pointer">Вага досвіду</summary>
            <div className="mt-2 space-y-2">
              {snapshot.scores.map(({ action, preference }) => <Slider key={action} label={actionLabels[action]}
                value={Math.round(preference * 100)} min={-35} max={35} step={1}
                fmt={(value) => `${value > 0 ? '+' : ''}${(value / 100).toFixed(2)}`}
                onChange={(value) => edit(() => worker.cognition.setPreference(action, value / 100))} />)}
            </div>
          </details>
          <details>
            <summary className="cursor-pointer">Манера мовлення</summary>
            {Object.entries({ talkative: 'Балакучість', polite: 'Ввічливість', direct: 'Прямота',
              expressive: 'Емоційність', humor: 'Схильність жартувати' } as const).map(([key, label]) => (
              <div key={key} className="flex justify-between">
                <span>{label}</span><span>{percent(Math.round(worker.cognition.speechProfile[key] * 100))}</span>
              </div>
            ))}
          </details>
          <details>
            <summary className="cursor-pointer">Довіра й особистий запас</summary>
            <p>Довіра до гравця · {worker.cognition.player.trust}</p>
            {worker.cognition.player.promise > 0 && <p>Чекає на обіцяне яблуко</p>}
            <p>{worker.hasSnack ? 'У запасі 1 яблуко' : 'Особистий запас порожній'}</p>
            <ul className="max-h-32 overflow-auto tabular-nums">
              {manager.workers.filter((entry) => entry !== worker).map((entry) => {
                const trust = worker.trustFor(entry.slot);
                const quarrel = worker.cognition.quarrelWith(entry.slot);
                return <li key={entry.id}>{entry.name} · {trust > 0 ? '+' : ''}{Math.round(trust * 100)}
                  {quarrel && ` · сварка: ${causeLabels[quarrel.cause]}`}
                  {worker.cognition.owesApology(entry.slot) && ' · варто вибачитися'}</li>;
              })}
            </ul>
          </details>
          <div>Черга подій: {queued} · пропущено подій: {dropped}</div>
          <details>
            <summary className="cursor-pointer">Епізоди {snapshot.memory.episodes}/{EPISODE_LIMIT}</summary>
            {snapshot.recent.length === 0 ? <p>Записів поки немає.</p> : <ol className="space-y-1">
              {snapshot.recent.map((entry, i) => <li key={i}>
                {actorName(entry.actor)} · {eventName(entry.kind, entry.action, entry.detail)} · {entry.witnessed ? 'сприйнято' : `власний досвід ${entry.reward.toFixed(2)}`}
                <span className="block text-zinc-400">{entry.kind === EventKind.Report
                  ? `${entry.minute} хв · ${actorName(entry.source)} · ${entry.confidence}/255`
                  : `${entry.minute} хв · (${entry.x}, ${entry.y}, ${entry.z})`}</span>
              </li>)}
            </ol>}
          </details>
          <details>
            <summary className="cursor-pointer">Факти {snapshot.memory.facts}/{FACT_LIMIT}</summary>
            {snapshot.facts.length === 0 ? <p>Записів поки немає.</p> : <ul className="max-h-36 space-y-1 overflow-auto">
              {snapshot.facts.map((fact) => <li key={`${fact.kind}:${fact.actor}:${fact.action}:${fact.detail}`}>
                {actorName(fact.actor)} · {eventName(fact.kind, fact.action, fact.detail)} · {fact.times} × · {fact.minute} хв
              </li>)}
            </ul>}
          </details>
        </>
      ) : open && <p className="text-zinc-400">На фермі немає працівників.</p>}
    </details>
  );
}
