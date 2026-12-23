import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUp, LogOut, Octagon } from 'lucide-react';
import type { InputManager } from '../input/InputManager';
import { t } from '../i18n/i18n';
import type { BulldozerControlState } from '../vehicle/BulldozerController';
import type { RideKind } from './promptStore';

/** Half the distance (px) the thumb travels from straight ahead to full lock. */
const STEER_TRAVEL = 62;
const STEER_DEAD_ZONE = 0.1;

const shell = 'pointer-events-auto touch-none select-none border-2 shadow-[0_4px_14px_rgba(60,40,10,0.28)] flex items-center justify-center';
const light = 'bg-[#fffaf0]/92 text-[#4a3b2a] border-[#e9dcc3]';

/** Down until the finger lifts, wherever it slides meanwhile (the pointer is captured). */
const HoldButton: React.FC<{ label: string; onHold(down: boolean): void; className: string; children: React.ReactNode }> = ({
  label, onHold, className, children,
}) => {
  const pointer = useRef<number | null>(null);
  const [down, setDown] = useState(false);
  const end = (e: React.PointerEvent) => {
    if (e.pointerId !== pointer.current) return;
    pointer.current = null;
    setDown(false);
    onHold(false);
  };
  return (
    <button
      type="button"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault();
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDown(true);
        onHold(true);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      className={`${shell} ${className} transition-transform ${down ? 'scale-90 brightness-90' : ''}`}
    >
      {children}
    </button>
  );
};

/** Analog steering: the further the thumb is from the middle, the sharper the turn. */
const SteeringPad: React.FC<{ onSteer(value: number): void }> = ({ onSteer }) => {
  const pointer = useRef<number | null>(null);
  const [offset, setOffset] = useState(0);
  const steer = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const raw = Math.max(-1, Math.min(1, (e.clientX - box.left - box.width / 2) / STEER_TRAVEL));
    setOffset(raw * STEER_TRAVEL);
    // Rescaled past the dead zone, so the steering starts from zero instead of jumping
    onSteer(Math.sign(raw) * Math.max(0, (Math.abs(raw) - STEER_DEAD_ZONE) / (1 - STEER_DEAD_ZONE)));
  };
  const end = (e: React.PointerEvent) => {
    if (e.pointerId !== pointer.current) return;
    pointer.current = null;
    setOffset(0);
    onSteer(0);
  };
  return (
    <div
      id="touch-steering"
      role="group"
      aria-label={t('drive.steer')}
      onPointerDown={(e) => {
        e.preventDefault();
        if (pointer.current !== null) return;
        pointer.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        steer(e);
      }}
      onPointerMove={(e) => {
        if (e.pointerId === pointer.current) steer(e);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      className={`${shell} absolute bottom-6 left-3 short:bottom-4 h-20 w-48 max-[410px]:w-40 max-[345px]:w-36 rounded-full bg-[#fffaf0]/35 border-[#fffaf0]/80`}
    >
      <ChevronLeft className="absolute left-2 w-7 h-7 text-white drop-shadow" />
      <ChevronRight className="absolute right-2 w-7 h-7 text-white drop-shadow" />
      <div
        className={`w-14 h-14 rounded-full border-2 shadow-lg pointer-events-none ${light}`}
        style={{ transform: `translateX(${offset}px)` }}
      />
    </div>
  );
};

/**
 * Driving on a phone: the left thumb steers, the right thumb works the pedals. Steering and gas are
 * apart (unlike the walking joystick), so a turn never lifts the foot off the gas.
 */
export const TouchDriveControls: React.FC<{ ride: RideKind; dozer: BulldozerControlState; inputManager: InputManager }> = ({
  ride, dozer, inputManager,
}) => {
  // Leaving the vehicle (or a menu taking the screen) with a pedal down must not leave it pressed
  useEffect(() => {
    inputManager.resetTouchControls();
    // The hotbar steps aside for the steering and the pedals (see GameHUD)
    document.documentElement.dataset.driving = '1';
    return () => {
      inputManager.resetTouchControls();
      delete document.documentElement.dataset.driving;
    };
  }, [inputManager, ride]);

  const drive = inputManager.touchDrive;
  const bladeUp = dozer === 'raised';
  const small = 'w-12 h-12 rounded-full';

  return (
    <div className="[html[data-building]_&]:hidden">
      <SteeringPad onSteer={(value) => { drive.steer = value; }} />

      <div className="absolute bottom-6 right-3 short:bottom-4 flex flex-col items-end gap-3 short:gap-2">
        <div className="flex items-center gap-2">
          {ride === 'bulldozer' && (
            <button
              type="button"
              aria-pressed={!bladeUp}
              onClick={() => { inputManager.touchState.bladeToggleJustPressed = true; }}
              className={`${shell} ${light} h-12 rounded-full gap-1.5 px-3 text-xs font-semibold active:scale-90 ${bladeUp ? '' : '!bg-amber-100'}`}
            >
              {bladeUp ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
              {t(bladeUp ? 'dozer.lowerBlade' : 'dozer.raiseBlade')}
            </button>
          )}
          {(ride === 'moped' || ride === 'boat') && (
            <HoldButton label={t('drive.boost')} onHold={(on) => { drive.boost = on; }} className={`${small} !bg-amber-400 text-white border-amber-300`}>
              <ChevronsUp className="w-6 h-6" />
            </HoldButton>
          )}
          <HoldButton label={t('drive.handbrake')} onHold={(on) => { drive.handbrake = on; }} className={`${small} ${light}`}>
            <Octagon className="w-5 h-5" />
          </HoldButton>
          <button
            type="button"
            aria-label={t('dozer.exit')}
            onClick={() => { inputManager.touchState.interactJustPressed = true; }}
            className={`${shell} ${small} ${light} active:scale-90`}
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
        <div className="flex items-end gap-3">
          <HoldButton label={t('drive.reverse')} onHold={(on) => { drive.reverse = on; }} className="w-16 h-16 rounded-2xl bg-rose-500/90 text-white border-rose-300">
            <ArrowDown className="w-7 h-7" />
          </HoldButton>
          <HoldButton label={t('drive.gas')} onHold={(on) => { drive.gas = on; }} className="w-[72px] h-24 short:h-20 rounded-2xl bg-emerald-500/90 text-white border-emerald-300">
            <ArrowUp className="w-9 h-9" />
          </HoldButton>
        </div>
      </div>
    </div>
  );
};
