import React from 'react';
import { InventoryManager } from '../inventory/InventoryManager';
import { FarmingInteractionHUD } from './FarmingInteractionHUD';
import { GatherPromptHUD } from './GatherPromptHUD';
import { useFarmingPrompt, useGatherPrompt, useRide } from './promptStore';

/** Field and gathering prompts; re-renders on its own when a prompt changes (see promptStore). */
export const InteractionPrompts: React.FC<{ inventoryManager: InventoryManager; onOpenInventory: () => void }> = ({
  inventoryManager,
  onOpenInventory,
}) => {
  const farmingPrompt = useFarmingPrompt();
  const gatherPrompt = useGatherPrompt();
  // The character's abilities pause while driving, so their last prompt would stay on the screen
  const driving = useRide() !== null;
  if (driving) return null;
  return (
    <>
      <FarmingInteractionHUD prompt={farmingPrompt} inventoryManager={inventoryManager} onOpenInventory={onOpenInventory} />
      {gatherPrompt && !farmingPrompt && <GatherPromptHUD prompt={gatherPrompt} />}
    </>
  );
};
