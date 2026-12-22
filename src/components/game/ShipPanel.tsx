import React, { useEffect, useReducer, useState } from 'react';
import { Anchor, ArrowDownToLine, Backpack, Package, Ship } from 'lucide-react';
import { GameplayManager } from '../../gameplay/GameplayManager';
import { InventoryManager } from '../../inventory/InventoryManager';
import { InventoryItem } from '../../inventory/types/InventoryTypes';
import { t, useLang } from '../../i18n/i18n';
import { Shell } from './ActivityPanels';
import { Section, Tile } from './StoragePanel';

/** Loading the cargo ship: its hold on top, the farm storage and the backpack below. A tap moves a stack. */
export const ShipPanel: React.FC<{ gameplay: GameplayManager; inventory: InventoryManager; onClose(): void }> = ({ gameplay, inventory, onClose }) => {
  useLang();
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => inventory.subscribe(() => tick()), [inventory]);
  useEffect(() => gameplay.storage?.subscribe(() => tick()), [gameplay]);
  useEffect(() => gameplay.harbor?.subscribe(() => tick()), [gameplay]);
  const [one, setOne] = useState(false);

  const rows = (list: { itemId: string; amount: number }[]) => list
    .map(({ itemId, amount }) => ({ item: inventory.getItem(itemId), count: amount }))
    .filter((r): r is { item: InventoryItem; count: number } =>
      !!r.item && r.item.category !== 'tools' && r.count > 0 && gameplay.shipPrice(r.item.id) > 0);
  const aboard = rows(gameplay.harbor?.list() ?? []);
  const stored = rows(gameplay.storage?.list() ?? []);
  const pack = rows(inventory.getItems().map((it) => ({ itemId: it.id, amount: it.count })));
  const loaded = gameplay.harbor?.loaded ?? 0;
  const max = gameplay.shipCapacity;

  return (
    <Shell title={t('ship.title')} icon={<Ship className="w-5 h-5 text-sky-700" />} onClose={onClose}>
      <div className="flex items-center gap-2 text-xs font-bold">
        <div className="flex-1 h-3 rounded-full bg-[#f3e8d2] overflow-hidden">
          <div className="h-full bg-sky-600 transition-[width]" style={{ width: `${(loaded / max) * 100}%` }} />
        </div>
        <span className="tabular-nums">{t('ship.hold', { n: loaded, max })}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => gameplay.loadShipCrops()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 text-white active:scale-95 transition"
        >
          <ArrowDownToLine className="w-4 h-4" />
          {t('ship.fill')}
        </button>
        <button
          disabled={loaded === 0}
          onClick={() => gameplay.sendShip()}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-sky-700 text-white disabled:bg-[#d8cbb0] active:scale-95 transition"
        >
          <Anchor className="w-4 h-4" />
          {t('ship.send', { n: gameplay.shipEarnings })}
        </button>
        <div className="ml-auto flex rounded-xl bg-[#f3e8d2] p-0.5 text-[11px] font-bold">
          {[false, true].map((v) => (
            <button key={String(v)} onClick={() => setOne(v)} className={`px-2.5 py-1 rounded-lg transition ${one === v ? 'bg-white shadow-sm' : 'text-[#8a7556]'}`}>
              {v ? t('storage.one') : t('storage.all')}
            </button>
          ))}
        </div>
      </div>

      <Section icon={<Ship className="w-4 h-4" />} title={t('ship.aboard')} empty={!aboard.length}>
        {aboard.map(({ item, count }) => (
          <Tile key={item.id} item={item} count={count} onClick={() => gameplay.unloadShip(item.id, one ? 1 : count)} />
        ))}
      </Section>
      <Section icon={<Package className="w-4 h-4" />} title={t('ship.farm')} empty={!stored.length}>
        {stored.map(({ item, count }) => (
          <Tile key={item.id} item={item} count={count} onClick={() => gameplay.loadShip('storage', item.id, one ? 1 : count)} />
        ))}
      </Section>
      <Section icon={<Backpack className="w-4 h-4" />} title={t('storage.backpack')} empty={!pack.length}>
        {pack.map(({ item, count }) => (
          <Tile key={item.id} item={item} count={count} onClick={() => gameplay.loadShip('backpack', item.id, one ? 1 : count)} />
        ))}
      </Section>
      <div className="text-[11px] text-[#8a7556] text-center leading-snug mt-1">{t('ship.hint')}</div>
    </Shell>
  );
};
