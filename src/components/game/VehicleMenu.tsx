import { Bike, CarFront, Ship, Tractor, X } from 'lucide-react';
import type { VehicleChoice } from '../../engine/GameEngine';
import { t } from '../../i18n/i18n';

const choices = [
  { id: 'zaz', label: 'vehicle.zaz', Icon: CarFront },
  { id: 'moped', label: 'vehicle.moped', Icon: Bike },
  { id: 'boat', label: 'vehicle.boat', Icon: Ship },
  { id: 'bulldozer', label: 'vehicle.bulldozer', Icon: Tractor },
] as const;

export function VehicleMenu({ onChoose, onClose }: {
  onChoose(choice: VehicleChoice): void;
  onClose(): void;
}) {
  return (
    <div className="pointer-events-auto absolute inset-0 z-50 grid place-items-center bg-black/35 px-4" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="vehicle-menu-title"
        className="w-full max-w-sm rounded-3xl border border-[#e9dcc3] bg-[#fffaf0] p-5 text-[#4a3b2a] shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="vehicle-menu-title" className="text-lg font-bold">{t('hud.vehicles')}</h2>
          <button type="button" aria-label={t('vehicle.close')} onClick={onClose} className="rounded-lg p-2 hover:bg-[#efe4cf]">
            <X size={18} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {choices.map(({ id, label, Icon }, index) => (
            <button
              key={id}
              type="button"
              autoFocus={index === 0}
              className="flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl border border-[#e9dcc3] bg-white p-3 text-sm font-semibold hover:bg-[#efe4cf] focus-visible:outline-2 focus-visible:outline-amber-700"
              onClick={() => onChoose(id)}
            >
              <Icon size={22} aria-hidden="true" />
              {t(label)}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
