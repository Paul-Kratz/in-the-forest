import type { ClubData, IShoot } from "@/models";
import { formats } from "@/lib/scoringFormats";
import { carrowmoreArcheryClub } from "./carrowmore";
import { marbleArchersClub } from "./marbleArchers";

export const DEFAULT_PEG_COLOR = "yellow";

export const COLOUR_MAPPINGS: Record<string, string> = {
  yellow: "#FFC72C",
  red: "#C6011F",
  blue: "#0000CD",
  black: "#111111",
};

export const getClubPegColors = (clubData?: ClubData) => {
  if (!clubData) {
    return [DEFAULT_PEG_COLOR];
  }

  return clubData.pegColors.length > 0
    ? clubData.pegColors
    : [DEFAULT_PEG_COLOR];
};

export const getPegColorHex = (pegColor?: string | null) =>
  COLOUR_MAPPINGS[pegColor ?? ""] ?? COLOUR_MAPPINGS[DEFAULT_PEG_COLOR];

export const getPegColorLabel = (pegColor?: string | null) => {
  if (!pegColor) {
    return DEFAULT_PEG_COLOR;
  }

  return pegColor.charAt(0).toUpperCase() + pegColor.slice(1);
};

export const CLUBS: Record<string, ClubData> = {
  carrowmore: carrowmoreArcheryClub,
  marbleArchers: marbleArchersClub,
};

// Cards saved before scoring formats were introduced only have a club ID.
export function getScoringFormat(
  shoot: Pick<IShoot, "clubId" | "scoringFormat">,
) {
  if (shoot.scoringFormat) return shoot.scoringFormat;
  return formats.find(format => format.id === CLUBS[shoot.clubId]?.formatId);
}
