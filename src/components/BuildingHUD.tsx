import { t, useLang, localName } from '../i18n/i18n';
import type { TKey } from '../i18n/en';
import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  LayoutGrid,
  Square,
  Box,
  Columns,
  Columns2,
  AppWindow,
  DoorOpen,
  DoorClosed,
  TrendingUp,
  Home,
  MoveVertical,
  Grid2X2,
  Hammer,
  RotateCw,
  Magnet,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Fence,
  Armchair,
  Sofa,
  BedSingle,
  BedDouble,
  Table2,
  Archive,
  LampDesk,
  Library,
  Lamp,
  LampCeiling,
  Warehouse,
  Landmark,
  Flame,
  BrickWall,
  X,
  ScrollText,
  FilePlus2,
  SlidersHorizontal,
} from 'lucide-react';
import { BuildingPieceType, BuildingTelemetry, DormerAction, HouseRoofKind, PieceCategory } from '../building/types/BuildingTypes';
import { DORMER_STYLES } from '../building/RoofDormers';
import { CURTAIN_STYLES, type CurtainStyle } from '../building/CurtainSettings';
import { STARTER_BLUEPRINT_ID } from '../building/BuildingBlueprint';
import { BUILDING_PIECES } from '../building/config/BuildingPiecesConfig';
import buildingAtlasUrl from '../building/building-previews.webp?url';
import buildingAtlas from '../building/building-previews.json';
import { DEFAULT_ROOF_STYLE, ROOF_STYLES, RoofStyle } from '../building/ProceduralRoofSystem';
import { DEFAULT_ROOF_ATTIC_FINISH, ROOF_ATTIC_FINISHES } from '../building/WallpaperCatalog';
import { InputManager } from '../input/InputManager';
import { AimStatus, Chip, Crosshair, ModeBar, PrimaryAction, Shelf, ShelfCard, ShelfSection, ToolButton, ToolColumn, panel } from './buildui/BuildUI';
import { RadialBuildMenu, placeButtonStyle, ringPreviewSize, useRadialSize, type RadialGroup } from './buildui/RadialBuildMenu';

const WindowGlyph: React.FC<{ shape: 'single' | 'arch' | 'palladian' | 'round' | 'bay' }> = ({ shape }) => (
  <svg viewBox="0 0 32 32" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shape === 'bay' ? <path d="M3 6l7-5h12l7 5M3 6l6 3h14l6-3v19l-6 3H9l-6-3zM9 9v19M23 9v19M3 14l6 3h14l6-3" /> :
      shape === 'round' ? <><circle cx="16" cy="16" r="10" /><path d="M6 16h20M16 6v20M9 9l14 14M23 9 9 23" /></> :
      shape === 'arch' || shape === 'palladian' ? <><path d="M5 27V14a11 11 0 0 1 22 0v13M5 27h22" />
        {shape === 'palladian' && <><path d="M16 5v22M7 16h18M16 16 9 8M16 16l7-8" /></>}</> :
        <><rect x="6" y="4" width="20" height="24" rx="1" /><path d="M6 16h20" /></>}
  </svg>
);

interface BuildingHUDProps {
  telemetry: BuildingTelemetry;
  inputManager?: InputManager;
  onToggleBuildMode: () => void;
  onTogglePaintMode?: () => void;
  onSelectPiece: (type: BuildingPieceType) => void;
  onSelectBlueprint: (id: string) => void;
  onStartBlueprintSelection: () => void;
  onCancelBlueprintTool: () => void;
  onSaveSelectedBlueprint: (name: string) => void;
  onRotatePiece: () => void;
  onToggleSnap: () => void;
  onDemolish: () => void;
  onPlace: () => void;
  onConfirmWalls: () => void;
  onConfirmFloors?: () => void;
  onConfirmFoundations?: () => void;
  onConfirmAll?: () => void;
  /** Restyles the selected roof and sets the style for new ones */
  onSetRoofStyle?: (style: RoofStyle) => void;
  onSetRoofAtticFinish?: (finish: string) => void;
  onToggleGableWindowTool?: () => void;
  onSetCurtainStyle: (id: string, style?: CurtainStyle) => void;
  onToggleCurtain: (id: string) => void;
  /** Picks the whole-house roof tool: the next wall clicked gets that roof over its house */
  onSelectHouseRoofTool?: (kind: HouseRoofKind) => void;
  /** Dormer panel of the selected roof */
  onDormerAction?: (action: DormerAction) => void;
}

/** Whole-house roofs in the roofs shelf (orange): pick one, then click a wall of the house */
const HOUSE_ROOF_ITEMS: Array<{ kind: HouseRoofKind; name: TKey; icon: React.ReactNode }> = [
  { kind: 'gable', name: 'build.houseRoof.gable', icon: <Home className="w-5 h-5" /> },
  { kind: 'hip', name: 'build.houseRoof.hip', icon: <Box className="w-5 h-5" /> },
  { kind: 'gambrel', name: 'build.houseRoof.gambrel', icon: <Warehouse className="w-5 h-5" /> },
  { kind: 'mansard', name: 'build.houseRoof.mansard', icon: <Landmark className="w-5 h-5" /> },
];

interface PieceItemConfig {
  type: BuildingPieceType;
  category: PieceCategory;
  slot?: number;
  icon: React.ReactNode;
  dimBadge: string;
}

const ROOF_SWATCHES: Record<RoofStyle, string> = {
  barkwood: '#543929', sunrise: '#96623a', mission: '#a04d2f', blue_slate: '#4f6270',
  scalloped_clay: '#587662', standing_seam: '#445e5e', thatch: '#9f7c44',
};

const PIECE_ITEMS: PieceItemConfig[] = [
  // Floors
  {
    type: BuildingPieceType.WOOD_FLOOR_2X2,
    category: PieceCategory.FLOORS,
    slot: 1,
    icon: <Square className="w-5 h-5" />,
    dimBadge: '2x2м',
  },
  {
    type: BuildingPieceType.STONE_FOUNDATION_2X2,
    category: PieceCategory.FLOORS,
    slot: 2,
    icon: <Box className="w-5 h-5" />,
    dimBadge: '2x2м',
  },

  // Walls
  {
    type: BuildingPieceType.WOOD_WALL_2X3,
    category: PieceCategory.WALLS,
    slot: 1,
    icon: <Columns2 className="w-5 h-5" />,
    dimBadge: '2x3м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_2X1,
    category: PieceCategory.WALLS,
    slot: 2,
    icon: <Columns2 className="w-5 h-5" />,
    dimBadge: '2x1м',
  },

  // Windows
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_1X2,
    category: PieceCategory.WINDOWS,
    slot: 1,
    icon: <AppWindow className="w-5 h-5" />,
    dimBadge: '1x2м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_1X1_5,
    category: PieceCategory.WINDOWS,
    slot: 2,
    icon: <AppWindow className="w-5 h-5" />,
    dimBadge: '1x1.5м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_2X2,
    category: PieceCategory.WINDOWS,
    slot: 3,
    icon: <AppWindow className="w-5 h-5" />,
    dimBadge: '2x2м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_SINGLE_HUNG,
    category: PieceCategory.WINDOWS,
    slot: 4,
    icon: <WindowGlyph shape="single" />,
    dimBadge: '1x2м · підвісне',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_ARCH,
    category: PieceCategory.WINDOWS,
    slot: 5,
    icon: <WindowGlyph shape="arch" />,
    dimBadge: '1x2м · арка',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_PALLADIAN,
    category: PieceCategory.WINDOWS,
    slot: 6,
    icon: <WindowGlyph shape="palladian" />,
    dimBadge: '1x2м · палладіанське',
  },
  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_ROUND,
    category: PieceCategory.WINDOWS,
    slot: 7,
    icon: <WindowGlyph shape="round" />,
    dimBadge: '1x1м · кругле',
  },

  {
    type: BuildingPieceType.WOOD_WALL_WINDOW_BAY,
    category: PieceCategory.WINDOWS,
    slot: 8,
    icon: <WindowGlyph shape="bay" />,
    dimBadge: '2,5×1,5 м',
  },

  // Doors & Doorways
  {
    type: BuildingPieceType.WOOD_WALL_DOORWAY_2X2,
    category: PieceCategory.DOORS,
    slot: 1,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '2x2м (Пройм)',
  },
  {
    type: BuildingPieceType.WOOD_WALL_DOORWAY_1X2,
    category: PieceCategory.DOORS,
    slot: 2,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '1x2м (Пройм)',
  },
  {
    type: BuildingPieceType.WOOD_DOOR_SINGLE,
    category: PieceCategory.DOORS,
    slot: 3,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '1x2м (Одинарні)',
  },
  {
    type: BuildingPieceType.WOOD_DOOR_DOUBLE,
    category: PieceCategory.DOORS,
    slot: 4,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '2x2м (Двостулкові)',
  },
  {
    type: BuildingPieceType.DOOR_GRAND_SIDELITES_2X2,
    category: PieceCategory.DOORS,
    slot: 5,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '2x2м (Парадні)',
  },
  {
    type: BuildingPieceType.DOOR_WHITE_2PANEL_1X2,
    category: PieceCategory.DOORS,
    slot: 6,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: '1x2м (Шейкер)',
  },
  {
    type: BuildingPieceType.DOOR_COTTAGE_WINDOW_1X2,
    category: PieceCategory.DOORS,
    slot: 7,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: '1x2м (Котеджні)',
  },
  {
    type: BuildingPieceType.DOOR_COLONIAL_6PANEL_1X2,
    category: PieceCategory.DOORS,
    slot: 8,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: '1x2м (Колоніальні)',
  },

  {
    type: BuildingPieceType.WOOD_DOOR_ARCH,
    category: PieceCategory.DOORS,
    slot: 9,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: '1×2 м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_1X2,
    category: PieceCategory.DOORS,
    slot: 10,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '1×2 м',
  },
  {
    type: BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_2X2,
    category: PieceCategory.DOORS,
    slot: 11,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: '2×2 м',
  },
  {
    type: BuildingPieceType.DOOR_FRENCH_2X2,
    category: PieceCategory.DOORS,
    slot: 12,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: '2×2 м',
  },

  // Stairs
  {
    type: BuildingPieceType.WOOD_STAIRS_2X1,
    category: PieceCategory.STAIRS,
    slot: 1,
    icon: <TrendingUp className="w-5 h-5" />,
    dimBadge: '2×2 м · ↑ 1 м',
  },
  {
    type: BuildingPieceType.WOOD_STAIRS_2X3,
    category: PieceCategory.STAIRS,
    slot: 2,
    icon: <TrendingUp className="w-5 h-5" />,
    dimBadge: '2×4 м · ↑ 3 м',
  },

  // Roofs (Sims 4 Procedural System - Gable, Hip & Shed)
  {
    type: BuildingPieceType.ROOF_GABLE_2X2,
    category: PieceCategory.ROOFS,
    slot: 1,
    icon: <Home className="w-5 h-5" />,
    dimBadge: '2-похилий',
  },
  {
    type: BuildingPieceType.ROOF_HIP_2X2,
    category: PieceCategory.ROOFS,
    slot: 2,
    icon: <Box className="w-5 h-5" />,
    dimBadge: '4-похилий',
  },
  {
    type: BuildingPieceType.ROOF_SHED_2X2,
    category: PieceCategory.ROOFS,
    slot: 3,
    icon: <Home className="w-5 h-5" />,
    dimBadge: '1-похилий',
  },
  {
    type: BuildingPieceType.ROOF_GAMBREL_2X2,
    category: PieceCategory.ROOFS,
    slot: 4,
    icon: <Home className="w-5 h-5" />,
    dimBadge: 'Ламаний',
  },
  {
    type: BuildingPieceType.ROOF_MANSARD_2X2,
    category: PieceCategory.ROOFS,
    slot: 5,
    icon: <Box className="w-5 h-5" />,
    dimBadge: 'Мансардний',
  },

  // Pillars
  {
    type: BuildingPieceType.WOOD_POLE_2M,
    category: PieceCategory.PILLARS,
    icon: <MoveVertical className="w-5 h-5" />,
    dimBadge: '0.2x2м',
  },
  {
    type: BuildingPieceType.CHECKER_PILLAR_1M,
    category: PieceCategory.PILLARS,
    icon: <Box className="w-5 h-5" />,
    dimBadge: '0.4x1м (Чекер)',
  },
  {
    type: BuildingPieceType.CORNER_RUSTICATED_QUOIN_1M,
    category: PieceCategory.PILLARS,
    icon: <Grid2X2 className="w-5 h-5" />,
    dimBadge: '0.4x1м (Русти)',
  },

  // Railings & Fences
  {
    type: BuildingPieceType.WOOD_RAILING_2M,
    category: PieceCategory.RAILINGS,
    slot: 1,
    icon: <Fence className="w-5 h-5" />,
    dimBadge: '2х1м (Прямі)',
  },
  {
    type: BuildingPieceType.WOOD_RAILING_1M,
    category: PieceCategory.RAILINGS,
    slot: 2,
    icon: <Fence className="w-4 h-4" />,
    dimBadge: '1х1м (Прямі)',
  },
  {
    type: BuildingPieceType.WHITE_DECORATIVE_FENCE_1M,
    category: PieceCategory.RAILINGS,
    slot: 3,
    icon: <Fence className="w-5 h-5" />,
    dimBadge: '1х1м (Білий)',
  },
  {
    type: BuildingPieceType.WOOD_STAIR_RAILING_2X1,
    category: PieceCategory.RAILINGS,
    slot: 4,
    icon: <TrendingUp className="w-5 h-5" />,
    dimBadge: '↑ 1 м',
  },
  {
    type: BuildingPieceType.WOOD_STAIR_RAILING_2X3,
    category: PieceCategory.RAILINGS,
    slot: 5,
    icon: <TrendingUp className="w-5 h-5" />,
    dimBadge: '↑ 3 м',
  },

  // Greenhouse (glasshouse)
  {
    type: BuildingPieceType.GLASS_WALL_2X3,
    category: PieceCategory.GREENHOUSE,
    slot: 1,
    icon: <Columns2 className="w-5 h-5" />,
    dimBadge: '2x3м',
  },
  {
    type: BuildingPieceType.GLASS_WALL_1X3,
    category: PieceCategory.GREENHOUSE,
    slot: 2,
    icon: <Columns className="w-5 h-5" />,
    dimBadge: '1x3м',
  },
  {
    type: BuildingPieceType.GLASS_DOORWAY_1X3,
    category: PieceCategory.GREENHOUSE,
    slot: 3,
    icon: <DoorOpen className="w-5 h-5" />,
    dimBadge: 'Вхід',
  },
  {
    type: BuildingPieceType.GLASS_DOOR_1X3,
    category: PieceCategory.GREENHOUSE,
    slot: 4,
    icon: <DoorClosed className="w-5 h-5" />,
    dimBadge: 'Двері',
  },
  {
    type: BuildingPieceType.GLASS_ROOF_GABLE_2X2,
    category: PieceCategory.GREENHOUSE,
    slot: 5,
    icon: <Home className="w-5 h-5" />,
    dimBadge: '2-похилий',
  },
  {
    type: BuildingPieceType.GLASS_ROOF_SHED_2X2,
    category: PieceCategory.GREENHOUSE,
    slot: 6,
    icon: <Home className="w-5 h-5" />,
    dimBadge: '1-похилий',
  },

  // Furniture
  { type: BuildingPieceType.ROOF_STONE_CHIMNEY, category: PieceCategory.ROOFS, icon: <BrickWall className="w-5 h-5" />, dimBadge: '0.9×0.8 м' },
  { type: BuildingPieceType.FURN_STONE_FIREPLACE, category: PieceCategory.FURNITURE, icon: <Flame className="w-5 h-5" />, dimBadge: '1.66×1.64 м' },
  { type: BuildingPieceType.FURN_DINING_TABLE, category: PieceCategory.FURNITURE, icon: <Table2 className="w-5 h-5" />, dimBadge: '1.6×0.9м' },
  { type: BuildingPieceType.FURN_COFFEE_TABLE, category: PieceCategory.FURNITURE, icon: <Table2 className="w-4 h-4" />, dimBadge: '1.0×0.6м' },
  { type: BuildingPieceType.FURN_WOOD_CHAIR, category: PieceCategory.FURNITURE, icon: <Armchair className="w-4 h-4" />, dimBadge: 'Стілець' },
  { type: BuildingPieceType.FURN_ARMCHAIR, category: PieceCategory.FURNITURE, icon: <Armchair className="w-5 h-5" />, dimBadge: 'Мʼяке' },
  { type: BuildingPieceType.FURN_SOFA, category: PieceCategory.FURNITURE, icon: <Sofa className="w-5 h-5" />, dimBadge: '2.0м' },
  { type: BuildingPieceType.FURN_BED_SINGLE, category: PieceCategory.FURNITURE, icon: <BedSingle className="w-5 h-5" />, dimBadge: '1×2м' },
  { type: BuildingPieceType.FURN_BED_DOUBLE, category: PieceCategory.FURNITURE, icon: <BedDouble className="w-5 h-5" />, dimBadge: '1.6×2м' },
  { type: BuildingPieceType.FURN_WARDROBE, category: PieceCategory.FURNITURE, icon: <Archive className="w-5 h-5" />, dimBadge: '1.2×2м' },
  { type: BuildingPieceType.FURN_DRESSER, category: PieceCategory.FURNITURE, icon: <Archive className="w-4 h-4" />, dimBadge: '3 шухляди' },
  { type: BuildingPieceType.FURN_NIGHTSTAND, category: PieceCategory.FURNITURE, icon: <LampDesk className="w-5 h-5" />, dimBadge: '0.5м' },
  { type: BuildingPieceType.FURN_BOOKSHELF, category: PieceCategory.FURNITURE, icon: <Library className="w-5 h-5" />, dimBadge: '1×1.8м' },
  { type: BuildingPieceType.FURN_CHANDELIER, category: PieceCategory.FURNITURE, icon: <LampCeiling className="w-5 h-5" />, dimBadge: '0.7м' },
  { type: BuildingPieceType.FURN_TABLE_LAMP, category: PieceCategory.FURNITURE, icon: <Lamp className="w-5 h-5" />, dimBadge: '0.3м' },
];

const CATEGORY_TABS: { id: PieceCategory | 'ALL'; name: string; icon: React.ReactNode }[] = [
  { id: 'ALL', name: 'build.cat.all', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
  { id: PieceCategory.FLOORS, name: 'build.cat.floors', icon: <Square className="w-3.5 h-3.5" /> },
  { id: PieceCategory.WALLS, name: 'build.cat.walls', icon: <Columns className="w-3.5 h-3.5" /> },
  { id: PieceCategory.WINDOWS, name: 'build.cat.windows', icon: <AppWindow className="w-3.5 h-3.5" /> },
  { id: PieceCategory.DOORS, name: 'build.cat.doors', icon: <DoorOpen className="w-3.5 h-3.5" /> },
  { id: PieceCategory.STAIRS, name: 'build.cat.stairs', icon: <TrendingUp className="w-3.5 h-3.5" /> },
  { id: PieceCategory.RAILINGS, name: 'build.cat.railings', icon: <Fence className="w-3.5 h-3.5" /> },
  { id: PieceCategory.ROOFS, name: 'build.cat.roofs', icon: <Home className="w-3.5 h-3.5" /> },
  { id: PieceCategory.PILLARS, name: 'build.cat.pillars', icon: <MoveVertical className="w-3.5 h-3.5" /> },
  { id: PieceCategory.GREENHOUSE, name: 'build.cat.greenhouse', icon: <Warehouse className="w-3.5 h-3.5" /> },
  { id: PieceCategory.FURNITURE, name: 'build.cat.furniture', icon: <Sofa className="w-3.5 h-3.5" /> },
];

/** The coloured groups of the phones' piece ring; a piece without one goes under its category's name. */
const RING_GROUPS: Array<{ title: TKey; types: BuildingPieceType[] }> = [
  { title: 'build.group.floor', types: [BuildingPieceType.WOOD_FLOOR_2X2] },
  { title: 'build.group.foundation', types: [BuildingPieceType.STONE_FOUNDATION_2X2] },
  { title: 'build.group.rect', types: [BuildingPieceType.WOOD_WALL_WINDOW_1X2, BuildingPieceType.WOOD_WALL_WINDOW_1X1_5, BuildingPieceType.WOOD_WALL_WINDOW_2X2, BuildingPieceType.WOOD_WALL_WINDOW_SINGLE_HUNG] },
  { title: 'build.group.shaped', types: [BuildingPieceType.WOOD_WALL_WINDOW_ARCH, BuildingPieceType.WOOD_WALL_WINDOW_PALLADIAN, BuildingPieceType.WOOD_WALL_WINDOW_ROUND, BuildingPieceType.WOOD_WALL_WINDOW_BAY] },
  { title: 'build.group.openings', types: [BuildingPieceType.WOOD_WALL_DOORWAY_2X2, BuildingPieceType.WOOD_WALL_DOORWAY_1X2, BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_1X2, BuildingPieceType.WOOD_WALL_DOORWAY_ARCH_2X2] },
  { title: 'build.group.single', types: [BuildingPieceType.WOOD_DOOR_SINGLE, BuildingPieceType.DOOR_WHITE_2PANEL_1X2, BuildingPieceType.DOOR_COTTAGE_WINDOW_1X2, BuildingPieceType.DOOR_COLONIAL_6PANEL_1X2, BuildingPieceType.WOOD_DOOR_ARCH] },
  { title: 'build.group.double', types: [BuildingPieceType.WOOD_DOOR_DOUBLE, BuildingPieceType.DOOR_GRAND_SIDELITES_2X2, BuildingPieceType.DOOR_FRENCH_2X2] },
  { title: 'build.group.straight', types: [BuildingPieceType.WOOD_RAILING_2M, BuildingPieceType.WOOD_RAILING_1M, BuildingPieceType.WHITE_DECORATIVE_FENCE_1M] },
  { title: 'build.group.forStairs', types: [BuildingPieceType.WOOD_STAIR_RAILING_2X1, BuildingPieceType.WOOD_STAIR_RAILING_2X3] },
  { title: 'build.group.sections', types: [BuildingPieceType.ROOF_GABLE_2X2, BuildingPieceType.ROOF_HIP_2X2, BuildingPieceType.ROOF_SHED_2X2, BuildingPieceType.ROOF_GAMBREL_2X2, BuildingPieceType.ROOF_MANSARD_2X2] },
  { title: 'build.group.chimney', types: [BuildingPieceType.ROOF_STONE_CHIMNEY] },
  { title: 'build.group.tables', types: [BuildingPieceType.FURN_DINING_TABLE, BuildingPieceType.FURN_COFFEE_TABLE] },
  { title: 'build.group.seats', types: [BuildingPieceType.FURN_WOOD_CHAIR, BuildingPieceType.FURN_ARMCHAIR, BuildingPieceType.FURN_SOFA] },
  { title: 'build.group.beds', types: [BuildingPieceType.FURN_BED_SINGLE, BuildingPieceType.FURN_BED_DOUBLE] },
  { title: 'build.group.storage', types: [BuildingPieceType.FURN_WARDROBE, BuildingPieceType.FURN_DRESSER, BuildingPieceType.FURN_NIGHTSTAND, BuildingPieceType.FURN_BOOKSHELF] },
  { title: 'build.group.light', types: [BuildingPieceType.FURN_CHANDELIER, BuildingPieceType.FURN_TABLE_LAMP, BuildingPieceType.FURN_STONE_FIREPLACE] },
  { title: 'build.cat.walls', types: [BuildingPieceType.GLASS_WALL_2X3, BuildingPieceType.GLASS_WALL_1X3] },
  { title: 'build.cat.doors', types: [BuildingPieceType.GLASS_DOORWAY_1X3, BuildingPieceType.GLASS_DOOR_1X3] },
  { title: 'build.cat.roofs', types: [BuildingPieceType.GLASS_ROOF_GABLE_2X2, BuildingPieceType.GLASS_ROOF_SHED_2X2] },
];
const RING_GROUP_OF = new Map(RING_GROUPS.flatMap(({ title, types }) => types.map((type) => [type, title] as const)));

const CARD_LABEL = 'text-[9px] font-bold leading-[1.15] text-center px-1 w-full line-clamp-2 break-words';
/** Preview size on the shelf, px: the atlas is drawn at twice that, for the ring and dense screens */
const SHELF_PREVIEW = 64;
const BUILDING_PREVIEW_TILES = new Map(buildingAtlas.pieces.map((id, index) => [id, index]));

function BuildingPreview({ tile, fallback, size }: { tile: number | undefined; fallback: React.ReactNode; size?: number }) {
  if (tile === undefined) {
    if (size) return <span className="flex items-center justify-center [&_svg]:w-1/2 [&_svg]:h-1/2" style={{ width: size, height: size }}>{fallback}</span>;
    return <span className="text-[#7a5a35] [&_svg]:w-6 [&_svg]:h-6 touch:[&_svg]:w-5 touch:[&_svg]:h-5 mt-2">{fallback}</span>;
  }
  const { columns } = buildingAtlas;
  const tileSize = size ?? SHELF_PREVIEW;
  return (
    <span
      aria-hidden="true"
      className="shrink-0 bg-no-repeat"
      style={{
        width: tileSize,
        height: tileSize,
        backgroundImage: `url(${buildingAtlasUrl})`,
        backgroundSize: `${columns * tileSize}px auto`,
        backgroundPosition: `${-(tile % columns) * tileSize}px ${-Math.floor(tile / columns) * tileSize}px`,
      }}
    />
  );
}

/** The active category's pieces for the phones' ring, in coloured groups. */
function ringGroups(category: PieceCategory | 'ALL' | 'BLUEPRINTS', savedBlueprints: BuildingTelemetry['savedBlueprints'], size: number): RadialGroup[] {
  if (category === 'BLUEPRINTS') {
    const home = <BuildingPreview tile={undefined} fallback={<Home />} size={size} />;
    return [
      {
        id: 'capture',
        title: t('build.blueprint.tab'),
        items: [{ id: 'capture', label: t('build.blueprint.capture'), preview: <BuildingPreview tile={undefined} fallback={<FilePlus2 />} size={size} /> }],
      },
      {
        id: 'saved',
        title: t('build.group.myBlueprints'),
        items: [
          { id: `blueprint:${STARTER_BLUEPRINT_ID}`, label: t('build.blueprint.cabin'), preview: home },
          ...(savedBlueprints ?? []).map(({ id, name }) => ({ id: `blueprint:${id}`, label: name, preview: home })),
        ],
      },
    ];
  }
  const all = category === 'ALL';
  const groups = new Map<string, RadialGroup>();
  const add = (title: string, item: RadialGroup['items'][number]) => {
    const group = groups.get(title);
    if (group) group.items.push(item);
    else groups.set(title, { id: title, title, items: [item] });
  };
  for (const item of PIECE_ITEMS) {
    if (!all && item.category !== category) continue;
    const def = BUILDING_PIECES[item.type];
    const categoryName = CATEGORY_TABS.find((tab) => tab.id === item.category)!.name as TKey;
    // "All" is long: there the groups are the categories themselves
    add(t(all ? categoryName : RING_GROUP_OF.get(item.type) ?? categoryName), {
      id: `piece:${item.type}`,
      label: localName(def),
      preview: <BuildingPreview tile={BUILDING_PREVIEW_TILES.get(item.type)} fallback={item.icon} size={size} />,
    });
  }
  if (all || category === PieceCategory.ROOFS) {
    for (const item of HOUSE_ROOF_ITEMS) {
      add(t('build.group.house'), {
        id: `roof:${item.kind}`,
        label: t(item.name),
        preview: <BuildingPreview tile={BUILDING_PREVIEW_TILES.get(`house-roof-${item.kind}`)} fallback={item.icon} size={size} />,
      });
    }
  }
  return [...groups.values()];
}

function BlueprintNameForm({ count, onSave, onCancel }: { count: number; onSave(name: string): void; onCancel(): void }) {
  const [name, setName] = useState('');
  return (
    <form
      className="flex flex-wrap items-center gap-2 px-1 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onSave(name);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <label className="flex min-w-32 flex-1 items-center gap-2 text-[#7a5a35]">
        <span className="shrink-0">{t('build.blueprint.count', { count })}</span>
        <input
          className="min-w-0 flex-1 rounded-lg border border-[#e9dcc3] bg-white px-2 py-1.5 text-[#4a3b2a]"
          autoFocus
          aria-label={t('build.blueprint.name')}
          placeholder={t('build.blueprint.name')}
          value={name}
          maxLength={48}
          onChange={event => setName(event.target.value)}
        />
      </label>
      <button type="submit" disabled={!name.trim()} className="rounded-lg bg-amber-500 px-3 py-1.5 font-bold text-white disabled:opacity-50">
        {t('build.blueprint.save')}
      </button>
    </form>
  );
}

export const BuildingHUD: React.FC<BuildingHUDProps> = ({
  telemetry,
  onToggleBuildMode,
  onTogglePaintMode,
  onSelectPiece,
  onSelectBlueprint,
  onStartBlueprintSelection,
  onCancelBlueprintTool,
  onSaveSelectedBlueprint,
  onRotatePiece,
  onToggleSnap,
  onDemolish,
  onPlace,
  onConfirmWalls,
  onConfirmAll,
  onSetRoofStyle,
  onSetRoofAtticFinish,
  onToggleGableWindowTool,
  onSetCurtainStyle,
  onToggleCurtain,
  onSelectHouseRoofTool,
  onDormerAction,
}) => {
  const lang = useLang();
  const { selectedPieceType, snappingEnabled, isValidPlacement, aimingAtPieceId, selectedWindowId, selectedWindowCurtain } = telemetry;
  const [activeCategory, setActiveCategory] = useState<PieceCategory | 'ALL' | 'BLUEPRINTS'>('ALL');
  const [open, setOpen] = useState(true);
  const roofStyle = telemetry.currentRoofStyle ?? DEFAULT_ROOF_STYLE;
  const touch = typeof document !== 'undefined' && document.documentElement.classList.contains('touch-ui');

  // Phones get two rings in the corner instead of the shelf
  const ring = useRadialSize();
  const [optionsOpen, setOptionsOpen] = useState(false);

  const filteredPieces = useMemo(
    () => (activeCategory === 'ALL' ? PIECE_ITEMS : PIECE_ITEMS.filter((item) => item.category === activeCategory)),
    [activeCategory]
  );
  const unconfirmed =
    (telemetry.unconfirmedWallsCount ?? 0) + (telemetry.unconfirmedFloorsCount ?? 0) + (telemetry.unconfirmedFoundationsCount ?? 0);
  const { activeBlueprintId, savedBlueprints, blueprintSelectionStage } = telemetry;
  const blueprintSelected = !!activeBlueprintId;
  const namingBlueprint = blueprintSelectionStage === 'name';
  const blueprintName = activeBlueprintId === STARTER_BLUEPRINT_ID
    ? t('build.blueprint.cabin')
    : savedBlueprints?.find(blueprint => blueprint.id === activeBlueprintId)?.name;
  useEffect(() => {
    if (namingBlueprint) setOpen(true);
  }, [namingBlueprint]);
  const inHand = blueprintSelected || !!selectedPieceType || !!telemetry.houseRoofTool || !!telemetry.dormer?.tool || !!telemetry.gableWindowTool;
  const selectedItem = PIECE_ITEMS.find((i) => i.type === selectedPieceType);

  // One line under the crosshair about what is aimed at
  let status: { tone: 'ok' | 'bad' | 'info'; text: string; icon?: React.ReactNode };
  if (blueprintSelectionStage) status = {
    tone: telemetry.blueprintCanMark ? 'ok' : 'info',
    text: namingBlueprint ? t('build.blueprint.name')
      : telemetry.placementReason ?? t('build.blueprint.outlineReady'),
  };
  else if (telemetry.houseRoofTool) status = { tone: 'info', text: t('bui.houseRoof'), icon: <Home className="w-3.5 h-3.5" /> };
  else if (telemetry.gableWindowTool) status = { tone: 'info', text: t('build.gableWindow.aim') };
  else if (selectedPieceType || blueprintSelected)
    status = isValidPlacement
      ? { tone: 'ok', text: (ring && blueprintName ? `${blueprintName}: ` : '') + t(blueprintSelected ? 'build.blueprint.ready' : 'bui.ready'), icon: <CheckCircle2 className="w-3.5 h-3.5" /> }
      : { tone: 'bad', text: telemetry.placementReason || t('build.blocked'), icon: <AlertCircle className="w-3.5 h-3.5" /> };
  else if (telemetry.selectedWallId) status = { tone: 'info', text: t('bui.selected') };
  else if (aimingAtPieceId) status = { tone: 'bad', text: t(touch ? 'bui.targetTouch' : 'bui.target'), icon: <Trash2 className="w-3.5 h-3.5" /> };
  else status = { tone: 'info', text: t(ring ? 'bui.pick' : 'bui.pickPiece') };

  const showRoofStyles =
    activeCategory === PieceCategory.ROOFS || (!!selectedPieceType && selectedPieceType.startsWith('ROOF_')) || !!telemetry.isRoofSelected || !!telemetry.houseRoofTool;

  const sectionTitle = 'font-bold text-[#a08d70] uppercase tracking-wider text-[10px] mr-1';
  const extra = (
    <>
      {namingBlueprint && (
        <BlueprintNameForm
          count={telemetry.blueprintDraftSize ?? 0}
          onSave={onSaveSelectedBlueprint}
          onCancel={onCancelBlueprintTool}
        />
      )}
      {selectedWindowId && !inHand && !blueprintSelectionStage && (
        <ShelfSection>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={sectionTitle}>{t('curtain.title')}</span>
            <Chip active={!selectedWindowCurtain} onClick={() => onSetCurtainStyle(selectedWindowId)}>{t('curtain.none')}</Chip>
            {CURTAIN_STYLES.map(style => (
              <Chip key={style} active={selectedWindowCurtain?.style === style} onClick={() => onSetCurtainStyle(selectedWindowId, style)}>
                {t(`curtain.${style}`)}
              </Chip>
            ))}
            {selectedWindowCurtain && (
              <Chip onClick={() => onToggleCurtain(selectedWindowId)}>
                {t(selectedWindowCurtain.open ? 'curtain.close' : 'curtain.open')}
              </Chip>
            )}
          </div>
        </ShelfSection>
      )}
      {showRoofStyles && onSetRoofStyle && (
        <ShelfSection>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className={sectionTitle}>{t('build.roofTexture')}</span>
            {ROOF_STYLES.map((style) => (
              <Chip key={style} active={roofStyle === style} onClick={() => onSetRoofStyle(style)}>
                <span className="inline-block h-2.5 w-2.5 mr-1.5 rounded-sm" style={{ backgroundColor: ROOF_SWATCHES[style] }} aria-hidden="true" />
                {t(`build.roofStyle.${style}`)}
              </Chip>
            ))}
          </div>
        </ShelfSection>
      )}
      {showRoofStyles && onSetRoofAtticFinish && (
        <ShelfSection>
          <label className="flex items-center gap-2">
            <span className={sectionTitle}>{t('build.roofAtticFinish')}</span>
            <select
              className="min-w-0 rounded-md border border-[#ded1b8] bg-[#fffaf0] px-2 py-1 text-xs text-[#584629]"
              value={telemetry.currentRoofAtticFinish ?? DEFAULT_ROOF_ATTIC_FINISH}
              onChange={(event) => onSetRoofAtticFinish(event.target.value)}
            >
              {ROOF_ATTIC_FINISHES.map((finish) => (
                <option key={finish.id} value={finish.id}>
                  {lang === 'uk' ? finish.ukrainianName : finish.name}
                </option>
              ))}
            </select>
          </label>
        </ShelfSection>
      )}
      {telemetry.canPlaceGableWindow && onToggleGableWindowTool && (
        <ShelfSection>
          <div className="flex items-center gap-1.5 flex-wrap">
            <Chip active={telemetry.gableWindowTool} onClick={onToggleGableWindowTool}>
              {t(telemetry.gableWindowTool ? 'build.gableWindow.done' : 'build.gableWindow.tool')}
            </Chip>
            {telemetry.gableWindowTool && <span className="text-[#a08d70]">{t('build.gableWindow.hint')}</span>}
          </div>
        </ShelfSection>
      )}
      {telemetry.dormer &&
        onDormerAction &&
        (() => {
          const d = telemetry.dormer;
          const hint = d.hint ?? (d.editing ? t('build.dormer.editing') : d.count > 0 && !d.tool ? t('build.dormer.clickToEdit') : null);
          const stepper = (label: TKey, value: number, kind: 'width' | 'height') => (
            <div className="flex items-center gap-1">
              <span className="text-[#a08d70] font-bold">{t(label)}</span>
              <Chip onClick={() => onDormerAction({ kind, delta: -1 })}>−</Chip>
              <span className="min-w-[3.2rem] text-center font-bold tabular-nums">{t('build.dormer.metres', { v: value.toFixed(1) })}</span>
              <Chip onClick={() => onDormerAction({ kind, delta: 1 })}>+</Chip>
            </div>
          );
          return (
            <ShelfSection>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={sectionTitle}>
                  {t('build.dormer.title')}
                  {d.count > 0 ? ` · ${d.count}` : ''}
                </span>
                <Chip active={d.tool} onClick={() => onDormerAction({ kind: 'tool' })}>
                  {t(d.tool ? 'build.dormer.stop' : 'build.dormer.place')}
                </Chip>
                {d.editing && (
                  <>
                    <Chip danger onClick={() => onDormerAction({ kind: 'delete' })}>
                      {t('build.dormer.delete')}
                    </Chip>
                    <Chip onClick={() => onDormerAction({ kind: 'done' })}>{t('build.dormer.done')}</Chip>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {DORMER_STYLES.map((style) => (
                  <Chip key={style} active={d.style === style} onClick={() => onDormerAction({ kind: 'style', style })}>
                    {t(`build.dormer.style.${style}` as TKey)}
                  </Chip>
                ))}
              </div>
              <div className="flex items-center gap-3 flex-wrap">
                {stepper('build.dormer.width', d.width, 'width')}
                {stepper('build.dormer.height', d.height, 'height')}
              </div>
              {hint && <div className="text-[#a08d70]">{hint}</div>}
            </ShelfSection>
          );
        })()}
    </>
  );

  // Phones: the settings of what is selected open by themselves, the rest behind a tool button
  const hasOptions =
    namingBlueprint || (!!selectedWindowId && !inHand && !blueprintSelectionStage) || showRoofStyles || !!telemetry.canPlaceGableWindow || !!telemetry.dormer;
  const optionsFor = namingBlueprint ? 'name' : selectedWindowId && !inHand ? selectedWindowId : telemetry.isRoofSelected ? 'roof' : '';
  useEffect(() => setOptionsOpen(!!optionsFor), [optionsFor]);

  const ringCategories = useMemo(
    () => [
      { id: 'BLUEPRINTS', label: t('build.blueprint.tab'), icon: <ScrollText /> },
      ...CATEGORY_TABS.map((tab) => ({ id: tab.id as string, label: t(tab.name as TKey), icon: tab.icon })),
    ],
    [lang]
  );
  const savedKey = savedBlueprints?.map(({ id, name }) => `${id}:${name}`).join('|');
  const previewSize = ring ? ringPreviewSize(ring) : 0;
  const groups = useMemo(
    () => (previewSize ? ringGroups(activeCategory, savedBlueprints, previewSize) : []),
    [previewSize, activeCategory, savedKey, lang] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const ringSelected = blueprintSelectionStage ? 'capture'
    : activeBlueprintId ? `blueprint:${activeBlueprintId}`
    : telemetry.houseRoofTool ? `roof:${telemetry.houseRoofTool}`
    : selectedPieceType ? `piece:${selectedPieceType}` : null;
  const selectCategory = (id: string) => {
    if (id !== 'BLUEPRINTS' && blueprintSelectionStage) onCancelBlueprintTool();
    setActiveCategory(id as typeof activeCategory);
  };
  const pickFromRing = (id: string) => {
    const value = id.slice(id.indexOf(':') + 1);
    if (id === 'capture') onStartBlueprintSelection();
    else if (id.startsWith('blueprint:')) onSelectBlueprint(value);
    else if (id.startsWith('roof:')) onSelectHouseRoofTool?.(value as HouseRoofKind);
    else onSelectPiece(value as BuildingPieceType);
  };
  // The telemetry re-renders this HUD many times a second: steady callbacks keep the rings out of it
  const ringActions = useRef({ selectCategory, pickFromRing });
  ringActions.current = { selectCategory, pickFromRing };
  const onRingCategory = useCallback((id: string) => ringActions.current.selectCategory(id), []);
  // A pick folds the rings, like the cross: the view is free for placing
  const onRingPick = useCallback((id: string) => {
    ringActions.current.pickFromRing(id);
    setOpen(false);
  }, []);
  const onRingToggle = useCallback(() => setOpen((v) => !v), []);
  // The keyboard needs the room while a blueprint is being named
  const ringOpen = open && !namingBlueprint;

  const anchorActionToShelf = !ring && open && activeCategory !== 'BLUEPRINTS';
  const placementAction = !namingBlueprint && (
    <PrimaryAction
      label={t(blueprintSelectionStage ? 'build.blueprint.chooseHouse' : 'bui.place')}
      disabled={blueprintSelectionStage ? !telemetry.blueprintCanMark : !inHand || ((!!selectedPieceType || blueprintSelected) && !isValidPlacement)}
      aboveShelf={anchorActionToShelf}
      style={ring ? placeButtonStyle(ring, ringOpen) : undefined}
      onPress={onPlace}
    >
      {blueprintSelectionStage ? <FilePlus2 className="w-6 h-6" /> : <Hammer className="w-7 h-7" />}
    </PrimaryAction>
  );

  return (
    <div className="pointer-events-none absolute inset-0 select-none overflow-hidden z-30">
      <ModeBar
        tab="build"
        onTab={(tab) => tab === 'paint' && onTogglePaintMode?.()}
        onDone={onToggleBuildMode}
        confirm={{ count: unconfirmed, onClick: onConfirmAll || onConfirmWalls }}
      />

      <Crosshair />
      <AimStatus tone={status.tone}>
        {status.icon}
        <span className="truncate">{status.text}</span>
      </AimStatus>

      <ToolColumn row={!!ring}>
        <ToolButton label={t('bui.rotate')} hotkey="R" disabled={!!blueprintSelectionStage} onClick={onRotatePiece}>
          <RotateCw className="w-5 h-5" />
        </ToolButton>
        <ToolButton label={t('bui.snap')} hotkey="V" active={snappingEnabled && !blueprintSelected} disabled={blueprintSelected || !!blueprintSelectionStage} onClick={onToggleSnap}>
          <Magnet className="w-5 h-5" />
        </ToolButton>
        {blueprintSelected || blueprintSelectionStage ? (
          <ToolButton label={t('build.blueprint.cancel')} hotkey="Esc" onClick={onCancelBlueprintTool}>
            <X className="w-5 h-5" />
          </ToolButton>
        ) : (
          <ToolButton label={t('bui.demolish')} hotkey="X" tone="danger" disabled={!aimingAtPieceId} onClick={onDemolish}>
            <Trash2 className="w-5 h-5" />
          </ToolButton>
        )}
        {ring && hasOptions && (
          <ToolButton label={t('bui.options')} active={optionsOpen} onClick={() => setOptionsOpen((v) => !v)}>
            <SlidersHorizontal className="w-5 h-5" />
          </ToolButton>
        )}
      </ToolColumn>

      {ring && hasOptions && optionsOpen && (
        <div className={`${panel} absolute left-2 top-[72px] short:top-16 right-[68px] max-w-md landscape:right-auto landscape:w-[44vw] max-h-[calc(50dvh-100px)] short:max-h-[calc(100dvh-80px)] overflow-y-auto overscroll-contain rounded-2xl p-2 flex flex-col gap-2 pointer-events-auto`}>
          {extra}
        </div>
      )}

      {ring && (
        <RadialBuildMenu
          size={ring}
          open={ringOpen}
          onToggle={onRingToggle}
          categories={ringCategories}
          category={activeCategory}
          onCategory={onRingCategory}
          groups={groups}
          selectedId={ringSelected}
          onPick={onRingPick}
        />
      )}
      {!anchorActionToShelf && placementAction}

      {!ring && <Shelf
        tabs={[
          { id: 'BLUEPRINTS', label: t('build.blueprint.tab'), icon: <ScrollText className="w-3.5 h-3.5" /> },
          ...CATEGORY_TABS.map((tab) => ({ id: tab.id, label: t(tab.name as TKey), icon: tab.icon })),
        ]}
        active={activeCategory}
        onTab={selectCategory}
        open={open}
        onToggle={() => setOpen((v) => !v)}
        extra={extra}
        action={anchorActionToShelf && placementAction}
        current={
          blueprintSelected ? (
            <span className="shrink-0 hidden sm:flex items-center gap-1.5 h-9 px-3 rounded-full bg-amber-100 text-xs font-bold text-[#7a5a35]">
              <Home className="w-4 h-4" />
              <span className="truncate max-w-[12rem]">{blueprintName}</span>
            </span>
          ) : selectedItem && (
            <span className="shrink-0 hidden sm:flex items-center gap-1.5 h-9 px-3 rounded-full bg-amber-100 text-xs font-bold text-[#7a5a35] [&_svg]:w-4 [&_svg]:h-4">
              {selectedItem.icon}
              <span className="truncate max-w-[12rem]">{localName(BUILDING_PIECES[selectedItem.type])}</span>
            </span>
          )
        }
      >
        {activeCategory === 'BLUEPRINTS' && (
          <>
            <ShelfCard accent selected={!!blueprintSelectionStage} title={t('build.blueprint.capture')} onClick={onStartBlueprintSelection}>
              <FilePlus2 className="w-6 h-6 text-amber-700 mt-1" />
              <span className={CARD_LABEL}>{t('build.blueprint.capture')}</span>
            </ShelfCard>
            <ShelfCard
              accent selected={activeBlueprintId === STARTER_BLUEPRINT_ID}
              title={t('build.blueprint.cabin')} onClick={() => onSelectBlueprint(STARTER_BLUEPRINT_ID)}
            >
              <Home className="w-6 h-6 text-amber-700 mt-1" />
              <span className={CARD_LABEL}>{t('build.blueprint.cabin')}</span>
              <span className="text-[9px] text-[#7a5a35]">4 × 4 m</span>
            </ShelfCard>
            {savedBlueprints?.map(({ id, name }) => (
              <ShelfCard key={id} selected={activeBlueprintId === id} title={name} onClick={() => onSelectBlueprint(id)}>
                <Home className="w-6 h-6 text-[#7a5a35] mt-1" />
                <span className={CARD_LABEL}>{name}</span>
              </ShelfCard>
            ))}
          </>
        )}
        {filteredPieces.map((item) => {
          const def = BUILDING_PIECES[item.type];
          const tile = BUILDING_PREVIEW_TILES.get(item.type);
          return (
            <ShelfCard key={item.type} largePreview={tile !== undefined} selected={selectedPieceType === item.type} title={localName(def)} onClick={() => onSelectPiece(item.type)}>
              <span className="absolute top-1 right-1.5 text-[9px] font-bold text-[#a08d70]">🌲{def?.woodCost}</span>
              <BuildingPreview tile={tile} fallback={item.icon} />
              <span className={`${CARD_LABEL} mt-0.5 text-[#4a3b2a]`}>{localName(def)}</span>
            </ShelfCard>
          );
        })}
        {onSelectHouseRoofTool &&
          (activeCategory === 'ALL' || activeCategory === PieceCategory.ROOFS) &&
          HOUSE_ROOF_ITEMS.map((item) => {
            const id = `house-roof-${item.kind}`;
            const tile = BUILDING_PREVIEW_TILES.get(id);
            return (
              <ShelfCard
                key={id}
                largePreview={tile !== undefined}
                accent
                selected={telemetry.houseRoofTool === item.kind}
                title={t('build.houseRoof.toolTitle')}
                onClick={() => onSelectHouseRoofTool(item.kind)}
              >
                <span className="absolute top-1 right-1.5 text-[9px] font-bold text-amber-700">{t('build.houseRoof.badge')}</span>
                <BuildingPreview tile={tile} fallback={item.icon} />
                <span className={`${CARD_LABEL} mt-0.5 text-[#4a3b2a]`}>{t(item.name)}</span>
              </ShelfCard>
            );
          })}
      </Shelf>}
    </div>
  );
};
